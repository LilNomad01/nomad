import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { and, eq, inArray, sql } from "drizzle-orm";
import { agents, type Db } from "@nomad/database";
import { MemoryService, type Embedder } from "@nomad/memory";
import { RateLimiter, authenticateAgent, audit, type AgentIdentity } from "@nomad/security";
import { WATCHABLE, watchEnabled, watchRequest, cloudUpkeep, retryDue, markAgentStarted, recordPerf, setAgentTest, touchSession } from "@nomad/orchestrator";
import { buildMcpServer } from "./tools";
import { sessionOf } from "./sessions";
import { afterResponse } from "./after";
import { SUB_IDENTITIES, oauthRoutes } from "./oauth";

const SUB_PATHS = new Set(Object.keys(SUB_IDENTITIES).map((k) => `/mcp/${k}`));

const MAX_BODY = 1_000_000;

/** Below the platform's 60 s so a stuck request ends with an answer, not a killed function. get_request waits at most 25 s. */
const REQUEST_BUDGET_MS = Number(process.env.NOMAD_MCP_BUDGET_MS) || 45_000;
function withDeadline<T>(p: Promise<T>, ms: number): Promise<T> {
  let t: ReturnType<typeof setTimeout>;
  return Promise.race([p, new Promise<T>((_, rej) => { t = setTimeout(() => rej(new Error("tempo esgotado")), ms); })]).finally(() => clearTimeout(t));
}

export type McpAppOptions = { db: Db; publicUrl: string; embedder?: Embedder; ratePerMinute?: number; allowedOrigins?: string[]; trustProxy?: boolean };

