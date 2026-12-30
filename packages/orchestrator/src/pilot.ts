import { eq, sql } from "drizzle-orm";
import { desktopCommands, settings, type Db } from "@nomad/database";
import { NomadError, PILOT, approvalCode, describeStep, pilotInput, pilotRisks, type PilotInput } from "@nomad/shared";
import { audit, createApproval } from "@nomad/security";
import { currentDesktop, DESKTOP_ONLINE_MS } from "./desktop";
import { publish } from "./webhooks";

/**
 * NOMAD Pilot on the server: sessions and authorization by goal.
 * - The first call for an app asks the owner ONCE: "Pilotar o Discord por 15 min: escrever um rascunho".
 *   Approved, the session is open for that app only, until it expires, the owner ends it, or the Mac is stopped.
 * - Inside it, steps run without asking again. Sending, deleting, publishing, paying (by the words of the steps
 *   here, by the real element on the Mac) ask every time, for that exact call, and the Mac only runs them with
 *   the owner's yes signed by the server.
 * - Limits: 12 steps a call, 80 a session; the same list sent a third time in a row is refused (a loop).
 */
export type PilotSession = { id: string; app: string; goal: string; status: "approval" | "open" | "ended"; until: string | null; minutes: number;
  steps: number; createdAt: string; by: string; recent: string[]; endedWhy?: string };
type Store = Record<string, PilotSession>;

async function load(db: Db): Promise<Store> {
  const [row] = await db.select().from(settings).where(eq(settings.key, "pilot_sessions"));
  return (row?.value as Store | undefined) ?? {};
}
async function save(db: Db, s: Store) {
  // only the last day's sessions are kept: the audit log has the rest
  const day = Date.now() - 86400e3;
  const kept = Object.fromEntries(Object.entries(s).filter(([, v]) => new Date(v.createdAt).getTime() > day));
  await db.execute(sql`insert into settings (key, value) values ('pilot_sessions', ${JSON.stringify(kept)}::jsonb) on conflict (key) do update set value = excluded.value, updated_at = now()`);
}
const live = (s: PilotSession) => s.status === "open" && !!s.until && new Date(s.until).getTime() > Date.now();
const sameApp = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export async function pilotSessions(db: Db) {
  const all = Object.values(await load(db));
  return all.map((s) => ({ ...s, active: live(s) })).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 10);
}
/** The owner ends one session, or all (the panel, "Parar agora", revocation). */
export async function endPilot(db: Db, id: string | null, why: string, by = "owner") {
  const all = await load(db);
  let n = 0;
  for (const s of Object.values(all)) if ((!id || s.id === id) && s.status !== "ended") { s.status = "ended"; s.endedWhy = why; n++; }
  await save(db, all);
  if (n) await audit(db, by, "pilot.end", "ok", id ?? "todas", why);
  return n;
}
/** Called when a desktop approval is decided: a session's first approval opens it. */
export async function pilotApprovalDecided(db: Db, args: Record<string, unknown>, approved: boolean) {
  const id = String(args.session_id ?? "");
  const all = await load(db);
  const s = all[id];
  if (!s) return;
  if (s.status === "approval") {
    if (approved) { s.status = "open"; s.until = new Date(Date.now() + s.minutes * 60e3).toISOString(); }
    else { s.status = "ended"; s.endedWhy = "recusada pelo dono"; }
    await save(db, all);
  }
}

/**
 * ownerDirect: the owner himself said it in his logged-in app ("calcula 10 vezes 5"): he is the one authorizing,
 * so the session opens at once (recorded in the audit). Sensitive steps still ask, as always.
 */
