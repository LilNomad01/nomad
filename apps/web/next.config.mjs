// one .env for the whole monorepo; variables already set in the environment win
try { process.loadEnvFile(new URL("../../.env", import.meta.url)); } catch {}

const security = [
  { key: "X-Frame-Options", value: "DENY" }, { key: "X-Content-Type-Options", value: "nosniff" }, { key: "Referrer-Policy", value: "no-referrer" },
  { key: "Permissions-Policy", value: "microphone=(self), camera=(self), geolocation=()" },
];
export default {
  transpilePackages: ["@nomad/core", "@nomad/database", "@nomad/memory", "@nomad/orchestrator", "@nomad/security", "@nomad/shared", "@nomad/worker", "@nomad/connectors"],
  serverExternalPackages: ["pg"],
  async headers() { return [{ source: "/:path*", headers: security },
    // the cloud computer's live view: framed only by the NOMAD itself, and it can only talk to a Vercel Sandbox
    { source: "/computer-viewer/:file*", headers: [{ key: "X-Frame-Options", value: "SAMEORIGIN" }, { key: "Content-Security-Policy", value: "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; worker-src 'self' blob:; connect-src 'self' https://*.vercel.run wss://*.vercel.run ws://127.0.0.1:* http://127.0.0.1:*; frame-ancestors 'self'" }] }, { source: "/face/:file*", headers: [{ key: "Cache-Control", value: "public, max-age=604800, stale-while-revalidate=86400" }] }]; },
};