export function createMcpApp(opts: McpAppOptions) {
  const base = opts.publicUrl.replace(/\/$/, "");
  const deps = { db: opts.db, memory: new MemoryService(opts.db, opts.embedder), limiter: new RateLimiter(opts.ratePerMinute ?? 120) };
  const ipLimiter = new RateLimiter(60);
  const oauth = oauthRoutes(opts.db, base, new RateLimiter(20));
  const mcp = createMcpHandler((ctx) => buildMcpServer(deps, ctx.authInfo!.extra!.identity as AgentIdentity), { onerror: (e) => console.error("[mcp]", e.message) });

  /** Yes/no for a secretless watcher: {"pending": true|false}. Errors are errors, never a false "nothing to do". */
  async function watchRoute(req: Request, agent: string, ip: string): Promise<Response> {
    const h = { "cache-control": "no-store", "access-control-allow-origin": "*" };
    if (req.method !== "GET" && req.method !== "HEAD") return Response.json({ error: "method_not_allowed" }, { status: 405, headers: { ...h, allow: "GET" } });
    if (!(WATCHABLE as readonly string[]).includes(agent)) return Response.json({ error: "not_found" }, { status: 404, headers: h });
    try {
      if (!(await watchEnabled(opts.db))) return Response.json({ error: "disabled" }, { status: 503, headers: h });
      const out = await watchRequest(opts.db, agent, ip);
      if (out.status === 429) return Response.json({ error: "rate_limited" }, { status: 429, headers: { ...h, "retry-after": String(out.retryAfter) } });
      return Response.json({ pending: out.pending }, { headers: h });
    } catch (e) {
      console.error("[watch]", (e as Error).message);
      return Response.json({ error: "unavailable" }, { status: 503, headers: { ...h, "retry-after": "15" } });
    }
  }

  async function handle(req: Request, ip: string): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === "/health") return Response.json({ ok: true, service: "nomad-mcp" });
    const watch = url.pathname.match(/^\/api\/watch\/([a-z0-9-]+)$/);
    if (watch) return watchRoute(req, watch[1]!, ip);
    const viaOauth = await oauth(req, url, ip);
    if (viaOauth) return viaOauth;
    // /mcp/cloud and /mcp/duet are the same server under their own OAuth resources, so extra claude.ai connectors
    // ("NOMAD Cloud", "NOMAD Duet") get their own identity instead of claude-app (every Claude surface shares connectors)
    if (url.pathname !== "/mcp" && !SUB_PATHS.has(url.pathname)) return new Response("Not found", { status: 404 });

    // DNS-rebinding protection: browsers send Origin, server-side clients do not.
    const origin = req.headers.get("origin");
    if (origin && origin !== base && !opts.allowedOrigins?.includes(origin)) return new Response("Origin não permitida", { status: 403 });

    const unauthorized = () => new Response(JSON.stringify({ error: "unauthorized" }), { status: 401, headers: { "content-type": "application/json", "www-authenticate": `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource${url.pathname}"` } });
    const token = req.headers.get("authorization")?.match(/^Bearer (.+)$/i)?.[1];
    if (!token) return unauthorized();
    let identity: AgentIdentity;
    try { identity = await authenticateAgent(opts.db, token); }
    catch {
      try { ipLimiter.check(ip); } catch { return new Response("Too many requests", { status: 429 }); }
      await audit(opts.db, "anonymous", "mcp.auth", "denied", ip);
      return unauthorized();
    }
    const t0 = performance.now();
    // a request never holds the function to the platform's limit: past the budget the client gets a clear error
    const res = await withDeadline(mcp.fetch(req, { authInfo: { token, clientId: identity.slug, scopes: identity.scopes, extra: { identity } } }), REQUEST_BUDGET_MS)
      .catch(async (e) => {
        await audit(opts.db, identity.slug, "mcp.timeout", "denied", String(Math.round(performance.now() - t0))).catch(() => null);
        return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32001, message: `O NOMAD não respondeu em ${REQUEST_BUDGET_MS / 1000} s (${(e as Error).message}). Tente de novo.` } }, { status: 504 });
      });
    // bookkeeping runs AFTER the answer is sent (it used to hold every MCP reply for up to 4 s, including the
    // once-a-minute upkeep): on Vercel the platform keeps the function alive for it with waitUntil
    afterResponse(withDeadline(Promise.allSettled([
      res.ok ? markCommunicating(identity.slug, req.headers.get("user-agent") ?? "cliente desconhecido") : null, // evidence of communication, never of execution
      res.ok ? markAgentStarted(opts.db, identity.slug) : null, // a triggered cloud session really started (its first call)
      recordPerf(opts.db, "mcp", performance.now() - t0, { ok: res.ok, agent: identity.slug }),
      retryDue(opts.db, 3), // background retries share a 30 s gate; new events are still delivered immediately
      cloudUpkeep(opts.db), // automations, routing, leases: every agent's call keeps the cloud moving (once a minute at most)
      sessionOf(opts.db, identity.tokenId).then((x) => touchSession(opts.db, identity.slug, x.key, x.client)), // which authorized session made the call
    ]), 8000).catch(() => null));
    return res;
  }

  async function markCommunicating(slug: string, client: string) {
    const [a] = await opts.db.select({ slug: agents.slug }).from(agents).where(and(eq(agents.slug, slug), inArray(agents.integrationLevel, ["not_configured", "configured", "authenticated"])));
    if (a) await setAgentTest(opts.db, slug, "communication_validated", `Requisição MCP autenticada de ${client.slice(0, 120)}.`);
  }

  return { handle, close: () => mcp.close() };
}

export function listen(app: ReturnType<typeof createMcpApp>, port: number, host = "127.0.0.1", trustProxy = false) {
  const server = createServer(async (nreq: IncomingMessage, nres: ServerResponse) => {
    try {
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of nreq) {
        size += (chunk as Buffer).length;
        if (size > MAX_BODY) { nres.writeHead(413).end(); nreq.destroy(); return; }
        chunks.push(chunk as Buffer);
      }
      const headers = new Headers();
      for (const [k, v] of Object.entries(nreq.headers)) if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(", ") : v);
      const abort = new AbortController();
      nres.on("close", () => abort.abort());
      const body = ["GET", "HEAD"].includes(nreq.method!) ? undefined : Buffer.concat(chunks);
      const req = new Request(`http://${nreq.headers.host ?? "localhost"}${nreq.url}`, { method: nreq.method, headers, body, signal: abort.signal });
      const ip = (trustProxy ? String(nreq.headers["x-forwarded-for"] ?? "").split(",").pop()?.trim() : "") || nreq.socket.remoteAddress || "?";
      const res = await app.handle(req, ip);
      nres.writeHead(res.status, Object.fromEntries(res.headers));
      if (res.body) Readable.fromWeb(res.body as never).on("error", () => nres.end()).pipe(nres);
      else nres.end();
    } catch (e) {
      console.error("[http]", e);
      if (!nres.headersSent) nres.writeHead(500);
      nres.end();
    }
  });
  return new Promise<typeof server>((resolve) => server.listen(port, host, () => resolve(server)));
}
