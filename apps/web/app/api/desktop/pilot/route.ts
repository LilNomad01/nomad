import { pilotInput } from "@nomad/shared";
import { pilotView, queuePilot, waitDesktop } from "@nomad/orchestrator";
import { db, guard } from "../../../../lib/server";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * A Pilot order the owner said himself in his logged-in app ("calcula 10 vezes 5"): he authorizes it, so the session
 * opens without another card. Sending, deleting, publishing and paying still ask, as everywhere.
 */
export async function POST(req: Request) {
  const d = await guard(req); if (d) return d;
  const p = pilotInput.safeParse(await req.json().catch(() => null));
  if (!p.success) return Response.json({ ok: false, result: "Pedido inválido." }, { status: 400 });
  try {
    const q = await queuePilot(db(), p.data, "owner-voice", null, true);
    if (!q.ok || !("command_id" in q) || !q.command_id) return Response.json({ ok: false, result: q.result ?? "Não foi para o Mac." });
    if (q.status === "approval") return Response.json({ ok: false, approval: true, result: `Precisa da sua aprovação no painel: ${"summary" in q ? q.summary : ""}` });
    return Response.json(pilotView(await waitDesktop(db(), q.command_id, 45_000)));
  } catch (e) { return Response.json({ ok: false, result: (e as Error).message }, { status: 500 }); }
}
