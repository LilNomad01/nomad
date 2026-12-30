import { createCipheriv, createDecipheriv, createHash, randomBytes, scrypt as scryptCb, timingSafeEqual, randomUUID } from "node:crypto";
import { promisify } from "node:util";
import { and, eq, gt, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { chatMessages, ownerChannels, requests, tasks, faceDevices, agentProjects, agentTokens, agents, approvals, auditLogs, sessions, settings, usageRecords, users, type Db } from "@nomad/database";
import { NomadError, approvalCode, envNum, redact } from "@nomad/shared";

const scrypt = promisify(scryptCb) as (p: string, s: Buffer, n: number) => Promise<Buffer>;

export const sha256 = (v: string) => createHash("sha256").update(v).digest("hex");
export const newSecret = (kind: string) => `nmd_${kind}_${randomBytes(32).toString("base64url")}`;

export async function hashPassword(password: string) {
  if (password.length < 12) throw new NomadError("invalid", "A senha precisa ter ao menos 12 caracteres.");
  const salt = randomBytes(16);
  return `scrypt$${salt.toString("hex")}$${(await scrypt(password, salt, 64)).toString("hex")}`;
}
export async function verifyPassword(password: string, stored: string) {
  const [, salt, hash] = stored.split("$");
  const got = await scrypt(password, Buffer.from(salt!, "hex"), 64);
  return timingSafeEqual(got, Buffer.from(hash!, "hex"));
}

export async function audit(db: Db, actor: string, action: string, outcome: "ok"|"denied"|"error", target = "", detail = "") {
  await db.insert(auditLogs).values({ actor, action, outcome, target: target.slice(0, 200), detail: redact(detail).slice(0, 1000) });
}

// ---------- user sessions ----------
export async function login(db: Db, email: string, password: string) {
  // counted in the database, so it holds across serverless instances and restarts
  const [{ failures }] = (await db.select({ failures: sql<number>`count(*)::int` }).from(auditLogs).where(and(
    eq(auditLogs.action, "user.login"), eq(auditLogs.outcome, "denied"), eq(auditLogs.actor, email.slice(0, 80)), gt(auditLogs.createdAt, new Date(Date.now() - 15 * 60_000))))) as [{ failures: number }];
  if (failures >= 10) throw new NomadError("rate_limited", "Muitas tentativas. Espere 15 minutos.");
  const [user] = await db.select().from(users).where(eq(users.email, email.toLowerCase()));
  if (!user || !(await verifyPassword(password, user.passwordHash))) {
    await audit(db, email.slice(0, 80), "user.login", "denied");
    throw new NomadError("unauthorized", "Credenciais inválidas.");
  }
  const token = newSecret("ses");
  await db.insert(sessions).values({ tokenHash: sha256(token), userId: user.id, expiresAt: new Date(Date.now() + 7 * 864e5) });
  await audit(db, user.email, "user.login", "ok");
  return token;
}
export async function sessionUser(db: Db, token: string | undefined) {
  if (!token) return null;
  const [row] = await db.select({ id: users.id, email: users.email }).from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.tokenHash, sha256(token)), gt(sessions.expiresAt, new Date())));
  return row ?? null;
}
export const logout = (db: Db, token: string) => db.delete(sessions).where(eq(sessions.tokenHash, sha256(token)));

// ---------- face unlock ----------
// The camera check runs on the device and a good photo or video can fool it, so it never stands alone:
// it only works together with a secret cookie issued after a password login on that same device.
export const FACE_THRESHOLD = 0.5;
export const FACE_ATTEMPTS = 5;
const isDescriptor = (d: unknown): d is number[] => Array.isArray(d) && d.length === 128 && d.every((n) => typeof n === "number" && Number.isFinite(n) && Math.abs(n) < 10);
const distance = (a: number[], b: number[]) => Math.sqrt(a.reduce((sum, v, i) => sum + (v - b[i]!) ** 2, 0));