export async function queuePilot(db: Db, raw: PilotInput, by: string, requestId?: string | null, ownerDirect = false) {
  const input = pilotInput.parse(raw);
  const d = await currentDesktop(db);
  if (!d) return { ok: false, status: "not_paired", result: "Nenhum Mac pareado. O dono ativa no app NOMAD do Mac, em Ajustes → Mac." };
  if (d.pausedAt) return { ok: false, status: "paused", result: "O controle do Mac está parado pelo dono." };
  const perms = { pilot: true, ...(d.permissions as Record<string, boolean>) };
  if (!perms.pilot) return { ok: false, status: "forbidden", result: "O NOMAD Pilot está desligado no painel do dono (Ajustes → Mac)." };
  if (!d.lastSeenAt || Date.now() - d.lastSeenAt.getTime() > DESKTOP_ONLINE_MS) return { ok: false, status: "offline", result: "O Mac não está conectado agora: o app NOMAD precisa estar aberto no Mac. Nada foi enviado." };

  const all = await load(db);
  for (const s of Object.values(all)) if (s.status === "open" && !live(s)) { s.status = "ended"; s.endedWhy = "tempo da sessão acabou"; }
  let session = input.session_id ? all[input.session_id] : Object.values(all).find((s) => sameApp(s.app, input.app) && (live(s) || s.status === "approval"));
  if (session && (!sameApp(session.app, input.app) || session.status === "ended")) {
    if (input.session_id) return { ok: false, status: "session_ended", result: `A sessão ${input.session_id} não vale mais (${session.endedWhy ?? "outro app"}). Chame sem session_id para pedir outra.` };
    session = undefined;
  }
  if (session && session.steps + input.steps.length > PILOT.stepsPerSession)
    return { ok: false, status: "limit", result: `A sessão chegou ao limite de ${PILOT.stepsPerSession} passos. Peça ao dono uma nova sessão (chame sem session_id).` };
  const fingerprint = JSON.stringify(input.steps);
  if (session && session.recent.slice(-PILOT.repeatLimit).length === PILOT.repeatLimit && session.recent.slice(-PILOT.repeatLimit).every((h) => h === fingerprint))
    return { ok: false, status: "repeated", result: "Os mesmos passos já rodaram duas vezes seguidas sem chegar ao objetivo. Leia a observação, mude a abordagem ou explique ao dono o que impede." };

  if (session && session.status === "approval") return { ok: false, status: "approval_pending", session_id: session.id, result: "A sessão do Pilot ainda espera o dono aprovar. Quando ele aprovar, os primeiros passos rodam sozinhos; não mande outros antes." };
  const risks = pilotRisks(input.steps);
  const confirmAll = !!input.confirm || risks.length > 0;
  if (!session) {
    const minutes = input.minutes ?? PILOT.sessionMinutes;
    session = { id: crypto.randomUUID(), app: input.app, goal: input.goal, status: ownerDirect ? "open" : "approval", until: ownerDirect ? new Date(Date.now() + minutes * 60e3).toISOString() : null,
      minutes, steps: 0, createdAt: new Date().toISOString(), by, recent: [] };
    all[session.id] = session;
  }
  const stepsLine = input.steps.map((s, i) => `${i + 1}. ${describeStep(s)}`).join("; ");
  const ask = session.status === "approval" || confirmAll;
  const summary = session.status === "approval"
    ? `NOMAD Pilot no ${input.app} por ${session.minutes} min (só esse app): ${input.goal}.${confirmAll ? ` Inclui ENVIO/AÇÃO SENSÍVEL: ${stepsLine}.` : ` Primeiros passos: ${stepsLine}.`}`
    : `No ${input.app}, ação sensível pedida pelo GPT (${risks.map((r) => r.why).join(", ") || "confirmação pedida"}): ${stepsLine}.`;
  const approval = ask ? await createApproval(db, { action: "desktop.pilot", summary: summary.slice(0, 900), requestedBy: by, requestId: requestId ?? null, ttlHours: 0.25 }) : null;
  session.steps += input.steps.length;
  session.recent = [...session.recent.slice(-4), fingerprint];
  await save(db, all);
  const args = { session_id: session.id, app: input.app, goal: input.goal, steps: input.steps, observe: input.observe ?? "elements", mode: input.mode ?? "background",
    ...(confirmAll ? { confirmed: input.steps.map((_, i) => i) } : {}) };
  const [row] = await db.insert(desktopCommands).values({ deviceId: d.id, action: "pilot", category: "pilot", args, status: ask ? "approval" : "pending",
    approvalId: approval?.id ?? null, requestId: requestId ?? null, createdBy: by, expiresAt: new Date(Date.now() + (ask ? 15 * 60e3 : 2 * 60e3)) }).returning();
  await audit(db, by, "pilot.queue", "ok", input.app, `${input.goal} · ${input.steps.length} passo(s)${ask ? " · pede aprovação" : ""}`);
  if (approval) await publish(db, "nomad.approval.requested", { approval_id: approval.id, summary_length: approval.summary.length });
  return { ok: true, status: row!.status, command_id: row!.id, session_id: session.id, session_until: session.until,
    ...(approval ? { approval_id: approval.id, code: approvalCode(approval.id), summary: approval.summary } : {}) };
}

/** What the brain reads back from a finished Pilot command: the steps, why it stopped, and the screen after. */
export function pilotView(c: typeof desktopCommands.$inferSelect | null) {
  if (!c) return { ok: false, status: "not_found", result: "Comando não encontrado." };
  let data: unknown = undefined;
  try { data = c.data ? JSON.parse(c.data) : undefined; } catch { data = c.data; }
  const needs = Array.isArray((data as any)?.steps) && (data as any).steps.some((s: any) => s.needs_confirmation);
  return { command_id: c.id, status: c.status, ok: c.status === "done", result: c.result, pilot: data, file_id: c.fileId ?? undefined,
    session_id: (c.args as any)?.session_id,
    ...(needs ? { next: "Um passo precisa do sim do dono (envio, publicação, exclusão ou pagamento). Diga a ele exatamente o que será feito; se ele confirmar, chame desktop_pilot de novo com os passos que faltam e confirm: true." }
      : c.status === "approval" ? { next: "Esperando o dono aprovar a sessão. Quando ele aprovar, roda sozinho; não chame de novo." }
      : c.status === "pending" || c.status === "sent" ? { next: "Ainda rodando no Mac: confira com desktop_status e o command_id." } : {}) };
}
export function assertPilotInput(x: unknown) {
  const p = pilotInput.safeParse(x);
  if (!p.success) throw new NomadError("invalid", p.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  return p.data;
}
