/**
 * Cloud entry point (Vercel Function). The MCP server is stateless request/response, so it fits a
 * function; the worker, which must stay running, does NOT go here.
 */
import { connect } from "@nomad/database";
import { createMcpApp } from "./server";

let app: ReturnType<typeof createMcpApp> | undefined;
let publicUrl = "";

function start() {
  // never derived from request headers: the OAuth issuer must be a value we control
  const host = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  publicUrl = (process.env.NOMAD_PUBLIC_URL || (host ? `https://${host}` : "")).replace(/\/$/, "");
  if (!publicUrl.startsWith("https://")) throw new Error("Defina NOMAD_PUBLIC_URL com https://");
  const { db } = connect();
  // Vercel Sandbox operations belong to the web project (its own OIDC identity owns the sandboxes): ask it for them
  if (process.env.NOMAD_WEB_URL) (globalThis as { __nomadSandboxRelay?: string }).__nomadSandboxRelay = process.env.NOMAD_WEB_URL;
  return createMcpApp({ db, publicUrl, allowedOrigins: process.env.NOMAD_ALLOWED_ORIGINS?.split(",") });
}

export default {
  async fetch(request: Request): Promise<Response> {
    try {
      app ??= start();
      // vercel.json rewrites every path here and passes the original one along
      const url = new URL(request.url);
      const original = url.searchParams.get("__path");
      if (original !== null) {
        url.pathname = `/${original}`;
        url.searchParams.delete("__path");
        if (url.searchParams.get("path") === original) url.searchParams.delete("path"); // added by the router
      }
      if (url.pathname === "/health") return Response.json({ ok: true, service: "nomad-mcp", publicUrl });
      const body = ["GET", "HEAD"].includes(request.method) ? undefined : await request.arrayBuffer();
      if (body && body.byteLength > 1_000_000) return new Response(null, { status: 413 });
      const ip = request.headers.get("x-real-ip") ?? request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "?";
      return await app.handle(new Request(url, { method: request.method, headers: request.headers, body, signal: request.signal }), ip);
    } catch (e) {
      console.error("[vercel]", (e as Error).message);
      return Response.json({ error: "internal" }, { status: 500 });
    }
  },
};
