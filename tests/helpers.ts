import { migrate } from "drizzle-orm/node-postgres/migrator";
import { sql } from "drizzle-orm";
import { fileURLToPath } from "node:url";
import { agents, connect, users } from "@nomad/database";
import { DEFAULT_SCOPES, hashPassword, issueToken } from "@nomad/security";

export const OWNER = { email: "dono@teste.local", password: "senha-de-teste-123" };
export async function freshDb() {
  const url = process.env.TEST_DATABASE_URL ?? "postgres://nomad:nomad_dev@127.0.0.1:5432/nomad_test";
  if (!/_test(\?|$)/.test(url)) throw new Error("Testes só rodam em um banco terminado em _test.");
  const c = connect(url);
  await c.db.execute(sql`drop schema if exists public cascade; drop schema if exists drizzle cascade; create schema public; create extension vector`);
  await migrate(c.db, { migrationsFolder: fileURLToPath(new URL("../packages/database/migrations", import.meta.url)) });
  await c.db.insert(users).values({ email: OWNER.email, passwordHash: await hashPassword(OWNER.password) });
  return c;
}
export async function makeAgent(db: ReturnType<typeof connect>["db"], slug: string, over: Partial<typeof agents.$inferInsert> = {}) {
  const [a] = await db.insert(agents).values({ slug, name: slug, provider: "teste", mode: "mcp_pull", capabilities: ["code"], scopes: DEFAULT_SCOPES, ...over }).returning();
  return { ...a!, token: await issueToken(db, a!.id) };
}
