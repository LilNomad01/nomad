import { sql } from "drizzle-orm";
import type { Db } from "@nomad/database";

/** One session per OAuth family (or static token): the key never contains the token itself. */
const sessionCache = new Map<string, { key: string; client: string }>();
export async function sessionOf(db: Db, tokenId: string) {
  const hit = sessionCache.get(tokenId);
  if (hit) return hit;
  const r = await db.execute(sql`select coalesce(t.family::text, t.id::text) as key, coalesce(c.name, case when t.kind = 'static' then 'token fixo' else '' end) as client
    from agent_tokens t left join oauth_clients c on c.client_id = t.client_id where t.id = ${tokenId}`);
  const out = (r.rows[0] as { key: string; client: string } | undefined) ?? { key: tokenId, client: "" };
  sessionCache.set(tokenId, out);
  return out;
}