/** Needs the password again, so an unlocked screen is not enough to add someone else's face. */
export async function enrollFace(db: Db, userId: string, password: string, descriptors: unknown, replaces?: string) {
  const [user] = await db.select().from(users).where(eq(users.id, userId));
  if (!user || !(await verifyPassword(String(password), user.passwordHash))) {
    await audit(db, user?.email ?? userId, "face.enroll", "denied");
    throw new NomadError("unauthorized", "Senha incorreta.");
  }
  if (!Array.isArray(descriptors) || descriptors.length < 3 || descriptors.length > 10 || !descriptors.every(isDescriptor)) throw new NomadError("invalid", "Leitura do rosto incompleta. Tente de novo.");
  const token = newSecret("face");
  if (replaces) await db.delete(faceDevices).where(and(eq(faceDevices.tokenHash, sha256(replaces)), eq(faceDevices.userId, userId)));
  await db.insert(faceDevices).values({ tokenHash: sha256(token), userId, descriptors, expiresAt: new Date(Date.now() + 90 * 864e5) });
  await audit(db, user.email, "face.enroll", "ok");
  return token;
}

export type FaceVerdict = "confirmed" | "not_recognized" | "inconclusive" | "disabled";
export class FaceDenied extends NomadError { constructor(public verdict: FaceVerdict, message: string) { super("unauthorized", message); } }

/**
 * Identity check, separate from face detection. Every frame sent (read before and after the head turn) must match
 * this device's enrolled face, the frames must agree with each other, and the average must be clearly inside the
 * threshold. Anything in between is "inconclusive" and denied too: only a full match opens a session.
 */
export function judgeFace(known: number[][], probes: number[][]): { verdict: Exclude<FaceVerdict, "disabled">; best: number[]; mean: number } {
  const best = probes.map((p) => Math.min(...known.map((k) => distance(k, p))));
  const mean = best.reduce((a, b) => a + b, 0) / best.length;
  const spread = Math.max(0, ...probes.flatMap((a, i) => probes.slice(i + 1).map((b) => distance(a, b))));
  if (Math.max(...best) < FACE_THRESHOLD && mean < FACE_THRESHOLD - 0.05 && spread < 0.6) return { verdict: "confirmed", best, mean };
  if (Math.min(...best) > FACE_THRESHOLD + 0.1) return { verdict: "not_recognized", best, mean };
  return { verdict: "inconclusive", best, mean };
}

export async function faceLogin(db: Db, deviceToken: string | undefined, input: unknown) {
  const gone = new FaceDenied("disabled", "Rosto desativado neste aparelho. Entre com a senha e cadastre de novo.");
  if (!deviceToken) throw gone;
  const probes = (Array.isArray(input) && input.every(isDescriptor) ? input : isDescriptor(input) ? [input] : []) as number[][];
  if (!probes.length || probes.length > 6) throw new FaceDenied("inconclusive", "Leitura incompleta. Tente de novo ou entre com a senha.");
  const hash = sha256(deviceToken);
  // count the attempt before comparing, so parallel guesses cannot slip past the limit
  const [device] = await db.update(faceDevices).set({ failures: sql`${faceDevices.failures} + 1` })
    .where(and(eq(faceDevices.tokenHash, hash), lt(faceDevices.failures, FACE_ATTEMPTS), gt(faceDevices.expiresAt, new Date()))).returning();
  if (!device) throw gone;
  const [user] = await db.select().from(users).where(eq(users.id, device.userId));
  const j = user ? judgeFace(device.descriptors, probes) : { verdict: "not_recognized" as const, best: [], mean: 1 };
  if (!user || j.verdict !== "confirmed") {
    await audit(db, user?.email ?? "desconhecido", "face.login", "denied", "", `${j.verdict} média ${j.mean.toFixed(3)}`);
    if (device.failures >= FACE_ATTEMPTS) throw gone;
    throw j.verdict === "not_recognized"
      ? new FaceDenied("not_recognized", "Identidade não reconhecida. Este rosto não é o cadastrado neste aparelho.")
      : new FaceDenied("inconclusive", "Verificação inconclusiva. Melhore a luz, olhe de frente e tente de novo, ou entre com a senha.");
  }
  await db.update(faceDevices).set({ failures: 0, lastUsedAt: new Date() }).where(eq(faceDevices.tokenHash, hash));
  const token = newSecret("ses");
  await db.insert(sessions).values({ tokenHash: sha256(token), userId: user.id, expiresAt: new Date(Date.now() + 864e5) });
  await audit(db, user.email, "face.login", "ok", "", `média ${j.mean.toFixed(3)}`);
  return token;
}

