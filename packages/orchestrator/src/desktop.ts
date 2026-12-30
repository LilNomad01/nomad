import { createHmac, timingSafeEqual } from "node:crypto";
import { and, desc, eq, inArray, isNull, lt, sql } from "drizzle-orm";
import { artifacts, desktopCommands, desktopDevices, type Db } from "@nomad/database";
import { ASKS_EACH_TIME, CATEGORY_LABEL, DEFAULT_DESKTOP_PERMISSIONS, DESKTOP_CATEGORIES, NomadError, approvalCode, describeDesktop, desktopArgs,
  type DesktopCategory, type DesktopInput } from "@nomad/shared";
import { audit, createApproval, openSecret, sealSecret } from "@nomad/security";
import { activeGrant } from "./grants";
import { publish } from "./webhooks";
import { endPilot, pilotApprovalDecided, pilotSessions } from "./pilot";

/**
 * NOMAD Desktop on the server. The Mac never opens a port: the NOMAD page inside the native app fetches the
 * commands (only while it is awake, so the database still sleeps) and hands them to the app, which checks the
 * signature, runs them with Peekaboo and signs the answer. A command not taken in 2 minutes expires: a click or a
 * keystroke must never land hours later. The brain is told the truth when the Mac is not there.
 */
export const DESKTOP_ONLINE_MS = 90_000;
/** The executor the server expects (apps/desktop/executor.mjs EXECUTOR_VERSION). */
export const DESKTOP_EXECUTOR_VERSION = "2026.12.19.2";
const RUN_TTL_MS = 2 * 60_000, APPROVAL_TTL_MS = 15 * 60_000;
type Device = typeof desktopDevices.$inferSelect;

export const signDesktop = (secret: Buffer, text: string) => createHmac("sha256", secret).update(text, "utf8").digest("base64");
export function verifyDesktop(secret: Buffer, text: string, sig: string) {
  const a = Buffer.from(signDesktop(secret, text)), b = Buffer.from(String(sig ?? ""));
  return a.length === b.length && timingSafeEqual(a, b);
}
async function secretOf(db: Db, deviceId: string) {
  const s = await openSecret(db, `desktop:${deviceId}`);
  return s ? Buffer.from(s, "base64") : null;
}
export async function currentDesktop(db: Db): Promise<Device | null> {
  const [d] = await db.select().from(desktopDevices).where(isNull(desktopDevices.revokedAt)).orderBy(desc(desktopDevices.createdAt)).limit(1);
  return d ?? null;
}
const online = (d: Device) => !!d.lastSeenAt && Date.now() - d.lastSeenAt.getTime() < DESKTOP_ONLINE_MS;
const permsOf = (d: Device) => ({ ...DEFAULT_DESKTOP_PERMISSIONS, ...(d.permissions as Partial<Record<DesktopCategory, boolean>>) });

/** Pairing, from the owner's logged-in session inside the native app: the app made the secret and keeps it in the Keychain. */
export async function pairDesktop(db: Db, p: { secret: string; name: string; info?: Record<string, unknown> }) {
  const key = Buffer.from(p.secret, "base64");
  if (key.length < 32) throw new NomadError("invalid", "Segredo do Mac inválido.");
  // one Mac at a time: pairing again replaces the old one (its commands stop at once)
  const old = await db.update(desktopDevices).set({ revokedAt: new Date() }).where(isNull(desktopDevices.revokedAt)).returning({ id: desktopDevices.id });
  if (old.length) await cancelOpen(db, old.map((o) => o.id), "Mac substituído por um novo pareamento.");
  const [d] = await db.insert(desktopDevices).values({ name: p.name.slice(0, 80) || "Mac", info: p.info ?? {}, permissions: DEFAULT_DESKTOP_PERMISSIONS, lastSeenAt: new Date() }).returning();
  await sealSecret(db, `desktop:${d!.id}`, key.toString("base64"));
  await audit(db, "owner", "desktop.pair", "ok", d!.name, d!.id);
  return d!;
}
export async function revokeDesktop(db: Db) {
  const rows = await db.update(desktopDevices).set({ revokedAt: new Date() }).where(isNull(desktopDevices.revokedAt)).returning({ id: desktopDevices.id });
  await cancelOpen(db, rows.map((r) => r.id), "Mac desconectado pelo dono.");
  await audit(db, "owner", "desktop.revoke", "ok");
}
async function cancelOpen(db: Db, deviceIds: string[], why: string) {
  if (!deviceIds.length) return [];
  return db.update(desktopCommands).set({ status: "cancelled", result: why, doneAt: new Date() })
    .where(and(inArray(desktopCommands.deviceId, deviceIds), inArray(desktopCommands.status, ["approval", "pending", "sent"]))).returning({ id: desktopCommands.id });
}

