import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema";
import { env } from "@nomad/shared";

export * from "./schema";
export type Db = NodePgDatabase<typeof schema>;
export type Connection = { db: Db; pool: pg.Pool; close: () => Promise<void> };

/** Works with local Postgres and with Neon (use Neon's connection string with sslmode=require). */
/**
 * "require" is already treated as full certificate verification by the driver, which warns that this will change.
 * Saying verify-full explicitly keeps exactly today's (stricter) behaviour and silences the warning.
 */
export const strictSsl = (url: string) => url.replace(/([?&])sslmode=(prefer|require|verify-ca)\b/, "$1sslmode=verify-full");

export function connect(url = env("DATABASE_URL")): Connection {
  const serverless = !!process.env.VERCEL;
  const pool = new pg.Pool({
    connectionString: strictSsl(url), max: Number(process.env.NOMAD_DB_POOL_MAX) || (serverless ? 8 : 10), idleTimeoutMillis: serverless ? 20_000 : 30_000, // the screen's state read runs ~30 small queries at once: 3 connections made them queue
    // a function frozen by the platform can wake up holding a socket the database already closed: without these,
    // the next query waits for the operating system (minutes) and the request dies at the platform's 60 s limit
    connectionTimeoutMillis: Number(process.env.NOMAD_DB_CONNECT_MS) || 8000,
    query_timeout: Number(process.env.NOMAD_DB_QUERY_MS) || 20_000,
    statement_timeout: Number(process.env.NOMAD_DB_QUERY_MS) || 20_000,
    idle_in_transaction_session_timeout: 15_000,
    keepAlive: true, keepAliveInitialDelayMillis: 5000,
  });
  pool.on("error", (e) => console.error("[db] idle client error:", e.message));
  return { db: drizzle(pool, { schema }), pool, close: () => pool.end() };
}
