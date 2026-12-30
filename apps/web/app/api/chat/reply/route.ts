import { and, asc, eq, gte } from "drizzle-orm";
import { chatMessages, requests } from "@nomad/database";
import { db, guard } from "../../../../lib/server";
export const dynamic = "force-dynamic";

/**
 * The call's shortcut: "is the answer to this request ready?" in one tiny query, instead of reloading the whole state.
 * The phone asks every few hundred milliseconds while you wait, so the voice starts as soon as the text exists.
 */
export async function GET(req: Request) {
  const denied = await guard(req);
  if (denied) return denied;
  const id = new URL(req.url).searchParams.get("id") ?? "";
  if (!/^[0-9a-f-]{36}$/.test(id)) return Response.json({ error: "Pedido inválido." }, { status: 400 });
  const [r] = await db().select({ status: requests.status, createdAt: requests.createdAt, error: requests.error, claimedBy: requests.claimedBy }).from(requests).where(eq(requests.id, id));
  if (!r) return Response.json({ error: "Pedido não encontrado." }, { status: 404 });
  if (r.status !== "answered") return Response.json({ status: r.status, claimedBy: r.claimedBy, error: r.status === "failed" ? r.error : null });
  // the reply is tied to its request; older rows without the link fall back to "the first reply after it"
  const [exact] = await db().select({ id: chatMessages.id, content: chatMessages.content }).from(chatMessages)
    .where(and(eq(chatMessages.role, "nomad"), eq(chatMessages.requestId, id))).limit(1);
  const [m] = exact ? [exact] : await db().select({ id: chatMessages.id, content: chatMessages.content }).from(chatMessages)
    .where(and(eq(chatMessages.role, "nomad"), gte(chatMessages.createdAt, r.createdAt))).orderBy(asc(chatMessages.createdAt)).limit(1);
  return Response.json({ status: r.status, reply: m ?? null }, { headers: { "cache-control": "no-store" } });
}
