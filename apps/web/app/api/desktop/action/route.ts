import { desktopInput } from "@nomad/shared";
import { queueDesktop, waitDesktop } from "@nomad/orchestrator";
import { db, guard } from "../../../../lib/server";
export const dynamic = "force-dynamic";

/**
 * A plain command the owner said ("abre o Spotify", "próxima música") goes straight to the Mac, without waiting for
 * the brain. Same queue, same rules as the brain's desktop_action: categories, pause, pairing, signature, and the
 * approval that "ui" and "capture" ask each time (the voice never approves anything by itself).
 */
export async function POST(req: Request) {
  const d = await guard(req); if (d) return d;
  const p = desktopInput.safeParse(await req.json().catch(() => null));
  if (!p.success) return Response.json({ ok: false, result: "Comando inválido." }, { status: 400 });
  try {
    const q = await queueDesktop(db(), p.data, "owner-voice");
    if (!q.ok || !("command_id" in q) || !q.command_id) return Response.json({ ok: false, result: q.result ?? "Não foi para o Mac." });
    if (q.status === "approval") return Response.json({ ok: false, approval: true, result: `Precisa da sua aprovação no painel: ${q.summary}.` });
    const r = await waitDesktop(db(), q.command_id, 8000);
    return Response.json({ ok: r?.status === "done", status: r?.status, result: r?.result ?? "O Mac ainda não respondeu." });
  } catch (e) { return Response.json({ ok: false, result: (e as Error).message }, { status: 500 }); }
}
