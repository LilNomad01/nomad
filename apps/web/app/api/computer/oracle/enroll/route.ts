import { z } from "zod";
import { oracleEnroll } from "@nomad/orchestrator";
import { NomadError } from "@nomad/shared";
import { db, limiter } from "../../../../../lib/server";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

/** The owner's Oracle VM presents itself, once, with the one-time code he copied from Settings (see setup.sh). */
const body = z.object({ code: z.string().min(16).max(64), host: z.string().max(200), secret: z.string().regex(/^[0-9a-f]{64}$/), shape: z.string().max(60), ocpus: z.number(), memoryGB: z.number(), region: z.string().max(60), arch: z.string().max(20) });
export async function POST(req: Request) {
  try {
    limiter.check("oracle-enroll");
    const p = body.safeParse(await req.json().catch(() => null));
    if (!p.success) return Response.json({ error: "Pedido inválido." }, { status: 400 });
    return Response.json(await oracleEnroll(db(), p.data));
  } catch (e) {
    if (e instanceof NomadError) return Response.json({ error: e.message }, { status: e.code === "forbidden" ? 403 : 400 });
    return Response.json({ error: "Tente de novo em instantes." }, { status: 429 });
  }
}
