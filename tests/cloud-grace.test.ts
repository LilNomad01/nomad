/** The reserve brain waits for the cloud one only while the cloud one really takes the orders. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { claimRequest } from "@nomad/core";
import { agentSessions, eventSubscriptions, requests } from "@nomad/database";
import { cloudBrainGrace } from "@nomad/orchestrator";
import { freshDb } from "./helpers";
let c: Awaited<ReturnType<typeof freshDb>>;
const ago = (s: number) => new Date(Date.now() - s * 1000);
const put = (v: Partial<typeof requests.$inferInsert>) => c.db.insert(requests).values({ content: "x", ...v });
beforeAll(async () => { c = await freshDb(); await c.db.insert(eventSubscriptions).values({ id: "sub_t", agentSlug: "chatgpt", name: "nomad.request.created", url: "https://example.com", secret: "whsec_x", argsKey: "x", refreshBefore: ago(-86400) } as never); });
afterAll(() => c.pool.end());
beforeEach(() => c.db.delete(requests));
describe("espera pelo cérebro da nuvem", () => {
  it("funcionando: até 45 s, não 2 min", async () => {
    await put({ status: "answered", claimedBy: "chatgpt", createdAt: ago(100), claimedAt: ago(75) });
    await put({ status: "pending", createdAt: ago(5) });
    expect(await cloudBrainGrace(c.db)).toBe(45_000);
  });
  it("deixou um pedido para trás: a reserva assume na hora", async () => {
    await put({ status: "answered", claimedBy: "chatgpt", createdAt: ago(9000), claimedAt: ago(8980) });
    await put({ status: "answered", claimedBy: "nomad-core", createdAt: ago(300), claimedAt: ago(178) });
    expect(await cloudBrainGrace(c.db)).toBeLessThanOrEqual(2000);
  });
  it("pedido que o dono cancelou cansado de esperar também conta", async () => {
    await put({ status: "cancelled", createdAt: ago(200), updatedAt: ago(130) });
    expect(await cloudBrainGrace(c.db)).toBeLessThanOrEqual(2000);
  });
  it("depois de 20 min ganha nova chance, e voltar a responder encerra a desconfiança", async () => {
    await put({ status: "answered", claimedBy: "nomad-core", createdAt: ago(1600), claimedAt: ago(1500) });
    expect(await cloudBrainGrace(c.db)).toBe(45_000);
    await put({ status: "answered", claimedBy: "nomad-core", createdAt: ago(400), claimedAt: ago(300) });
    await put({ status: "answered", claimedBy: "chatgpt", createdAt: ago(60), claimedAt: ago(40) });
    expect(await cloudBrainGrace(c.db)).toBe(45_000);
  });
  it("pegar sem responder não é funcionar (22/12 23:49)", async () => {
    await put({ status: "answered", claimedBy: "nomad-core", createdAt: ago(400), claimedAt: ago(300) });
    await put({ status: "thinking", claimedBy: "chatgpt", createdAt: ago(100), claimedAt: ago(90) });
    expect(await cloudBrainGrace(c.db)).toBeLessThanOrEqual(2000);
  });
  it("cérebro da nuvem que pegou e ficou mudo solta o pedido; o que dá sinal de vida continua com ele", async () => {
    const [r] = await put({ status: "thinking", claimedBy: "chatgpt", createdAt: ago(110), claimedAt: ago(100) }).returning();
    await c.db.insert(agentSessions).values({ agentSlug: "chatgpt", sessionKey: "k", lastSeenAt: ago(5) });
    expect(await claimRequest(c.db, "nomad-core", r!.id)).toBeNull();
    await c.db.update(agentSessions).set({ lastSeenAt: ago(100) });
    expect((await claimRequest(c.db, "nomad-core", r!.id))?.claimedBy).toBe("nomad-core");
  });
});
