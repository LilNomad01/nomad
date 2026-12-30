import { eq } from "drizzle-orm";
import { artifacts } from "@nomad/database";
import { db, guard } from "../../../../lib/server";
export const dynamic = "force-dynamic";

/** A file you sent (or an agent shared), for the logged-in owner only: images inline, text as text. */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const denied = await guard(req);
  if (denied) return denied;
  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response(null, { status: 404 });
  const [f] = await db().select({ name: artifacts.name, mime: artifacts.mime, content: artifacts.content }).from(artifacts).where(eq(artifacts.id, id));
  if (!f) return new Response(null, { status: 404 });
  const name = encodeURIComponent(f.name);
  // private and immutable: the same id never changes content
  const headers = { "cache-control": "private, max-age=31536000, immutable", "content-disposition": `inline; filename*=UTF-8''${name}`, "x-content-type-options": "nosniff" };
  const content = f.content ?? "";
  const m = content.match(/^data:([^;,]+);base64,(.*)$/s);
  if (m && /^image\/(png|jpeg|webp|gif)$/.test(m[1]!)) return new Response(Buffer.from(m[2]!, "base64"), { headers: { ...headers, "content-type": m[1]! } });
  return new Response(content, { headers: { ...headers, "content-type": "text/plain; charset=utf-8" } });
}
