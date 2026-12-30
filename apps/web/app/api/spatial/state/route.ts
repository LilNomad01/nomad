import { z } from "zod";
import { reportSpatial, spatialNow } from "@nomad/orchestrator";
import { db, guard } from "../../../../lib/server";
export const dynamic = "force-dynamic";

const part = z.object({ name: z.string().max(200), size: z.tuple([z.number(), z.number(), z.number()]), material: z.string().max(120).optional() });
const body = z.object({ modelName: z.string().max(200).nullable(), fingerprint: z.string().max(80).nullish(), format: z.string().max(12).nullish(), units: z.string().max(60).nullish(),
  parts: z.array(part).max(2000).optional(), selected: z.string().max(200).nullish(), exploded: z.number().min(0).max(1).optional(), source: z.string().max(300).nullish(),
  scene: z.record(z.string(), z.unknown()).nullish().refine((x) => !x || JSON.stringify(x).length < 60_000, "estado grande demais") });

export async function GET(req: Request) { const d = await guard(req); if (d) return d; return Response.json(await spatialNow(db())); }
/** The lab reports what is open (names and sizes from the real geometry), so the brain can talk about it. */
export async function POST(req: Request) {
  const d = await guard(req); if (d) return d;
  const p = body.safeParse(await req.json().catch(() => null));
  if (!p.success) return Response.json({ error: "Estado inválido." }, { status: 400 });
  await reportSpatial(db(), p.data);
  return Response.json({ ok: true });
}