/** The stop button (panel, app menu, ⌥⌘. on the Mac): nothing else runs and nothing waiting runs later. */
export async function pauseDesktop(db: Db, paused: boolean, by: string) {
  const d = await currentDesktop(db);
  if (!d) return null;
  await db.update(desktopDevices).set({ pausedAt: paused ? new Date() : null }).where(eq(desktopDevices.id, d.id));
  const cancelled = paused ? await cancelOpen(db, [d.id], "Parado pelo dono.") : [];
  if (paused) await endPilot(db, null, "controle do Mac parado pelo dono", by);
  await audit(db, by, paused ? "desktop.stop" : "desktop.resume", "ok", d.name, paused ? `${cancelled.length} comando(s) cancelado(s)` : "");
  return { paused, cancelled: cancelled.length };
}
/**
 * Interrupt what is running (voice "para tudo", the GPT's desktop_stop, Esc twice on the Mac): the command in flight
 * and everything waiting are cancelled, the app on the Mac is told to kill the running action, and control stays on
 * (unlike "Parar agora", which pauses until the owner resumes). Inspired by Freefall's Esc-Esc kill switch (MIT).
 */
export async function interruptDesktop(db: Db, by: string) {
  const d = await currentDesktop(db);
  if (!d) return null;
  const rows = await db.update(desktopCommands).set({ status: "cancelled", result: "Interrompido pelo dono.", doneAt: new Date() })
    .where(and(eq(desktopCommands.deviceId, d.id), inArray(desktopCommands.status, ["approval", "pending", "sent"]))).returning({ id: desktopCommands.id, status: desktopCommands.status, sentAt: desktopCommands.sentAt });
  await audit(db, by, "desktop.interrupt", "ok", d.name, `${rows.length} comando(s) interrompido(s)`);
  return { interrupted: rows.length, running: rows.filter((r) => r.sentAt).length };
}
export async function setDesktopPermission(db: Db, category: DesktopCategory, on: boolean) {
  const d = await currentDesktop(db);
  if (!d) throw new NomadError("not_found", "Nenhum Mac pareado.");
  if (!DESKTOP_CATEGORIES.includes(category)) throw new NomadError("invalid", "Categoria inválida.");
  await db.update(desktopDevices).set({ permissions: { ...permsOf(d), [category]: on } }).where(eq(desktopDevices.id, d.id));
  await audit(db, "owner", "desktop.permission", "ok", category, on ? "ligada" : "desligada");
}

export async function desktopStatus(db: Db) {
  const d = await currentDesktop(db);
  if (!d) return null;
  const recent = await db.select({ id: desktopCommands.id, action: desktopCommands.action, category: desktopCommands.category, args: desktopCommands.args, status: desktopCommands.status,
    result: desktopCommands.result, createdBy: desktopCommands.createdBy, createdAt: desktopCommands.createdAt, doneAt: desktopCommands.doneAt, fileId: desktopCommands.fileId })
    .from(desktopCommands).where(eq(desktopCommands.deviceId, d.id)).orderBy(desc(desktopCommands.createdAt)).limit(12);
  const [proof] = await db.select({ id: desktopCommands.id, action: desktopCommands.action, result: desktopCommands.result, doneAt: desktopCommands.doneAt })
    .from(desktopCommands).where(and(eq(desktopCommands.deviceId, d.id), eq(desktopCommands.status, "done"), inArray(desktopCommands.action, PHYSICAL)))
    .orderBy(desc(desktopCommands.doneAt)).limit(1);
  return { device_id: d.id, name: d.name, online: online(d), paused: !!d.pausedAt, last_seen_at: d.lastSeenAt, paired_at: d.createdAt,
    permissions: permsOf(d), info: d.info, recent, checks: desktopChecks(d, proof ?? null), pilot: await pilotSessions(db) };
}