export async function faceEnrolled(db: Db, deviceToken: string | undefined) {
  if (!deviceToken) return false;
  const rows = await db.select({ h: faceDevices.tokenHash }).from(faceDevices)
    .where(and(eq(faceDevices.tokenHash, sha256(deviceToken)), lt(faceDevices.failures, FACE_ATTEMPTS), gt(faceDevices.expiresAt, new Date())));
  return rows.length > 0;
}

/** Erases every stored face of this user, on all devices. */
export async function removeFaces(db: Db, userId: string) {
  await db.delete(faceDevices).where(eq(faceDevices.userId, userId));
  await audit(db, userId, "face.remove", "ok");
}

// ---------- agent identities ----------
export const AGENT_SCOPES = [
  "agents:read","agents:self","agents:register",
  "tasks:read","tasks:create","tasks:execute",
  "memory:read","memory:write",
  "comm:read","comm:write",
  "files:read","files:write",
  "approvals:request","approvals:read",
  "schedules:read","schedules:write",
  "brain:coordinate", // take the owner's requests and answer as NOMAD; never granted by default
  "notes:read", "notes:write", // the owner's Obsidian vault: granted per agent by the owner, never by default
  "requests:create", // open requests on the owner's behalf from a paired channel (WhatsApp via Muse); never by default
] as const;
export type Scope = (typeof AGENT_SCOPES)[number];
/** Least-privilege default. Registering agents and writing schedules must be granted explicitly. */
export const DEFAULT_SCOPES: Scope[] = ["agents:read","agents:self","tasks:read","tasks:execute","memory:read","comm:read","comm:write","files:read","files:write","approvals:request","approvals:read","schedules:read"];

export type AgentIdentity = { agentId: string; slug: string; scopes: string[]; allProjects: boolean; projectIds: string[]; tokenId: string };

export async function issueToken(db: Db, agentId: string, opts: { kind?: "static"|"access"|"refresh"; scopes?: string[]; ttlSeconds?: number; clientId?: string; family?: string; label?: string } = {}) {
  const [agent] = await db.select().from(agents).where(eq(agents.id, agentId));
  if (!agent || agent.revokedAt) throw new NomadError("not_found", "Agente inexistente ou revogado.");
  const kind = opts.kind ?? "static";
  const scopes = (opts.scopes ?? agent.scopes).filter((s) => agent.scopes.includes(s));
  const token = newSecret(kind === "refresh" ? "ref" : "agt");
  await db.insert(agentTokens).values({
    agentId, kind, scopes, tokenHash: sha256(token), clientId: opts.clientId, family: opts.family ?? randomUUID(), label: opts.label ?? "",
    expiresAt: opts.ttlSeconds ? new Date(Date.now() + opts.ttlSeconds * 1000) : null,
  });
  return token;
}

