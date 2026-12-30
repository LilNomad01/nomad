import { afterAll, beforeAll, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { auditLogs, chatMessages, events, memories, requests, tasks } from "@nomad/database";
import { freshDb } from "./helpers";
import { snapshot } from "../apps/web/lib/state";

// what the screen reads: nothing new must cost almost nothing, and nothing that changed may be missed
let c: Awaited<ReturnType<typeof freshDb>>;
const read = async () => {
  const sent: string[] = [], real = c.pool.query;
  (c.pool as any).query = async (...a: any[]) => { const r = await (real as any).apply(c.pool, a); sent.push(JSON.stringify(r.rows)); return r; };
  try { return { s: await snapshot(), bytes: sent.join("").length, has: (t: string) => sent.some((x) => x.includes(t)) }; } finally { (c.pool as any).query = real; }
};
beforeAll(async () => {
  c = await freshDb();
  (globalThis as any).nomadDb = c;
  await c.db.insert(tasks).values(Array.from({ length: 30 }, (_, i) => ({ correlationId: crypto.randomUUID(), objective: `tarefa-${i}`, createdBy: "user", result: "r".repeat(2000), createdAt: new Date(1e12 + i * 1000) })));
  await c.db.insert(chatMessages).values(["primeira", "segunda"].map((content, i) => ({ role: "user", content, createdAt: new Date(1e12 + i * 1000) })));
});
afterAll(() => c.close());

it("sem novidade não relê; com novidade relê só o que mudou, na mesma ordem", async () => {
  const first = await read(), again = await read();
  expect(first.bytes).toBeGreaterThan(60_000);
  expect(again.bytes).toBeLessThan(first.bytes / 10);
  expect(again.s.tasks).toEqual(first.s.tasks);
  expect(again.s.chat.map((m) => m.content)).toEqual(["primeira", "segunda"]); // twice in a row: the kept list is never turned around
  expect(first.s.tasks[0]!.objective).toBe("tarefa-29");

  // an edit that does not touch updated_at
  const t = first.s.tasks[5]!;
  await c.db.execute(sql`update tasks set objective = 'mudou' where id = ${t.id}`);
  const edited = await read();
  expect(edited.s.tasks[5]).toMatchObject({ id: t.id, objective: "mudou" });
  expect(edited.s.tasks.length).toBe(30);
  expect(edited.has("tarefa-3")).toBe(false);

  await c.db.delete(tasks).where(eq(tasks.id, t.id));
  expect((await read()).s.tasks.some((x) => x.id === t.id)).toBe(false);
});

it("mensagem, anexo, memória, evento e auditoria novos aparecem na leitura seguinte", async () => {
  const [q] = await c.db.insert(requests).values({ content: "com foto" }).returning();
  await c.db.insert(chatMessages).values({ role: "user", content: "com foto", requestId: q!.id });
  await c.db.insert(events).values({ type: "teste.novo", actor: "x" });
  await c.db.insert(auditLogs).values({ actor: "x", action: "teste.novo", outcome: "ok" });
  const [m] = await c.db.insert(memories).values({ kind: "fact", content: "memória nova", contentHash: "h", source: "teste", createdBy: "owner" }).returning();
  let { s } = await read();
  expect(s.chat.at(-1)).toMatchObject({ content: "com foto", attachments: [] });
  expect(s.requests[0]!.content).toBe("com foto");
  expect(s.events[0]!.type).toBe("teste.novo");
  expect(s.audit[0]!.action).toBe("teste.novo");
  expect(s.memories.some((x) => x.id === m!.id)).toBe(true);

  await c.db.update(requests).set({ attachments: ["a1"] }).where(eq(requests.id, q!.id)); // the attachment lives in another table
  await c.db.update(memories).set({ deletedAt: new Date() }).where(eq(memories.id, m!.id));
  ({ s } = await read());
  expect(s.chat.at(-1)!.attachments).toEqual(["a1"]);
  expect(s.memories.some((x) => x.id === m!.id)).toBe(false);
});