/** Actions whose "done" proves the Mac really moved (the executor reads the result back from macOS). */
const PHYSICAL = ["pilot", "app_open", "volume_set", "media", "app_switch", "app_quit", "window_focus", "window_move", "window_minimize", "window_maximize", "ui_click", "ui_type", "ui_press", "ui_menu", "project_open"];
type Check = { ok: boolean; label: string; detail: string };
/**
 * The four things the owner asked to see apart, each from its own source:
 * connected (the app's heartbeat), executor installed (what the executor itself reported), permissions (what the
 * app read from macOS: AXIsProcessTrusted, screen recording preflight), validated (a real command done, read back).
 */
export function desktopChecks(d: Device, proof: { action: string; result: string | null; doneAt: Date | null } | null): Record<"connected" | "executor" | "permissions" | "validated", Check> {
  const info = (d.info ?? {}) as Record<string, any>;
  const nat = (info.native ?? {}) as Record<string, any>;
  const pk = info.peekaboo as { path?: string; version?: string } | null | undefined;
  const ax = nat.accessibility, screen = nat.screen_recording;
  const execOk = !!info.executor && !!info.node;
  const outdated = execOk && info.executor < DESKTOP_EXECUTOR_VERSION;
  return {
    connected: online(d) ? { ok: true, label: "Mac conectado", detail: d.pausedAt ? "conectado, mas parado por você" : "o app NOMAD está aberto e falando com o servidor" }
      : { ok: false, label: "Mac conectado", detail: d.lastSeenAt ? `sem sinal desde ${d.lastSeenAt.toISOString()}: abra o app NOMAD no Mac` : "o app NOMAD ainda não deu sinal" },
    executor: !execOk ? { ok: false, label: "Executor instalado", detail: nat.problem ?? "o app ainda não informou o executor (abra Ajustes → Mac no app do Mac)" }
      : { ok: !outdated, label: "Executor instalado", detail: `${outdated ? `versão ${info.executor}, desatualizada (atual ${DESKTOP_EXECUTOR_VERSION}): rode bash scripts/desktop-mac.sh uma vez` : `versão ${info.executor}`} · Node ${info.node} · Peekaboo ${pk?.path ? `${(pk.version ?? "instalado").replace(/^Peekaboo\s+/i, "")} (${pk.path})` : "não encontrado (só janelas, interface e tela dependem dele)"}` },
    permissions: ax === undefined ? { ok: false, label: "Permissões concedidas", detail: "o app ainda não leu as permissões do macOS (app NOMAD desatualizado ou fechado)" }
      : { ok: !!ax, label: "Permissões concedidas", detail: `Acessibilidade ${ax ? "sim" : "não"} · Gravação de tela ${screen ? "sim" : "não (só para ver a tela)"}${nat.automation_note ? ` · ${nat.automation_note}` : ""}` },
    validated: proof ? { ok: true, label: "Execução validada", detail: `${proof.action}: ${proof.result ?? "feito"}${proof.doneAt ? ` (${proof.doneAt.toISOString()})` : ""}` }
      : { ok: false, label: "Execução validada", detail: "nenhuma ação física confirmada pelo Mac ainda: use “Testar: abrir a Calculadora”" },
  };
}

/** The brain (or the owner) asks for one action. Returns at once; waitDesktop follows it. */
export async function queueDesktop(db: Db, input: DesktopInput, by: string, requestId?: string | null) {
  const v = desktopArgs(input);
  if (!v.ok) throw new NomadError("invalid", v.error);
  const d = await currentDesktop(db);
  if (!d) return { ok: false, status: "not_paired", result: "Nenhum Mac pareado. O dono ativa no app NOMAD do Mac, em Ajustes → Mac." };
  if (d.pausedAt) return { ok: false, status: "paused", result: "O controle do Mac está parado pelo dono." };
  if (!permsOf(d)[v.category]) return { ok: false, status: "forbidden", result: `A categoria “${CATEGORY_LABEL[v.category]}” está desligada no painel do dono.` };
  if (!online(d)) return { ok: false, status: "offline", result: "O Mac não está conectado agora: o app NOMAD precisa estar aberto e em uso no Mac. Nada foi enviado." };
  const summary = describeDesktop(v.action, v.args);
  const grant = ASKS_EACH_TIME.includes(v.category) ? await activeGrant(db, `desktop.${v.category}`) : null;
  const ask = ASKS_EACH_TIME.includes(v.category) && !grant;
  const approval = ask ? await createApproval(db, { action: `desktop.${v.category}`, summary: `No Mac: ${summary}`, requestedBy: by, requestId: requestId ?? null, ttlHours: APPROVAL_TTL_MS / 3600e3 }) : null;
  const [row] = await db.insert(desktopCommands).values({ deviceId: d.id, action: v.action, category: v.category, args: v.args, status: ask ? "approval" : "pending",
    approvalId: approval?.id ?? null, requestId: requestId ?? null, createdBy: by, expiresAt: new Date(Date.now() + (ask ? APPROVAL_TTL_MS : RUN_TTL_MS)) }).returning();
  await audit(db, by, "desktop.queue", "ok", v.action, grant ? `${summary} (liberado por ${grant})` : summary);
  if (approval) await publish(db, "nomad.approval.requested", { approval_id: approval.id, summary_length: approval.summary.length });
  return { ok: true, status: row!.status, command_id: row!.id, summary, category: v.category,
    ...(approval ? { approval_id: approval.id, code: approvalCode(approval.id) } : {}) };
}

