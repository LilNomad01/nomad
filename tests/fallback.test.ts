import { describe, expect, it } from "vitest";
import { z } from "zod";
import { fileURLToPath } from "node:url";
import { ClaudeBrain, FallbackBrain, retryAt } from "@nomad/core";
import { freshDb } from "./helpers";

const brain = (answer: () => unknown) => {
  const b = { calls: 0, health: async () => ({ available: true, detail: "ok" }), structured: async <T,>(r: any) => { b.calls++; return r.schema.parse(answer()) as T; } };
  return b;
};
const req = { name: "x", instructions: "", input: "oi", schema: z.object({ reply: z.string() }) };

describe("cérebro com reserva", () => {
  it("lê o horário do aviso de limite", () => {
    const at = retryAt("You've hit your usage limit. ... or try again at 8:35 AM.", new Date(2026, 11, 10, 2, 7))!;
    expect([at.getHours(), at.getMinutes(), at.getDate()]).toEqual([8, 35, 10]);
    expect(retryAt("try again at 1:05 AM", new Date(2026, 11, 10, 2, 7))!.getDate()).toBe(11);
  });
  it("usa o Claude quando o GPT bate o limite, avisa e pula o GPT até liberar", async () => {
    const c = await freshDb();
    const gpt = brain(() => { throw new Error("O GPT (Codex) não respondeu: You've hit your usage limit. try again at 11:59 PM"); });
    const claude = brain(() => ({ reply: "do claude" }));
    const f = new FallbackBrain(c.db, gpt, claude);
    expect(await f.structured(req)).toEqual({ reply: "do claude" });
    expect(f.takeNote()).toMatch(/Claude.*limite/);
    expect(f.takeNote()).toBe("");
    await f.structured(req);
    expect([gpt.calls, claude.calls]).toEqual([1, 2]);
    expect((await f.health()).detail).toMatch(/pausado/);
    await c.close();
  });
  it("sem falha, só o GPT responde e não há aviso", async () => {
    const c = await freshDb();
    const gpt = brain(() => ({ reply: "do gpt" })), claude = brain(() => ({ reply: "x" }));
    const f = new FallbackBrain(c.db, gpt, claude);
    expect(await f.structured(req)).toEqual({ reply: "do gpt" });
    expect([claude.calls, f.takeNote()]).toEqual([0, ""]);
    await c.close();
  });
  it("o Claude de reserva roda sem ferramentas e devolve o formato pedido", async () => {
    const c = await freshDb();
    const claude = new ClaudeBrain(c.db, fileURLToPath(new URL("./fake-claude-brain.mjs", import.meta.url)));
    expect((await claude.health()).available).toBe(true);
    expect(await claude.structured(req)).toEqual({ reply: "reserva:ok" });
    await c.close();
  });
});
