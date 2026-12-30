/**
 * Minimal single-owner OAuth 2.1 authorization server for MCP clients:
 * Protected Resource Metadata (RFC 9728), AS metadata (RFC 8414), Dynamic Client Registration,
 * authorization code + PKCE S256, `iss` in the response (RFC 9207), rotating refresh tokens, revocation (RFC 7009).
 */
import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, isNull } from "drizzle-orm";
import { z } from "zod";
import { agentTokens, agents, oauthClients, oauthCodes, type Db } from "@nomad/database";
import { audit, issueToken, login, logout, sha256, type RateLimiter } from "@nomad/security";

const json = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store", ...extra } });
const oauthError = (error: string, description: string, status = 400) => json({ error, error_description: description }, status);
const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
const isAllowedRedirect = (u: string) => {
  try { const x = new URL(u); return !x.hash && (x.protocol === "https:" || (x.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(x.hostname))); }
  catch { return false; }
};

const authorizeParams = z.object({
  response_type: z.literal("code"), client_id: z.string(), redirect_uri: z.string(), code_challenge: z.string().min(43).max(128),
  code_challenge_method: z.literal("S256"), state: z.string().max(2000).optional(), scope: z.string().max(1000).optional(), resource: z.string().optional(),
});

/**
 * Extra connectors on the same server, each with its own OAuth resource and one identity: claude.ai shares its
 * connectors with every Claude surface (app, Claude Code cloud sessions, Duet), so a separate connector URL is the
 * only way to give one of them its own credential. The identity is tied to the connector the owner added.
 */
export const SUB_IDENTITIES: Record<string, string> = { cloud: "claude-cloud", duet: "claude-duet" };