const FINAL = ["done", "failed", "expired", "cancelled"];
async function expireOld(db: Db) {
  await db.update(desktopCommands).set({ status: "expired", result: "O Mac não pegou o comando a tempo (app NOMAD fechado ou em repouso).", doneAt: new Date() })
    .where(and(inArray(desktopCommands.status, ["approval", "pending"]), lt(desktopCommands.expiresAt, new Date())));
  // taken by the Mac but never answered (app closed mid-way): reported as unknown, never as done
  await db.update(desktopCommands).set({ status: "failed", result: "O Mac recebeu o comando mas não respondeu; confira na tela antes de repetir.", doneAt: new Date() })
    .where(and(eq(desktopCommands.status, "sent"), lt(desktopCommands.sentAt, new Date(Date.now() - RUN_TTL_MS))));
}
export async function getDesktopCommand(db: Db, id: string) {
  await expireOld(db);
  const [c] = await db.select().from(desktopCommands).where(eq(desktopCommands.id, id));
  return c ?? null;
}
export async function waitDesktop(db: Db, id: string, ms: number) {
  const end = Date.now() + ms;
  for (;;) {
    const c = await getDesktopCommand(db, id);
    if (!c || FINAL.includes(c.status) || c.status === "approval" || Date.now() >= end) return c;
    await new Promise((r) => setTimeout(r, 350));
  }
}

/** For the page in the native app: signed commands, each handed over once. Also the Mac's heartbeat. */
export async function takeDesktop(db: Db, deviceId: string, peek = false) {
  const [d] = await db.select().from(desktopDevices).where(and(eq(desktopDevices.id, deviceId), isNull(desktopDevices.revokedAt)));
  if (!d) throw new NomadError("forbidden", "Este Mac não está mais pareado. Pareie de novo em Ajustes → Mac.");
  await db.update(desktopDevices).set({ lastSeenAt: new Date() }).where(eq(desktopDevices.id, d.id));
  await expireOld(db);
  // commands already on the Mac that were interrupted: the app kills the one running only if it is one of these
  const killed = await db.select({ id: desktopCommands.id }).from(desktopCommands).where(and(eq(desktopCommands.deviceId, d.id), eq(desktopCommands.status, "cancelled"),
    sql`${desktopCommands.sentAt} is not null`, sql`${desktopCommands.doneAt} > now() - interval '2 minutes'`)).limit(20);
  const interrupt = killed.length ? killed.map((k) => k.id) : undefined;
  if (d.pausedAt || peek) return { paused: !!d.pausedAt, interrupt, commands: [] };
  const rows = await db.update(desktopCommands).set({ status: "sent", sentAt: new Date() })
    .where(and(eq(desktopCommands.deviceId, d.id), eq(desktopCommands.status, "pending"), sql`${desktopCommands.expiresAt} > now()`)).returning();
  if (!rows.length) return { paused: false, interrupt, commands: [] };
  const secret = await secretOf(db, d.id);
  if (!secret) throw new NomadError("unavailable", "O segredo deste Mac não abre mais no servidor; pareie de novo.");
  return { paused: false, interrupt, commands: rows.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime()).map((r) => {
    // a Pilot call the owner confirmed carries the confirmed steps inside the signed payload (never from the page)
    const { confirmed, ...args } = (r.args ?? {}) as Record<string, unknown>;
    const payload = JSON.stringify({ id: r.id, device_id: d.id, action: r.action, args, ...(Array.isArray(confirmed) ? { confirmed } : {}), expires_at: new Date(Date.now() + RUN_TTL_MS).toISOString() });
    return { payload, sig: signDesktop(secret, payload) };
  }) };
}

