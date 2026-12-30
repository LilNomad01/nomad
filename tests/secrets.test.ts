import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { settings } from "@nomad/database";
import { dropSecret, openSecret, sealSecret } from "@nomad/security";
import { freshDb } from "./helpers";
let c: Awaited<ReturnType<typeof freshDb>>;
beforeAll(async () => { c = await freshDb(); });
afterAll(async () => { await c.close(); });
describe("segredos digitados no app", () => {
  it("ficam cifrados no banco, abrem só com a credencial do servidor e somem quando removidos", async () => {
    await sealSecret(c.db, "github_token", "github_pat_exemplo_123456789");
    const [row] = await c.db.select().from(settings);
    expect(JSON.stringify(row!.value)).not.toContain("github_pat");
    expect(await openSecret(c.db, "github_token")).toBe("github_pat_exemplo_123456789");
    const saved = process.env.DATABASE_URL;
    process.env.DATABASE_URL = "postgres://outro/servidor";
    expect(await openSecret(c.db, "github_token")).toBeNull(); // another credential cannot open it
    process.env.DATABASE_URL = saved;
    await dropSecret(c.db, "github_token");
    expect(await openSecret(c.db, "github_token")).toBeNull();
  });
});
