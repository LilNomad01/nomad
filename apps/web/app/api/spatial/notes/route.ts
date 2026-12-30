import { z } from "zod";
import { addSpatialNote, dropSpatialNote, listSpatialNotes } from "@nomad/orchestrator";
import { db, guard } from "../../../../lib/server";
export const dynamic = "force-dynamic";

/** Spatial notes of one model (by the fingerprint of its file), pinned to a part. */
export async function GET(req: Request) {
  const d = await guard(req); if (d) return d;
  const fp = new URL(req.url).searchParams.get("fp") ?? "";
  if (!/^[a-f0-9]{16,80}$/.test(fp)) return Response.json({ notes: [] });
  return Response.json({ notes: await listSpatialNotes(db(), fp) });
}
export async function POST(req: Request) {
  const d = await guard(req); if (d) return d;
  const p = z.object({ fingerprint: z.string().regex(/^[a-f0-9]{16,80}$/), part: z.string().min(1).max(200), point: z.tuple([z.number(), z.number(), z.number()]), text: z.string().min(1).max(1000) }).safeParse(await req.json().catch(() => null));
  if (!p.success) return Response.json({ error: "Anotação inválida." }, { status: 400 });
  return Response.json({ note: await addSpatialNote(db(), p.data) });
}
export async function DELETE(req: Request) {
  const d = await guard(req); if (d) return d;
  const id = new URL(req.url).searchParams.get("id") ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(id)) return Response.json({ error: "id inválido" }, { status: 400 });
  await dropSpatialNote(db(), id); return Response.json({ ok: true });
}