type Answer = { id: string; device_id: string; ok: boolean; text: string; data?: string; image?: { mime: string; data: string } };
/** The Mac's signed answer. Anything not signed by this Mac's secret is refused and recorded. */
export async function finishDesktop(db: Db, deviceId: string, body: string, sig: string) {
  const secret = await secretOf(db, deviceId);
  if (!secret || !verifyDesktop(secret, body, sig)) { await audit(db, "nomad-desktop", "desktop.result", "denied", deviceId, "assinatura inválida"); throw new NomadError("forbidden", "Resposta sem a assinatura deste Mac."); }
  const a = JSON.parse(body) as Answer;
  if (a.device_id !== deviceId) throw new NomadError("forbidden", "Resposta de outro Mac.");
  const [cmd] = await db.select().from(desktopCommands).where(and(eq(desktopCommands.id, a.id), eq(desktopCommands.deviceId, deviceId), eq(desktopCommands.status, "sent")));
  if (!cmd) return null; // answered already, or cancelled meanwhile: the first answer stands
  let fileId: string | null = null;
  if (a.ok && a.image && /^image\/(jpeg|png)$/.test(a.image.mime) && a.image.data.length < 4_000_000) {
    const [f] = await db.insert(artifacts).values({ name: `mac-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.${a.image.mime === "image/png" ? "png" : "jpg"}`, mime: a.image.mime,
      size: Math.round(a.image.data.length * 0.75), content: `data:${a.image.mime};base64,${a.image.data}`, createdBy: "nomad-desktop", sharedWith: [cmd.createdBy] }).returning({ id: artifacts.id });
    fileId = f!.id;
  }
  const [row] = await db.update(desktopCommands).set({ status: a.ok ? "done" : "failed", result: String(a.text ?? "").slice(0, 4000), data: a.data ? String(a.data).slice(0, 60_000) : null, fileId, doneAt: new Date() })
    .where(and(eq(desktopCommands.id, a.id), eq(desktopCommands.deviceId, deviceId), eq(desktopCommands.status, "sent"))).returning();
  if (!row) return null; // answered already, or cancelled meanwhile: the first answer stands
  await audit(db, "nomad-desktop", "desktop.result", a.ok ? "ok" : "error", row.action, row.result ?? "");
  return row;
}
/** Info the app reports (macOS, Peekaboo, permissions granted in System Settings): shown in the panel and to the brain. */
export async function reportDesktopInfo(db: Db, deviceId: string, info: Record<string, unknown>) {
  await db.update(desktopDevices).set({ info, lastSeenAt: new Date() }).where(and(eq(desktopDevices.id, deviceId), isNull(desktopDevices.revokedAt)));
}

/** After the owner decides a desktop approval: the exact command is released (or dropped). Nothing else changes. */
export async function desktopApprovalDecided(db: Db, approvalId: string, approved: boolean) {
  const [c] = await db.update(desktopCommands).set(approved ? { status: "pending", expiresAt: new Date(Date.now() + RUN_TTL_MS) } : { status: "cancelled", result: "O dono recusou.", doneAt: new Date() })
    .where(and(eq(desktopCommands.approvalId, approvalId), eq(desktopCommands.status, "approval"))).returning();
  if (c?.action === "pilot") await pilotApprovalDecided(db, c.args as Record<string, unknown>, approved);
  return c ?? null;
}

/** What the brain gets back: the real result, or exactly where it stands. */
export function desktopView(c: typeof desktopCommands.$inferSelect | null) {
  if (!c) return { ok: false, status: "not_found", result: "Comando não encontrado." };
  const base = { command_id: c.id, action: c.action, status: c.status };
  switch (c.status) {
    case "done": return { ...base, ok: true, result: c.result, data: c.data ?? undefined, file_id: c.fileId ?? undefined, ...(c.fileId ? { next: "Use view_image com este file_id para ver a captura." } : {}) };
    case "approval": return { ...base, ok: false, result: "Esperando o dono aprovar.", next: "Mostre ao dono o que será feito e o código; quando ele aprovar, o comando roda sozinho. Não peça de novo." };
    case "pending": case "sent": return { ...base, ok: false, result: "Enviado ao Mac, ainda sem resposta.", next: "Confira com desktop_status e o command_id em alguns segundos." };
    default: return { ...base, ok: false, result: c.result };
  }
}