export function oauthRoutes(db: Db, base: string, strictLimiter: RateLimiter) {
  const resource = `${base}/mcp`;
  const subOf = (res?: string) => Object.keys(SUB_IDENTITIES).find((k) => res?.replace(/\/$/, "") === `${resource}/${k}`);

  async function checkAuthorize(raw: Record<string, string>) {
    const p = authorizeParams.safeParse(raw);
    if (!p.success) return null;
    const [client] = await db.select().from(oauthClients).where(eq(oauthClients.clientId, p.data.client_id));
    if (!client || !client.redirectUris.includes(p.data.redirect_uri)) return null;
    if (p.data.resource && ![resource, ...Object.keys(SUB_IDENTITIES).map((k) => `${resource}/${k}`)].includes(p.data.resource.replace(/\/$/, ""))) return null;
    return { p: p.data, client };
  }

  /**
   * Which identities a client may take, judged by where it sends the code back. The app picks nothing here:
   * the plain claude.ai connector is "Claude (app)", a program on this Mac only a local CLI. The "NOMAD Cloud"
   * (…/mcp/cloud) and "NOMAD Duet" (…/mcp/duet) connectors are one identity each.
   */
  function identitiesFor(redirectUri: string, list: (typeof agents.$inferSelect)[], res?: string) {
    const u = new URL(redirectUri);
    const local = ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname);
    const sub = subOf(res);
    const only = sub ? (u.hostname === "claude.ai" ? [SUB_IDENTITIES[sub]!] : []) : u.hostname === "claude.ai" ? ["claude-app"] : /(^|\.)chatgpt\.com$|(^|\.)openai\.com$/.test(u.hostname) ? ["chatgpt", "openai-dots"] : null;
    return list.filter((a) => (only ? only.includes(a.slug) : local ? a.mode === "local_cli" : a.mode === "mcp_pull" && a.slug !== "claude-app" && a.slug !== "claude-duet"));
  }

  async function consentPage(req: { p: z.infer<typeof authorizeParams>; client: typeof oauthClients.$inferSelect }, error = "") {
    const list = identitiesFor(req.p.redirect_uri, await db.select().from(agents).where(isNull(agents.revokedAt)), req.p.resource);
    const hidden = Object.entries(req.p).filter(([, v]) => v !== undefined).map(([k, v]) => `<input type="hidden" name="${k}" value="${esc(String(v))}">`).join("");
    const html = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>NOMAD · Autorizar conexão</title>
<style>body{font:15px -apple-system,system-ui,sans-serif;background:#07090d;color:#e8edf4;display:grid;place-items:center;min-height:100vh;margin:0}form{width:min(360px,90vw)}input,select,button{width:100%;box-sizing:border-box;padding:11px;margin:6px 0;border-radius:10px;border:1px solid #253041;background:#0e131b;color:inherit}button{background:#3aa8ff;color:#04121f;font-weight:600;border:0}p{color:#93a1b5}.e{color:#ff7d7d}</style>
<form method="post" action="/oauth/authorize"><h2>Autorizar conexão</h2>
<p><b>${esc(req.client.name)}</b> quer se conectar ao seu NOMAD e será redirecionado para <b>${esc(new URL(req.p.redirect_uri).host)}</b>. Só continue se foi você que iniciou isso.</p>
${error ? `<p class="e">${esc(error)}</p>` : ""}${hidden}
<label>Identidade deste agente<select name="agent" required><option value="">Escolha…</option>${list.map((a) => `<option value="${esc(a.slug)}">${esc(a.name)}</option>`).join("")}</select></label>
<input name="email" type="email" placeholder="Seu e-mail NOMAD" required autocomplete="username">
<input name="password" type="password" placeholder="Senha" required autocomplete="current-password">
<button>Autorizar</button></form>`;
    return new Response(html, { status: error ? 401 : 200, headers: { "content-type": "text/html; charset=utf-8", "x-frame-options": "DENY", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'", "referrer-policy": "no-referrer", "cache-control": "no-store" } });
  }

  async function issuePair(agentId: string, scopes: string[], clientId: string, family?: string) {
    const fam = family ?? crypto.randomUUID();
    // a refresh adopts the agent's current scopes: what the owner grants or removes on the agent reaches the connector within the hour, without reconnecting
    if (family) { const [ag] = await db.select({ scopes: agents.scopes }).from(agents).where(eq(agents.id, agentId)); if (ag) scopes = ag.scopes; }
    const access = await issueToken(db, agentId, { kind: "access", scopes, ttlSeconds: 3600, clientId, family: fam });
    const refresh = await issueToken(db, agentId, { kind: "refresh", scopes, ttlSeconds: 30 * 86400, clientId, family: fam });
    return json({ access_token: access, token_type: "Bearer", expires_in: 3600, refresh_token: refresh, scope: scopes.join(" ") });
  }

  return async function handle(req: Request, url: URL, ip: string): Promise<Response | null> {
    const path = url.pathname;
    if (req.method === "GET" && (path === "/.well-known/oauth-protected-resource" || path === "/.well-known/oauth-protected-resource/mcp"))
      return json({ resource, authorization_servers: [base], bearer_methods_supported: ["header"] });
    const meta = path.match(/^\/\.well-known\/oauth-protected-resource\/mcp\/([a-z]+)$/);
    if (req.method === "GET" && meta && SUB_IDENTITIES[meta[1]!])
      return json({ resource: `${resource}/${meta[1]}`, authorization_servers: [base], bearer_methods_supported: ["header"] });
    if (req.method === "GET" && path === "/.well-known/oauth-authorization-server")
      return json({ issuer: base, authorization_endpoint: `${base}/oauth/authorize`, token_endpoint: `${base}/oauth/token`, registration_endpoint: `${base}/oauth/register`,
        revocation_endpoint: `${base}/oauth/revoke`, response_types_supported: ["code"], grant_types_supported: ["authorization_code", "refresh_token"],
        code_challenge_methods_supported: ["S256"], token_endpoint_auth_methods_supported: ["none"], authorization_response_iss_parameter_supported: true });
    if (!path.startsWith("/oauth/")) return null;
    try { strictLimiter.check(`oauth:${ip}`); } catch { return oauthError("temporarily_unavailable", "Muitas tentativas.", 429); }

    if (path === "/oauth/register" && req.method === "POST") {
      const body = z.object({ client_name: z.string().max(120).default("Cliente MCP"), redirect_uris: z.array(z.string().max(500)).min(1).max(5) }).safeParse(await req.json().catch(() => null));
      if (!body.success || !body.data.redirect_uris.every(isAllowedRedirect)) return oauthError("invalid_redirect_uri", "Use redirect_uris https ou loopback.");
      const clientId = `nmdc_${randomBytes(18).toString("base64url")}`;
      await db.insert(oauthClients).values({ clientId, name: body.data.client_name, redirectUris: body.data.redirect_uris });
      return json({ client_id: clientId, client_name: body.data.client_name, redirect_uris: body.data.redirect_uris, token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] }, 201);
    }
    if (path === "/oauth/authorize" && req.method === "GET") {
      const ok = await checkAuthorize(Object.fromEntries(url.searchParams));
      return ok ? consentPage(ok) : oauthError("invalid_request", "Pedido de autorização inválido.");
    }
    const form = req.method === "POST" ? Object.fromEntries(new URLSearchParams(await req.text())) as Record<string, string> : {};
    if (path === "/oauth/authorize" && req.method === "POST") {
      const ok = await checkAuthorize(form);
      if (!ok) return oauthError("invalid_request", "Pedido de autorização inválido.");
      try { await logout(db, await login(db, form.email ?? "", form.password ?? "")); } catch { return consentPage(ok, "E-mail ou senha incorretos."); }
      const [agent] = identitiesFor(ok.p.redirect_uri, await db.select().from(agents).where(and(eq(agents.slug, form.agent ?? ""), isNull(agents.revokedAt))), ok.p.resource);
      if (!agent) return consentPage(ok, "Escolha a identidade do agente.");
      const wanted = ok.p.scope?.split(" ").filter((s) => agent.scopes.includes(s));
      const code = randomBytes(32).toString("base64url");
      await db.insert(oauthCodes).values({ codeHash: sha256(code), clientId: ok.client.clientId, agentId: agent.id, redirectUri: ok.p.redirect_uri, codeChallenge: ok.p.code_challenge, scopes: wanted?.length ? wanted : agent.scopes, expiresAt: new Date(Date.now() + 60_000) });
      await audit(db, "user", "oauth.consent", "ok", agent.slug, ok.client.name);
      const back = new URL(ok.p.redirect_uri);
      back.searchParams.set("code", code);
      back.searchParams.set("iss", base);
      if (ok.p.state) back.searchParams.set("state", ok.p.state);
      return new Response(null, { status: 302, headers: { location: back.toString(), "cache-control": "no-store" } });
    }
    if (path === "/oauth/token" && req.method === "POST") {
      if (form.grant_type === "authorization_code") {
        const [code] = await db.update(oauthCodes).set({ usedAt: new Date() })
          .where(and(eq(oauthCodes.codeHash, sha256(form.code ?? "")), isNull(oauthCodes.usedAt), gt(oauthCodes.expiresAt, new Date()))).returning();
        const challenge = createHash("sha256").update(form.code_verifier ?? "").digest("base64url");
        if (!code || code.clientId !== form.client_id || code.redirectUri !== form.redirect_uri || code.codeChallenge !== challenge) return oauthError("invalid_grant", "Código inválido ou expirado.");
        return issuePair(code.agentId, code.scopes, code.clientId);
      }
      if (form.grant_type === "refresh_token") {
        const [t] = await db.select().from(agentTokens).where(and(eq(agentTokens.tokenHash, sha256(form.refresh_token ?? "")), eq(agentTokens.kind, "refresh")));
        if (!t || t.clientId !== form.client_id || (t.expiresAt && t.expiresAt < new Date())) return oauthError("invalid_grant", "Refresh token inválido.");
        const [used] = await db.update(agentTokens).set({ revokedAt: new Date() }).where(and(eq(agentTokens.id, t.id), isNull(agentTokens.revokedAt))).returning();
        if (!used) { // reuse of a rotated token: assume theft, kill the whole family
          await db.update(agentTokens).set({ revokedAt: new Date() }).where(eq(agentTokens.family, t.family!));
          await audit(db, "oauth", "oauth.refresh_reuse", "denied", t.agentId);
          return oauthError("invalid_grant", "Refresh token reutilizado; acesso revogado.");
        }
        return issuePair(t.agentId, t.scopes, t.clientId!, t.family!); // scopes refreshed inside
      }
      return oauthError("unsupported_grant_type", "Grant não suportado.");
    }
    if (path === "/oauth/revoke" && req.method === "POST") {
      const [t] = await db.select().from(agentTokens).where(eq(agentTokens.tokenHash, sha256(form.token ?? "")));
      if (t && t.clientId === form.client_id) await db.update(agentTokens).set({ revokedAt: new Date() }).where(eq(agentTokens.family, t.family!));
      return new Response(null, { status: 200 });
    }
    return json({ error: "not_found" }, 404);
  };
}
