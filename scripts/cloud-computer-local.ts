/**
 * The cloud computer for real on this machine: the server's own sandboxOp, the real screen-relay engine, the real agent
 * (nomad-node.mjs), a real Chrome and the real MCP. Only "create a sandbox" is replaced by this machine. It proves the
 * NOMAD's code end to end; it does not prove Vercel's side (scripts/computer-check.ts and production do).
 * Needs: screen-relay installed (`screen-relay install --yes`), google-chrome, and a disposable database.
 */
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { eq } from "drizzle-orm";
import { agents, connect, settings } from "@nomad/database";
import { seedAgents, setSandboxSdkForTests } from "@nomad/orchestrator";
import { issueToken } from "@nomad/security";
import { createMcpApp, listen } from "../apps/mcp-server/src/server";

if (!/127\.0\.0\.1|localhost/.test(process.env.DATABASE_URL ?? "")) throw new Error("só com banco local descartável");
const sh = (cmd: string, args: string[], env: Record<string, string> = {}, detached = false) => new Promise<any>((res) => {
  const p = spawn(cmd, args, { env: { ...process.env, ...env }, detached, stdio: ["ignore", "pipe", "pipe"] }); let o = "", e = "";
  p.stdout.on("data", (d) => { o += d; }); p.stderr.on("data", (d) => { e += d; });
  p.on("exit", (c) => setTimeout(() => res({ exitCode: c ?? 1, stdout: async () => o, stderr: async () => e }), 50));
});
const local = { name: "local", domain: (p: number) => `http://127.0.0.1:${p}`, status: "running",
  writeFiles: async (fs: { path: string; content: Buffer }[]) => { for (const f of fs) writeFileSync(f.path, f.content); },
  runCommand: async (c: any) => sh(c.cmd, c.args, c.env), stop: async () => { await sh("bash", ["-c", "pkill -f /tmp/nomad-node.mjs; pkill -f nomad-chromium; screen-relay down"]); } };
setSandboxSdkForTests({ create: async () => local, get: async () => local });

const { db, pool } = connect();
await seedAgents(db);
await db.insert(settings).values({ key: "vercel_computer_image", value: { status: "ready", snapshotId: "local" } }).onConflictDoUpdate({ target: settings.key, set: { value: { status: "ready", snapshotId: "local" } } });
await db.update(agents).set({ scopes: ["agents:read", "agents:self", "tasks:read", "brain:coordinate", "approvals:request"] as any }).where(eq(agents.slug, "chatgpt"));
const [gpt] = await db.select().from(agents).where(eq(agents.slug, "chatgpt"));
const app = createMcpApp({ db, publicUrl: "http://127.0.0.1:3199", ratePerMinute: 5000 }); const server = await listen(app, 3199);
const cl = new Client({ name: "chatgpt", version: "1" });
await cl.connect(new StreamableHTTPClientTransport(new URL("http://127.0.0.1:3199/mcp"), { requestInit: { headers: { authorization: `Bearer ${await issueToken(db, gpt!.id)}` } } }));
async function call(name: string, args: Record<string, unknown> = {}) {
  const t = performance.now(); const r: any = await cl.callTool({ name, arguments: args }); const ms = Math.round(performance.now() - t);
  const d = JSON.parse(r.content.find((x: any) => x.type === "text").text); const img = r.content.find((x: any) => x.type === "image");
  const { elements, ...rest } = d; console.log(`${name} ${ms} ms`, JSON.stringify({ ...rest, elements: elements?.length }).slice(0, 420), img ? `imagem ${img.mimeType} ${Math.round(img.data.length * 0.75 / 1024)} KB` : "");
  return { ...d, img, ms };
}
const page = process.argv[2] ?? "http://127.0.0.1:3177/";
const nav = await call("cloud_computer_navigate", { url: page });
for (const e of nav.elements ?? []) console.log("  ", e.role, "|", e.name, "|", e.x, e.y);
await call("cloud_computer_navigate", { url: page });
await call("cloud_computer_execute", { actions: [{ do: "type", target: "Pesquisar", text: "olá NOMAD ção", submit: true }] });
await call("cloud_computer_click", { target: "Contar" });
const times: number[] = []; for (let i = 0; i < 20; i++) { const t = performance.now(); await cl.callTool({ name: "cloud_computer_click", arguments: { target: "Contar" } }); times.push(performance.now() - t); }
times.sort((a, b) => a - b); console.log("20 cliques por nome, ida e volta MCP: p50", Math.round(times[10]!), "p95", Math.round(times[18]!), "ms");
await call("cloud_computer_execute", { actions: Array.from({ length: 10 }, () => ({ do: "click", target: "Contar" })) });
const read = (await call("cloud_computer_execute", { actions: [{ do: "run", cmd: "curl -s http://127.0.0.1:9222/json/list | grep '\"title\"'" }] })).done[0].output; console.log("título das abas:", read.replace(/\s+/g, " "));
const shot = await call("cloud_computer_screenshot"); writeFileSync("/tmp/cc-shot.jpg", Buffer.from(shot.img.data, "base64"));
await call("cloud_computer_type", { target: "Senha", text: "x" });
await call("cloud_computer_click", { target: "Pagar agora" });
await call("cloud_computer_status"); await call("cloud_computer_stream"); await call("cloud_computer_list");
if (process.argv.includes("--keep")) { console.log("mantido ligado"); setInterval(() => {}, 1e6); }
else { await call("cloud_computer_stop"); await cl.close(); await server.close(); await pool.end(); process.exit(0); }
