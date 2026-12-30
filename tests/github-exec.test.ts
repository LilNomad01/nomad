/**
 * GitHub executors against a local fake of the GitHub API (no real GitHub here): the NOMAD opens the issue, mentions
 * the agent with the owner's token, and takes the bot's reply as the result. Proves the plumbing only.
 */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { settings, tasks } from "@nomad/database";
import { sealSecret } from "@nomad/security";
import { createTask, deliverableAgents, githubDispatch, seedAgents } from "@nomad/orchestrator";
import { freshDb } from "./helpers";

let c: Awaited<ReturnType<typeof freshDb>>;
const calls: { method: string; url: string; body: any; auth: string }[] = [];
let botReply: { user: { login: string; type: string }; body: string; html_url: string } | null = null;
const realFetch = globalThis.fetch;
let base = "";
const server = createServer(async (req, res) => {
  let raw = ""; for await (const ch of req) raw += ch;
  calls.push({ method: req.method!, url: req.url!, body: raw ? JSON.parse(raw) : null, auth: String(req.headers.authorization) });
  res.setHeader("content-type", "application/json");
  if (req.method === "POST" && req.url!.endsWith("/issues")) return res.end(JSON.stringify({ number: 7, html_url: "https://github.com/dono/ops/issues/7" }));
  if (req.method === "POST" && req.url!.includes("/comments")) return res.end(JSON.stringify({ id: 1 }));
  if (req.method === "GET" && req.url!.includes("/comments")) return res.end(JSON.stringify(botReply ? [botReply] : []));
  res.end("{}");
});
beforeAll(async () => {
  c = await freshDb();
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  globalThis.fetch = ((u: any, init?: any) => realFetch(String(u).replace("https://api.github.com", base), init)) as typeof fetch;
  await seedAgents(c.db);
});
afterAll(async () => { globalThis.fetch = realFetch; server.close(); await c.close(); });

describe("Codex e Claude Code na nuvem pelo GitHub", () => {
  it("sem repositório e token salvos, não recebem tarefas", async () => {
    expect((await deliverableAgents(c.db)).has("codex-cloud")).toBe(false);
    expect(await githubDispatch(c.db)).toBe(0);
  });
  it("abre a issue, chama @codex com o token do dono, e a resposta do bot vira o resultado", async () => {
    await c.db.insert(settings).values({ key: "github_ops", value: { repo: "dono/ops" } });
    await sealSecret(c.db, "github_ops_token", "github_pat_teste_000000000000");
    expect((await deliverableAgents(c.db)).has("codex-cloud")).toBe(true);
    const { task } = await createTask(c.db, { objective: "Adicionar testes ao módulo de login", assignedAgent: "codex-cloud", requiredCapabilities: ["code"], permissions: ["fs:read"] }, "chatgpt");
    expect(task.status).toBe("assigned");
    expect(await githubDispatch(c.db)).toBe(1);
    const issue = calls.find((x) => x.method === "POST" && x.url.endsWith("/repos/dono/ops/issues"))!;
    expect(issue.body.title).toContain("Adicionar testes");
    expect(issue.auth).toBe("Bearer github_pat_teste_000000000000");
    expect(calls.find((x) => x.url.endsWith("/issues/7/comments") && x.method === "POST")!.body.body).toMatch(/^@codex /);
    expect((await c.db.select().from(tasks).where(eq(tasks.id, task.id)))[0]!.status).toBe("running"); // running, with the issue and the mention in place
    await githubDispatch(c.db);
    expect((await c.db.select().from(tasks).where(eq(tasks.id, task.id)))[0]!.status).toBe("running"); // no reply yet
    botReply = { user: { login: "chatgpt-codex-connector[bot]", type: "Bot" }, body: "Abri o PR #12 com 8 testes novos para o login.", html_url: "https://github.com/dono/ops/issues/7#c2" };
    await githubDispatch(c.db);
    const [done] = await c.db.select().from(tasks).where(eq(tasks.id, task.id));
    expect(done!.status).toBe("completed");
    expect(done!.result).toContain("PR #12");
  });
});
