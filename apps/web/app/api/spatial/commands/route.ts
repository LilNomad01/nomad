import { z } from "zod";
import { finishSpatial, pendingSpatial, sendSpatial } from "@nomad/orchestrator";
import { spatialCommand } from "@nomad/shared";
import { db, guard } from "../../../../lib/server";
export const dynamic = "force-dynamic";

/** The open lab asks for commands the brain sent. */
export async function GET(req: Request) { const d = await guard(req); if (d) return d; return Response.json({ commands: await pendingSpatial(db()) }); }
/** The lab answers a command ({id, ok, result}), or the owner queues one from elsewhere ({command}). */
export async function POST(req: Request) {
  const d = await guard(req); if (d) return d;
  const j = await req.json().catch(() => null);
  const done = z.object({ id: z.uuid(), ok: z.boolean(), result: z.string().max(2000) }).safeParse(j);
  if (done.success) { await finishSpatial(db(), done.data.id, done.data.ok, done.data.result); return Response.json({ ok: true }); }
  const c = z.object({ command: spatialCommand }).safeParse(j);
  if (!c.success) return Response.json({ error: "Comando inválido." }, { status: 400 });
  return Response.json(await sendSpatial(db(), c.data.command, "owner", 4000));
}