/** The ONLY source of agent identity. Nothing the client says about itself is trusted. */
export async function authenticateAgent(db: Db, token: string): Promise<AgentIdentity> {
  const [row] = await db.select({ t: agentTokens, a: agents }).from(agentTokens)
    .innerJoin(agents, eq(agents.id, agentTokens.agentId))
    .where(and(eq(agentTokens.tokenHash, sha256(token)), isNull(agentTokens.revokedAt), isNull(agents.revokedAt),
      or(isNull(agentTokens.expiresAt), gt(agentTokens.expiresAt, new Date()))));
  if (!row || row.t.kind === "refresh") throw new NomadError("unauthorized", "Token inválido, expirado ou revogado.");
  await db.update(agentTokens).set({ lastUsedAt: new Date() }).where(eq(agentTokens.id, row.t.id));
  const links = await db.select().from(agentProjects).where(eq(agentProjects.agentId, row.a.id));
  return {
    agentId: row.a.id, slug: row.a.slug, tokenId: row.t.id, allProjects: row.a.allProjects,
    // effective scopes = token ∩ agent, so revoking a scope on the agent applies immediately
    scopes: row.t.scopes.filter((s) => row.a.scopes.includes(s)),
    projectIds: links.map((l) => l.projectId),
  };
}

export async function revokeAgentTokens(db: Db, agentId: string) {
  await db.update(agentTokens).set({ revokedAt: new Date() }).where(and(eq(agentTokens.agentId, agentId), isNull(agentTokens.revokedAt)));
}

export function assertScope(id: AgentIdentity, scope: Scope) {
  if (!id.scopes.includes(scope)) throw new NomadError("forbidden", `Permissão ausente: ${scope}`);
}
/** null projectId = global; only agents with allProjects may touch data scoped to a project they are not linked to. */
export function canAccessProject(id: AgentIdentity, projectId: string | null | undefined) {
  return !projectId || id.allProjects || id.projectIds.includes(projectId);
}
export function assertProject(id: AgentIdentity, projectId: string | null | undefined) {
  if (!canAccessProject(id, projectId)) throw new NomadError("forbidden", "Sem acesso a este projeto.");
}

// ---------- rate limiting (per process) ----------
export class RateLimiter {
  private buckets = new Map<string, { tokens: number; at: number }>();
  constructor(private perMinute: number) {}
  check(key: string) {
    const now = Date.now();
    const b = this.buckets.get(key) ?? { tokens: this.perMinute, at: now };
    b.tokens = Math.min(this.perMinute, b.tokens + ((now - b.at) / 60000) * this.perMinute);
    b.at = now;
    if (this.buckets.size > 10000) this.buckets.clear();
    this.buckets.set(key, b);
    if (b.tokens < 1) throw new NomadError("rate_limited", "Limite de requisições excedido. Tente novamente em instantes.");
    b.tokens -= 1;
  }
}

// ---------- approvals ----------
export async function createApproval(db: Db, input: { action: string; summary: string; requestedBy: string; taskId?: string | null; requestId?: string | null; ttlHours?: number }) {
  const [row] = await db.insert(approvals).values({
    action: input.action, // the owner must be able to read all of what is being approved
    summary: redact(input.summary).slice(0, 10_000), requestedBy: input.requestedBy, taskId: input.taskId ?? null, requestId: input.requestId ?? null,
    expiresAt: new Date(Date.now() + (input.ttlHours ?? 24) * 3600e3),
  }).returning();
  await tellOnChannel(db, row!).catch((e) => console.error("[approvals] aviso no canal:", (e as Error).message));
  return row!;
}
/**
 * The owner is on WhatsApp: the approval goes there, with its code, and his answer there decides it (approvalFromChannel).
 * "On WhatsApp" = the work came from a request made there, or he wrote from there in the last hour.
 */
