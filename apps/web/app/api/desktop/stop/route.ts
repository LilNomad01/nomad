import { z } from "zod";
import { endPilot, interruptDesktop, pauseDesktop } from "@nomad/orchestrator";
import { db, guard } from "../../../../lib/server";
export const dynamic = "force-dynamic";

/**
 * Stop (or resume) the Mac control: from the panel, the app menu or ⌥⌘. on the Mac. Stopping cancels everything waiting.
 * { interrupt: true }: only kill what is running and waiting now (voice "para tudo", Esc twice on the Mac); control stays on.
 */
const body = z.object({ paused: z.boolean().optional(), interrupt: z.boolean().optional(), end_pilot: z.union([z.uuid(), z.literal("all")]).optional(), from: z.string().max(40).optional() });
export async function POST(req: Request) {
  const d = await guard(req); if (d) return d;
  const p = body.safeParse(await req.json().catch(() => null));
  if (!p.success || (p.data.paused === undefined && !p.data.interrupt && !p.data.end_pilot)) return Response.json({ error: "Pedido inválido." }, { status: 400 });
  const by = `owner:${p.data.from ?? "painel"}`;
  // the owner revokes a Pilot session (or all): nothing more runs in it, and the next call asks again
  if (p.data.end_pilot) return Response.json({ ended: await endPilot(db(), p.data.end_pilot === "all" ? null : p.data.end_pilot, "encerrada pelo dono", by) });
  const out = p.data.interrupt ? await interruptDesktop(db(), by) : await pauseDesktop(db(), p.data.paused!, by);
  return Response.json(out ?? { error: "Nenhum Mac pareado." });
}
