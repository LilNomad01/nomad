import { z } from "zod";
import { finishDesktop } from "@nomad/orchestrator";
import { db, guard } from "../../../../lib/server";
export const dynamic = "force-dynamic";

/** The Mac's answer, signed by the Mac. The page only carries it. */
const body = z.object({ device_id: z.uuid(), body: z.string().max(6_000_000), sig: z.string().max(200) });
export async function POST(req: Request) {
  const d = await guard(req); if (d) return d;
  const p = body.safeParse(await req.json().catch(() => null));
  if (!p.success) return Response.json({ error: "Resposta inválida." }, { status: 400 });
  try { const row = await finishDesktop(db(), p.data.device_id, p.data.body, p.data.sig); return Response.json({ ok: true, recorded: !!row }); }
  catch (e) { return Response.json({ error: (e as Error).message }, { status: 403 }); }
}
