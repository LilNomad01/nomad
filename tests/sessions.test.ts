import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { agentSessions } from "@nomad/database";
import { declareEnvironment, touchSession } from "@nomad/orchestrator";
import { freshDb } from "./helpers";
let c: Awaited<ReturnType<typeof freshDb>>;
beforeAll(async () => { c = await freshDb(); });
afterAll(async () => { await c.close(); });
describe("sessões por ambiente", () => {
  it("cada sessão do mesmo agente guarda o próprio ambiente e o que verificou", async () => {
    await touchSession(c.db, "meta-muse", "familia-app", "Muse");
    await declareEnvironment(c.db, "meta-muse", "familia-app", "app", { instagram_accounts: ["gulloxv", "vorcarrinho"] });
    await declareEnvironment(c.db, "meta-muse", "familia-zap", "whatsapp", { instagram_accounts: [], nomad_tools: false });
    const rows = await c.db.select().from(agentSessions);
    expect(rows.find((r) => r.sessionKey === "familia-app")!.capabilities).toMatchObject({ instagram_accounts: ["gulloxv", "vorcarrinho"] });
    expect(rows.find((r) => r.sessionKey === "familia-zap")!.environment).toBe("whatsapp");
  });
});