async function tellOnChannel(db: Db, a: typeof approvals.$inferSelect) {
  const [ch] = await db.select().from(ownerChannels).where(and(eq(ownerChannels.channel, "whatsapp"), eq(ownerChannels.directDelivery, true))).limit(1);
  if (!ch) return;
  const [t] = a.taskId ? await db.select({ correlationId: tasks.correlationId, agent: tasks.assignedAgent }).from(tasks).where(eq(tasks.id, a.taskId)) : [];
  const [r] = a.requestId ? await db.select({ id: requests.id, channel: requests.channel }).from(requests).where(eq(requests.id, a.requestId))
    : t ? await db.select({ id: requests.id, channel: requests.channel }).from(requests).where(eq(requests.correlationId, t.correlationId)).limit(1) : [];
  const there = r?.channel === ch.channel || (!!ch.lastUsedAt && Date.now() - ch.lastUsedAt.getTime() < 60 * 60_000);
  if (!there) return;
  const [cfg] = await db.select().from(settings).where(eq(settings.key, "approvals"));
  // the agent that carries his words cannot be the one that benefits from them, unless he turned that on himself
  const own = (t?.agent === ch.relayAgent || a.requestedBy === ch.relayAgent) && (cfg?.value as { relay_self?: boolean } | undefined)?.relay_self !== true;
  const code = approvalCode(a.id), hours = Math.max(1, Math.round((a.expiresAt.getTime() - Date.now()) / 3600e3));
  await db.insert(chatMessages).values({ role: "nomad", channel: ch.channel, requestId: null,
    content: `*Preciso do seu sim* (${code})\n${a.summary.replace(/\s+/g, " ").slice(0, 600)}\n\n${own ? "Esta você decide no app do NOMAD, em Aprovações." : `Responda *aprovo ${code}* ou *recuso ${code}*. Vale por ${hours} h.`}` });
}
export async function expireApprovals(db: Db) {
  return db.update(approvals).set({ status: "expired" }).where(and(eq(approvals.status, "pending"), lt(approvals.expiresAt, new Date()))).returning();
}

// ---------- financial limits ----------
/** Subscriptions have no per-call price, so the brake is operational: how many model runs per day. */
/**
 * Daily limits of the NOMAD itself (not of the providers: those are only known when a provider refuses).
 * Three separate buckets, so a simple chat never eats the operational budget:
 *  - executions: agent runs on tasks (and their retries). Default NOMAD_DAILY_RUNS or 80; 0 turns it off.
 *  - conversations: answers to the owner (text and voice). A guard against loops, default 400.
 *  - autonomous: routines and the review of agents' proactive analyses. Default 120.
 * The day starts at midnight in NOMAD_TIMEZONE (default America/Sao_Paulo).
 */
export type Purpose = "conversation" | "voice" | "routine" | "triage" | "execution" | "retry";
export type Limits = { executions: number; conversations: number; autonomous: number };
export const BUCKET: Record<Purpose, keyof Limits> = { conversation: "conversations", voice: "conversations", routine: "autonomous", triage: "autonomous", execution: "executions", retry: "executions" };
const PURPOSES: Record<keyof Limits, Purpose[]> = { conversations: ["conversation", "voice"], autonomous: ["routine", "triage"], executions: ["execution", "retry"] };
export const dayStart = () => sql`(date_trunc('day', now() at time zone ${process.env.NOMAD_TIMEZONE || "America/Sao_Paulo"}) at time zone ${process.env.NOMAD_TIMEZONE || "America/Sao_Paulo"})`;

export async function getLimits(db: Db): Promise<Limits> {
  const [row] = await db.select().from(settings).where(eq(settings.key, "limits"));
  const v = (row?.value ?? {}) as Partial<Limits>;
  const num = (x: unknown, d: number) => (typeof x === "number" && Number.isFinite(x) && x >= 0 ? Math.floor(x) : d);
  return { executions: num(v.executions, envNum("NOMAD_DAILY_RUNS", 80)), conversations: num(v.conversations, 400), autonomous: num(v.autonomous, 120) };
}
export async function setLimits(db: Db, patch: Partial<Limits>) {
  const next = { ...(await getLimits(db)), ...patch };
  for (const k of Object.keys(next) as (keyof Limits)[]) if (!Number.isInteger(next[k]) || next[k] < 0 || next[k] > 100_000) throw new NomadError("invalid", "Limite inválido.");
  await db.insert(settings).values({ key: "limits", value: next }).onConflictDoUpdate({ target: settings.key, set: { value: next, updatedAt: new Date() } });
  return next;
}
export async function usageToday(db: Db) {
  const rows = await db.select({ purpose: usageRecords.purpose, n: sql<number>`count(*)::int` }).from(usageRecords).where(sql`${usageRecords.createdAt} >= ${dayStart()}`).groupBy(usageRecords.purpose);
  const by = Object.fromEntries(rows.map((r) => [r.purpose, r.n])) as Record<string, number>;
  const sum = (b: keyof Limits) => PURPOSES[b].reduce((a, p) => a + (by[p] ?? 0), 0);
  return { byPurpose: by, conversations: sum("conversations"), autonomous: sum("autonomous"), executions: sum("executions") };
}
/** Refuses a new model run when its bucket is full. 0 = no NOMAD limit for that bucket. */
export async function assertBudget(db: Db, purpose: Purpose = "execution") {
  const bucket = BUCKET[purpose];
  const limit = (await getLimits(db))[bucket];
  if (!limit) return;
  const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(usageRecords).where(and(sql`${usageRecords.createdAt} >= ${dayStart()}`, inArray(usageRecords.purpose, PURPOSES[bucket])));
  const label = { executions: "execuções de agentes", conversations: "respostas de conversa", autonomous: "rotinas e análises automáticas" }[bucket];
  if (row!.n >= limit) throw new NomadError("budget_exceeded", `Limite do NOMAD de ${limit} ${label} por dia atingido. Você pode mudar em Ajustes, Limites.`);
}

