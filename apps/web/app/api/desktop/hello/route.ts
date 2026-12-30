import { z } from "zod";
import { reportDesktopInfo } from "@nomad/orchestrator";
import { db, guard } from "../../../../lib/server";
export const dynamic = "force-dynamic";

/** macOS version, Peekaboo and the permissions really granted on the Mac, as the app reads them. */
const body = z.object({ device_id: z.uuid(), info: z.record(z.string(), z.unknown()) });
export async function POST(req: Request) {
  const d = await guard(req); if (d) return d;
  const p = body.safeParse(await req.json().catch(() => null));
  if (!p.success || JSON.stringify(p.data.info).length > 20_000) return Response.json({ error: "Dados inválidos." }, { status: 400 });
  await reportDesktopInfo(db(), p.data.device_id, p.data.info);
  return Response.json({ ok: true });
}