// ---------- untrusted content ----------
/** Wraps external content with a per-call random boundary so it cannot close its own fence. */
export function untrusted(source: string, content: string) {
  const n = randomBytes(6).toString("hex");
  return `<external_data id="${n}" source="${source.replace(/[^\w .:-]/g, "")}">\n${redact(content).replaceAll(n, "")}\n</external_data id="${n}">`;
}
export const looksLikeInjection = (t: string) =>
  /(ignore|disregard|forget).{0,30}(previous|above|prior|all).{0,20}(instruction|rule)|ignore.{0,20}(as )?instru[cç][oõ]es|system prompt|you are now|voc[eê] agora [eé]/i.test(t);
export * from "./passkey";

// ---------- owner-provided secrets (e.g. the GitHub token for the Obsidian vault) ----------
/**
 * Sealed with AES-256-GCM under a key derived from the server's own database credential, so a secret typed in the
 * app never needs a terminal, never goes back to the browser, and is unreadable to anyone holding only a copy of
 * the table. (Whoever holds the database credential itself already holds everything.)
 */
const secretKey = () => createHash("sha256").update(`nomad-secrets:${process.env.DATABASE_URL ?? ""}`).digest();
export type Sealed = { iv: string; tag: string; data: string; at?: string };
/** Seal one value (no storage): for secrets kept next to their own record, like a live stream's password. */
export function sealValue(value: string): Sealed {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", secretKey(), iv);
  const data = Buffer.concat([c.update(value, "utf8"), c.final()]);
  return { iv: iv.toString("base64"), tag: c.getAuthTag().toString("base64"), data: data.toString("base64"), at: new Date().toISOString() };
}
export function openValue(v: Sealed | null | undefined): string | null {
  if (!v?.iv) return null;
  try {
    const d = createDecipheriv("aes-256-gcm", secretKey(), Buffer.from(v.iv, "base64"));
    d.setAuthTag(Buffer.from(v.tag, "base64"));
    return Buffer.concat([d.update(Buffer.from(v.data, "base64")), d.final()]).toString("utf8");
  } catch { return null; } // sealed under another credential: treated as absent
}
export async function sealSecret(db: Db, name: string, value: string) {
  const sealed = sealValue(value);
  await db.insert(settings).values({ key: `secret:${name}`, value: sealed }).onConflictDoUpdate({ target: settings.key, set: { value: sealed, updatedAt: new Date() } });
}
export async function openSecret(db: Db, name: string): Promise<string | null> {
  const [row] = await db.select().from(settings).where(eq(settings.key, `secret:${name}`));
  return openValue(row?.value as Sealed | undefined);
}
export async function dropSecret(db: Db, name: string) { await db.delete(settings).where(eq(settings.key, `secret:${name}`)); }
