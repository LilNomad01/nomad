/**
 * NOMAD Cloud Computer: virtual computers of the NOMAD's own, independent of the owner's Mac.
 *
 * - Providers sit behind one small interface: Oracle Always Free (persistent, when the owner enrolled a VM), Vercel
 *   Sandbox (temporary, free Hobby allotment), E2B (when he saved a key). Their SDKs load only when used.
 * - ONE shared computer by default: whoever coordinates (the GPT, or a quick order said by the owner) uses the session
 *   that is already on, so the screen the owner watches is the one the agent controls.
 * - A batch of actions is one round trip, and comes back with the browser's real address and what can be clicked.
 * - The screen goes straight from the computer to the owner's browser. The server only hands the address to the
 *   authenticated owner; no frame passes through it or through the database.
 * - Idle or expired computers are shut down by the upkeep.
 */
import { createHash } from "node:crypto";
import { and, desc, eq, gt, inArray, sql } from "drizzle-orm";
import { approvals, chatMessages, computerSessions, settings, type Db } from "@nomad/database";
import { COMPUTER, NomadError, approvalCode, cloudOrder, computerAction, computerRisk, describeComputerAction, type CloudOrder, type ComputerAction } from "@nomad/shared";
import { audit, createApproval, dropSecret, openSecret, openValue, sealSecret, sealValue, type Sealed } from "@nomad/security";
import { refreshVercelUsage, runSandboxOp, vercelImage, vercelProvider, vercelUsage } from "./computer-vercel";
import { oracleNode, oracleProvider, oracleStatus } from "./computer-oracle";
import type { ActResult } from "./computer-node";

export interface ComputerMachine {
  id: string;
  /** the whole batch in order, stopping at the first failure; `page` when the provider can read the browser */
  act(actions: ComputerAction[], o?: { image?: boolean }): Promise<ActResult>;
  screenshot(): Promise<Uint8Array>;
  /** start the live view: returns its password and host */
  streamStart(): Promise<{ key: string; host: string }>;
  streamStop(): Promise<void>;
  /** the computer itself refuses the agent while the owner holds it (where supported; the server refuses always) */
  setOwner?(holding: boolean): Promise<void>;
  kill(): Promise<void>;
  /** what the provider needs to reach this machine again from another server (kept sealed with the session) */
  access?: Record<string, string>;
}
export interface ComputerProvider {
  name: string;
  /** whether its live view can be shown inside the chat (an iframe) or opens in its own tab */
  embeddable: boolean;
  maxMinutes: number;
  create(o: { timeoutMs: number; metadata: Record<string, string> }): Promise<ComputerMachine>;
  connect(id: string, access?: Record<string, string> | null): Promise<ComputerMachine>;
  kill(id: string, access?: Record<string, string> | null): Promise<void>;
  viewerUrl(s: { key: string; host: string }, interactive: boolean): string | Promise<string>;
  usage?(id: string): Promise<{ cpuMs: number; egressBytes: number }>;
}
/** For a provider that only has single operations (E2B): the batch runs from here, one call each. */
export interface Primitives {
  screenshot(): Promise<Uint8Array>;
  click(x: number, y: number, button: "left" | "right" | "middle", double: boolean): Promise<void>;
  move(x: number, y: number): Promise<void>;
  type(text: string): Promise<void>;
  press(keys: string | string[]): Promise<void>;
  scroll(direction: "up" | "down", amount: number): Promise<void>;
  launch(app: string, uri?: string): Promise<void>;
  open(url: string): Promise<void>;
  run(cmd: string, timeoutMs: number): Promise<{ stdout: string; stderr: string; exitCode: number }>;
  title(): Promise<string>;
}
export async function actWith(m: Primitives, actions: ComputerAction[], o: { image?: boolean } = {}): Promise<ActResult> {
  const t0 = Date.now(), done: ActResult["done"] = [];
  for (const a of actions) {
    const t = Date.now();
    try {
      let output: string | undefined;
      switch (a.do) {
        case "screenshot": break;
        case "click": if (a.x === undefined || a.y === undefined) throw new Error("neste provedor, clique por posição (x e y da imagem)"); await m.click(a.x, a.y, a.button, a.double); break;
        case "back": await m.press(["alt", "left"]); break;
        case "move": await m.move(a.x, a.y); break;
        case "type": if (a.target) throw new Error("neste provedor, clique no campo antes e digite sem target"); if (a.clear) { await m.press(["ctrl", "a"]); await m.press("backspace"); } await m.type(a.text); if (a.submit) await m.press("enter"); break;
        case "press": await m.press(a.keys); break;
        case "scroll": await m.scroll(a.direction, a.amount); break;
        case "launch": await m.launch(a.app, a.uri); break;
        case "open": await m.open(a.url); break;
        case "wait": await new Promise((r) => setTimeout(r, a.ms)); break;
        case "window": output = await m.title(); break;
        case "video": await m.open(`https://www.youtube.com/results?search_query=${encodeURIComponent(a.query)}`); break;
        case "read": output = await m.title(); break; // this provider cannot read inside the page
        case "run": {
          const r = await m.run(a.cmd, a.timeout_s * 1000);
          output = `exit ${r.exitCode}\n${r.stdout.slice(-3000)}${r.stderr ? `\n[stderr] ${r.stderr.slice(-1500)}` : ""}`;
          if (r.exitCode !== 0) throw Object.assign(new Error(`comando saiu com ${r.exitCode}`), { output });
        }
      }
      done.push({ ok: true, ms: Date.now() - t, ...(output !== undefined ? { output } : {}) });
    } catch (e) { done.push({ ok: false, ms: Date.now() - t, error: (e as Error).message.slice(0, 300), ...((e as { output?: string }).output ? { output: (e as { output?: string }).output } : {}) }); break; }
  }
  const image = o.image ? await m.screenshot().then((b) => ({ mime: "image/png", data: Buffer.from(b).toString("base64") })).catch(() => null) : null;
  return { done, page: null, image, ms: Date.now() - t0 };
}

const KEY_SECRET = "e2b_api_key";
const FLAG = "cloud_computer";

/** E2B Desktop (MIT): a Linux desktop (Xfce) with Chrome, terminal and files, in a Firecracker microVM. */
export async function e2bProvider(apiKey: string): Promise<ComputerProvider> {
  const { Sandbox } = await import("@e2b/desktop"); // loaded only when a computer is really used
  const wrap = (s: any): ComputerMachine => { const prim: Primitives = {
    screenshot: () => s.screenshot(),
    click: async (x, y, button, double) => {
      if (double) { await s.moveMouse(x, y); return s.doubleClick(x, y); }
      return button === "right" ? s.rightClick(x, y) : button === "middle" ? s.middleClick(x, y) : s.leftClick(x, y);
    },
    move: (x, y) => s.moveMouse(x, y),
    type: (t) => s.write(t, { chunkSize: 40, delayInMs: 15 }),
    press: (k) => s.press(k),
    scroll: (d, a) => s.scroll(d, a),
    launch: (app, uri) => s.launch(app, uri),
    open: (u) => s.open(u),
    run: async (cmd, timeoutMs) => {
      try { const r = await s.commands.run(cmd, { timeoutMs }); return { stdout: r.stdout, stderr: r.stderr, exitCode: r.exitCode }; }
      catch (e: any) { if (typeof e?.exitCode === "number") return { stdout: e.stdout ?? "", stderr: e.stderr ?? String(e.message), exitCode: e.exitCode }; throw e; }
    },
    title: async () => { try { return await s.getWindowTitle(await s.getCurrentWindowId()); } catch { return ""; } },
  }; return {
    id: s.sandboxId,
    act: (actions, o) => actWith(prim, actions, o),
    screenshot: prim.screenshot,
    streamStart: async () => {
      await s.commands.run("pkill x11vnc; pkill -f novnc_proxy; true").catch(() => {}); // a fresh password each time it starts
      await s.stream.start({ requireAuth: true });
      return { key: s.stream.getAuthKey(), host: s.getHost(6080) };
    },
    streamStop: async () => { await s.commands.run("pkill x11vnc; pkill -f novnc_proxy; true").catch(() => {}); },
    kill: async () => { await s.kill(); },
  }; };
  return {
    name: "e2b",
    embeddable: true,
    maxMinutes: COMPUTER.maxMinutes,
    viewerUrl: (st, interactive) => {
      const url = new URL(`https://${st.host}/vnc.html`);
      for (const [k, v] of Object.entries({ autoconnect: "true", resize: "scale", reconnect: "true" })) url.searchParams.set(k, v);
      if (!interactive) url.searchParams.set("view_only", "true");
      url.searchParams.set("password", st.key);
      return url.toString();
    },
    create: async (o) => wrap(await Sandbox.create({ apiKey, timeoutMs: o.timeoutMs, metadata: o.metadata, resolution: [1280, 800] } as any)),
    connect: async (id) => wrap(await Sandbox.connect(id, { apiKey })),
    kill: async (id) => { await Sandbox.kill(id, { apiKey }); },
  };
}

let testProvider: ComputerProvider | null = null;
/** Tests replace the provider; nothing else can. */
export function setComputerProviderForTests(p: ComputerProvider | null) { testProvider = p; machines.clear(); }

// one live connection per computer and process: actions in a row do not reconnect each time
const machines = new Map<string, { m: ComputerMachine; at: number }>();

export async function computerConfig(db: Db) {
  const [flag] = await db.select().from(settings).where(eq(settings.key, FLAG));
  const enabled = (flag?.value as { enabled?: boolean } | undefined)?.enabled !== false; // on unless the owner turned it off (free providers only)
  const key = testProvider ? "test" : await openSecret(db, KEY_SECRET);
  const image = testProvider ? null : await vercelImage(db).catch(() => null);
  const vercel = image?.status === "ready";
  const oracle = !testProvider && !!(await oracleNode(db).catch(() => null));
  return { enabled, oracle, configured: !!key || vercel || oracle || !!testProvider, provider: testProvider?.name ?? (oracle ? "oracle" : vercel || !key ? "vercel" : "e2b"), key, e2b: !!key, vercel, image };
}

export async function saveComputerConfig(db: Db, input: { key?: string; enabled?: boolean }, by = "user") {
  if (input.key !== undefined) {
    const k = input.key.trim();
    if (!/^e2b_[A-Za-z0-9]{20,}$/.test(k)) throw new NomadError("invalid", "Chave do E2B inválida: ela começa com e2b_ (console do E2B → API Keys).");
    await sealSecret(db, KEY_SECRET, k);
  }
  if (input.enabled !== undefined) {
    await db.insert(settings).values({ key: FLAG, value: { enabled: input.enabled } })
      .onConflictDoUpdate({ target: settings.key, set: { value: { enabled: input.enabled }, updatedAt: new Date() } });
  }
  await audit(db, by, "computer.configure", "ok", "e2b", input.key !== undefined ? "chave salva (selada)" : `ligado=${input.enabled}`);
}
/** Removes the E2B key. The feature itself stays on only if the Vercel Sandbox can still provide computers. */
export async function clearComputerConfig(db: Db, by = "user") {
  await dropSecret(db, KEY_SECRET);
  const img = await vercelImage(db).catch(() => null);
  if (img?.status !== "ready") await saveComputerConfig(db, { enabled: false }, by);
  else await audit(db, by, "computer.configure", "ok", "e2b", "chave removida");
}

/**
 * A provider for a NEW computer: the owner's Oracle VM when it answers, the Vercel Sandbox (free monthly allotment of
 * the plan the NOMAD already runs on), then the E2B with his key. Never a paid plan, never the Mac.
 */
async function newProvider(db: Db): Promise<ComputerProvider> {
  if (testProvider) return testProvider;
  const cfg = await computerConfig(db);
  if (!cfg.enabled) throw new NomadError("unavailable", "Computador na nuvem desligado (Ajustes → Computador na nuvem).", "computer_off");
  const why: string[] = [];
  if (cfg.oracle) {
    const st = await oracleStatus(db);
    if (st?.online) return oracleProvider(db);
    why.push(`a VM da Oracle não respondeu${st && "error" in st ? ` (${st.error})` : ""}`);
  }
  const u = await vercelUsage(db);
  if (u.blocked) why.push(`a franquia grátis do Vercel Sandbox deste mês está perto do fim (CPU ${Math.round(u.cpuShare * 100)}%, tráfego ${Math.round(u.egressShare * 100)}%)`);
  else if (cfg.vercel) return vercelProvider(db);
  if (cfg.key) return e2bProvider(cfg.key);
  if (!u.blocked) throw new NomadError("unavailable", "A imagem do computador na nuvem ainda não está pronta.", "computer_preparing");
  throw new NomadError("unavailable", `Sem computador disponível: ${why.join("; ")} e não há E2B configurado.`, "computer_quota");
}
/** The provider of an existing computer, by the name kept with its session. */
async function providerOf(db: Db, name: string): Promise<ComputerProvider> {
  if (testProvider) return testProvider;
  if (name === "vercel") return vercelProvider(db);
  if (name === "oracle") return oracleProvider(db);
  const key = await openSecret(db, KEY_SECRET);
  if (!key) throw new NomadError("unavailable", "A chave do E2B foi removida.", "computer_not_configured");
  return e2bProvider(key);
}
const accessOf = (s: typeof computerSessions.$inferSelect) => { const v = openValue(s.access as Sealed | null); return v ? JSON.parse(v) as Record<string, string> : null; };

async function machine(db: Db, s: typeof computerSessions.$inferSelect): Promise<ComputerMachine> {
  if (!s.externalId) throw new NomadError("conflict", "O computador ainda está ligando.");
  const hit = machines.get(s.externalId);
  if (hit && Date.now() - hit.at < 10 * 60_000) { hit.at = Date.now(); return hit.m; }
  const m = await (await providerOf(db, s.provider)).connect(s.externalId, accessOf(s));
  machines.set(s.externalId, { m, at: Date.now() });
  return m;
}

const ACTIVE = ["starting", "running", "owner"];

export async function getComputer(db: Db, id: string) {
  const [s] = await db.select().from(computerSessions).where(eq(computerSessions.id, id));
  if (!s) throw new NomadError("not_found", "Sessão de computador não encontrada.");
  return s;
}

export function computerView(s: typeof computerSessions.$inferSelect) {
  return {
    session_id: s.id, provider: s.provider, status: s.status, goal: s.goal, agent: s.agent, task_id: s.taskId, request_id: s.requestId,
    activity: s.activity, actions: s.actions, started_at: s.createdAt, last_action_at: s.lastActionAt, expires_at: s.expiresAt,
    ended_at: s.endedAt, end_reason: s.endReason, error: s.error, watching: !!s.streamKey, cpu_ms: s.cpuMs, egress_bytes: s.egressBytes,
  };
}

/**
 * The computer for this work: the one that is on (shared by the owner's quick orders and whoever coordinates), or a new
 * one. Two orders at the same instant get the same computer: choosing is done under a lock.
 */
export async function startComputer(db: Db, o: { goal: string; agent: string; taskId?: string | null; requestId?: string | null; minutes?: number; fresh?: boolean }) {
  const pick = (rows: (typeof computerSessions.$inferSelect)[]) => rows.find((s) => o.requestId && s.requestId === o.requestId) ?? rows.find((s) => o.taskId && s.taskId === o.taskId) ?? (o.fresh ? undefined : rows[0]);
  const liveRows = (d: Pick<Db, "select">) => d.select().from(computerSessions).where(and(inArray(computerSessions.status, ACTIVE), gt(computerSessions.expiresAt, new Date()))).orderBy(desc(computerSessions.createdAt));
  const reuse = async (s: typeof computerSessions.$inferSelect) => {
    for (let i = 0; s.status === "starting" && i < 80; i++) { await new Promise((r) => setTimeout(r, 500)); s = await getComputer(db, s.id); }
    if (!ACTIVE.includes(s.status) || s.status === "starting") throw new NomadError("unavailable", s.error ?? "O computador não terminou de ligar.", "computer_provider");
    return { ...computerView(s), reused: true };
  };
  const on = pick(await liveRows(db));
  if (on) return reuse(on);
  const prov = await newProvider(db);
  const minutes = Math.min(Math.max(o.minutes ?? COMPUTER.defaultMinutes, 5), prov.maxMinutes);
  const got = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('nomad-computer-start'))`);
    const live = await liveRows(tx);
    const same = pick(live);
    if (same) return { same };
    if (live.length >= COMPUTER.maxActive)
      throw new NomadError("conflict", `Já há ${live.length} computadores na nuvem ligados (limite ${COMPUTER.maxActive}). Encerre um com cloud_computer_stop antes.`, "computer_limit");
    const [row] = await tx.insert(computerSessions).values({
      provider: prov.name, goal: o.goal.slice(0, 500), agent: o.agent, taskId: o.taskId ?? null, requestId: o.requestId ?? null,
      activity: "ligando o computador", expiresAt: new Date(Date.now() + minutes * 60_000),
    }).returning();
    return { row };
  });
  if (got.same) return reuse(got.same);
  const row = got.row;
  try {
    // the provider ends the machine by itself a minute after the session's limit, even if this server never runs again
    const m = await prov.create({ timeoutMs: (minutes + 1) * 60_000, metadata: { nomad_session: row!.id, agent: o.agent } });
    machines.set(m.id, { m, at: Date.now() });
    const [s] = await db.update(computerSessions).set({ externalId: m.id, status: "running", activity: "computador pronto", access: m.access ? sealValue(JSON.stringify(m.access)) : null, updatedAt: new Date() })
      .where(eq(computerSessions.id, row!.id)).returning();
    await audit(db, o.agent, "computer.start", "ok", row!.id, `${prov.name} ${m.id}: ${o.goal.slice(0, 120)}`);
    return { ...computerView(s!), reused: false };
  } catch (e) {
    const msg = (e as Error).message.slice(0, 400);
    await db.update(computerSessions).set({ status: "failed", error: msg, endedAt: new Date(), endReason: "falhou ao ligar", updatedAt: new Date() }).where(eq(computerSessions.id, row!.id));
    await audit(db, o.agent, "computer.start", "error", row!.id, msg);
    throw new NomadError("unavailable", `O provedor não ligou o computador: ${msg}`, "computer_provider");
  }
}

const hashOf = (sessionId: string, actions: ComputerAction[]) => createHash("sha256").update(`${sessionId}:${JSON.stringify(actions)}`).digest("hex");

/**
 * Runs the agent's actions in order and stops at the first failure. Free inside the computer; an action that
 * reaches outside asks the owner once, bound to exactly these actions (a decided approval is used once).
 */
export async function computerAct(db: Db, id: string, raw: unknown[], by: string, o: { approvalId?: string; requestId?: string | null; observe?: boolean; goal?: string } = {}) {
  const actions = raw.map((a) => computerAction.parse(a));
  if (!actions.length || actions.length > COMPUTER.actionsPerCall) throw new NomadError("invalid", `Envie de 1 a ${COMPUTER.actionsPerCall} ações.`);
  let s = await getComputer(db, id);
  if (s.status === "owner") throw new NomadError("conflict", "O dono assumiu o controle deste computador. Espere ele devolver.", "owner_control");
  if (s.status !== "running" || s.expiresAt.getTime() < Date.now()) throw new NomadError("conflict", `Computador ${s.status === "running" ? "expirado" : s.status}.`, "computer_closed");

  const risky = actions.map((a) => [a, computerRisk(a)] as const).filter(([, r]) => r);
  if (risky.length) {
    const hash = hashOf(id, actions);
    const pending = s.pendingAction as { hash: string; approvalId: string } | null;
    let ok = false;
    if (o.approvalId) {
      const [ap] = await db.select().from(approvals).where(eq(approvals.id, o.approvalId));
      if (ap?.status === "approved" && ap.action === "computer.action" && pending?.approvalId === ap.id && pending.hash === hash) {
        // used once: the same yes cannot run these actions again
        const [taken] = await db.update(computerSessions).set({ pendingAction: null }).where(and(eq(computerSessions.id, id), sql`${computerSessions.pendingAction}->>'approvalId' = ${ap.id}`)).returning();
        ok = !!taken;
      } else if (ap && ap.status === "pending") {
        return { session_id: id, ok: false, needs_approval: true, code: approvalCode(ap.id), approval_id: ap.id, summary: ap.summary, done: [] };
      }
    }
    if (!ok) {
      const summary = `Computador na nuvem (${s.goal.slice(0, 160)}): ${risky.map(([a, r]) => `${describeComputerAction(a)} — ${r}`).join("; ")}`;
      const ap = await createApproval(db, { action: "computer.action", summary: summary.slice(0, 900), requestedBy: by, requestId: o.requestId ?? s.requestId, taskId: s.taskId, ttlHours: 0.5 });
      await db.update(computerSessions).set({ pendingAction: { hash, approvalId: ap.id }, updatedAt: new Date() }).where(eq(computerSessions.id, id));
      return { session_id: id, ok: false, needs_approval: true, code: approvalCode(ap.id), approval_id: ap.id, summary: ap.summary, done: [],
        how: "Mostre o código ao dono. Depois do sim, chame cloud_computer_execute de novo com as MESMAS ações e approval_id." };
    }
  }

  const t0 = Date.now();
  let r: ActResult;
  try { r = await (await machine(db, s)).act(actions, { image: o.observe || actions.some((a) => a.do === "screenshot") }); }
  catch (e) {
    if (e instanceof NomadError && e.reason === "owner_control") throw e;
    machines.delete(s.externalId ?? "");
    throw new NomadError("unavailable", `O computador na nuvem não respondeu: ${(e as Error).message.slice(0, 200)}. O efeito desta ação é incerto: olhe a tela (cloud_computer_screenshot) antes de repetir.`, "computer_unreachable");
  }
  const done = r.done.map((d, i) => ({ action: describeComputerAction(actions[i]!), ...d }));
  const failed = done.some((d) => !d.ok);
  const last = done.filter((d, i) => !d.ok || actions[i]!.do !== "read").at(-1); // reading is not something to report
  await db.update(computerSessions).set({ actions: sql`${computerSessions.actions} + ${done.length}`, lastActionAt: new Date(), agent: by, ...(o.goal ? { goal: o.goal.slice(0, 500) } : {}),
    activity: (failed ? `falhou: ${last?.action}` : last?.action ?? s.activity).slice(0, 200), updatedAt: new Date() }).where(eq(computerSessions.id, id));
  return { session_id: id, provider: s.provider, ok: !failed, done, stopped: failed, url: r.page?.url ?? null, title: r.page?.title ?? null, elements: r.page?.elements ?? null,
    ms: Date.now() - t0, ms_inside: r.ms, ...(r.image ? { __image: r.image } : {}) };
}

/** "Abra o YouTube": the computer that is on (or a new one) goes there, in one call; proof is the browser's own address. */
export async function navigateComputer(db: Db, url: string, by: string, o: { sessionId?: string; requestId?: string | null; observe?: boolean; goal?: string } = {}) {
  const goal = o.goal ?? `abrir ${(() => { try { return new URL(url).host; } catch { return url; } })()}`;
  const s = o.sessionId ? { ...computerView(await getComputer(db, o.sessionId)), reused: true } : await startComputer(db, { goal, agent: by, requestId: o.requestId });
  const r = await computerAct(db, s.session_id, [{ do: "open", url }], by, { requestId: o.requestId, observe: o.observe, goal });
  return { ...r, reused: s.reused };
}

/** The first video its owner allows to play outside YouTube (YouTube's own oEmbed says so); without that answer, the first one. */
export async function pickVideo(lines: string, skip: string[] = []) {
  const all = lines.split("\n").map((l) => { const [href, title] = l.split("\t"); const id = href?.match(/[?&]v=([\w-]{11})/)?.[1]; return id ? { id, title: (title || "vídeo").replace(/[“”\n]/g, "").slice(0, 160) } : null; }).filter((v): v is { id: string; title: string } => !!v);
  const ok = await Promise.all(all.map((v) => fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${v.id}`)}`, { signal: AbortSignal.timeout(2500) }).then((r) => r.status, () => 0)));
  return all.find((v, i) => ok[i] === 200 && !skip.includes(v.id)) ?? all[0] ?? null;
}
/** The answer that also opens the player beside the conversation (see computer-panel.tsx, PLAY). */
export const videoLine = (v: { id: string; title: string }) => `Abri “${v.title}” no painel: https://www.youtube.com/watch?v=${v.id}`;

/** A plain order for the cloud computer, done; `text` is what really happened. */
export async function doCloudOrder(db: Db, order: CloudOrder, by: string, o: { requestId?: string | null } = {}) {
  if (order.op === "stop") {
    const on = await activeComputers(db);
    for (const c of on) await stopComputer(db, c.session_id, "owner", "encerrado pelo dono");
    return { ok: true, text: on.length ? "Computador na nuvem desligado." : "Nenhum computador na nuvem estava ligado.", run: null };
  }
  if (order.op === "open") {
    const r = await navigateComputer(db, order.url, by, { goal: `abrir ${order.label}`, requestId: o.requestId });
    return { ok: r.ok, run: r, text: r.ok ? `Abri ${order.label} no computador na nuvem.` : `O computador na nuvem ligou, mas ${order.label} não abriu: ${(r.done.at(-1) as { error?: string } | undefined)?.error ?? "sem motivo informado"}.` };
  }
  let skip: string[] = [];
  if (!order.query) { // "outro vídeo": same subject as before, never one already shown
    const said = await db.select({ role: chatMessages.role, content: chatMessages.content }).from(chatMessages).orderBy(desc(chatMessages.createdAt)).limit(40);
    skip = said.flatMap((m) => (m.role === "nomad" ? [...m.content.matchAll(/watch\?v=([\w-]{11})/g)].map((x) => x[1]!) : []));
    const before = said.filter((m) => m.role === "user").map((m) => cloudOrder(m.content)).find((x) => x?.op === "video" && x.query);
    const title = said.find((m) => m.role === "nomad" && /watch\?v=/.test(m.content))?.content.match(/“([^”]+)”|\[([^\]]+)\]/);
    const query = before?.op === "video" ? before.query : title?.[1] ?? title?.[2];
    if (!query) return { ok: false, text: "Outro vídeo de quê, chefe?", run: null };
    order = { ...order, query, label: query };
  }
  const { query } = order, goal = `tocar ${order.label} no YouTube`;
  const play = async () => { const s = await startComputer(db, { goal, agent: by, requestId: o.requestId }); return { ...(await computerAct(db, s.session_id, [{ do: "video", query }], by, { requestId: o.requestId, goal })), reused: s.reused }; };
  let r = await play(), d = r.done.at(-1) as { ok: boolean; error?: string; output?: string } | undefined;
  // a computer that was already on when the NOMAD was updated does not know how yet: a new one takes its place
  if (d && !d.ok && /ação desconhecida/.test(d.error ?? "")) { await stopComputer(db, r.session_id, by, "atualizado"); r = await play(); d = r.done.at(-1) as typeof d; }
  const v = d?.ok ? await pickVideo(d.output ?? "", skip) : null;
  return { ok: !!v, run: r, text: v ? videoLine(v) : `Não achei o vídeo: ${d?.error ?? "o YouTube não mostrou resultados"}.` };
}

// ---------------- first use: the Vercel image is prepared by itself, and the order waits for it ----------------
const PENDING = "computer_pending";
/** Starts the one-time preparation and keeps the order; `followPreparation` (web) carries it out when it is ready. */
export async function prepareComputer(db: Db, order?: { url: string; label: string; by: string; requestId?: string | null }) {
  if (order) await db.insert(settings).values({ key: PENDING, value: { ...order, at: Date.now() } }).onConflictDoUpdate({ target: settings.key, set: { value: { ...order, at: Date.now() }, updatedAt: new Date() } });
  const img = await runSandboxOp(db, { op: "prep_start" });
  return { preparing: true, status: img?.status ?? "preparing", about_seconds: 120,
    message: `Preparando o computador na nuvem pela primeira vez (cerca de 2 min, só desta vez).${order ? ` Abro ${order.label} assim que ficar pronto.` : ""}` };
}
/** Follows the preparation to its end and then does the order that was waiting (one worker only takes it). */
export async function followPreparation(db: Db, maxMs = 270_000) {
  const t0 = Date.now();
  while (Date.now() - t0 < maxMs) {
    const img = await runSandboxOp(db, { op: "prep_check" }).catch(() => null);
    if (img && img.status !== "preparing" && img.status !== "saving") {
      const [p] = await db.delete(settings).where(eq(settings.key, PENDING)).returning();
      const v = p?.value as { url: string; label: string; by: string; requestId?: string | null; at: number } | undefined;
      if (!v || Date.now() - v.at > 30 * 60_000) return img.status as string;
      const text = img.status !== "ready" ? `Não consegui preparar o computador na nuvem: ${img.error ?? "falhou"}.`
        : await navigateComputer(db, v.url, v.by, { requestId: v.requestId }).then((r) => (r.ok ? `Abri ${v.label} no computador na nuvem.` : `O computador na nuvem ligou, mas ${v.label} não abriu: ${r.done.at(-1)?.error ?? "sem motivo"}.`)).catch((e) => `O computador na nuvem não abriu: ${(e as Error).message}`);
      await db.insert(chatMessages).values({ role: "nomad", content: text, channel: "app" });
      return img.status as string;
    }
    await new Promise((r) => setTimeout(r, 4000));
  }
  return "preparing";
}
export const isPreparing = (e: unknown) => e instanceof NomadError && e.reason === "computer_preparing";

export async function stopComputer(db: Db, id: string, by: string, reason = "encerrado") {
  const s = await getComputer(db, id);
  if (!ACTIVE.includes(s.status)) return computerView(s);
  if (s.externalId) {
    machines.delete(s.externalId);
    try { await (await providerOf(db, s.provider)).kill(s.externalId, accessOf(s)); }
    catch (e) { await audit(db, by, "computer.stop", "error", id, (e as Error).message.slice(0, 300)); } // the provider's own timeout still ends it
  }
  const [e] = await db.update(computerSessions).set({ status: "ended", endedAt: new Date(), endReason: reason, streamKey: null, streamHost: null, pendingAction: null, access: null, updatedAt: new Date() })
    .where(eq(computerSessions.id, id)).returning();
  await audit(db, by, "computer.stop", "ok", id, reason);
  return computerView(e!);
}

/**
 * The owner's live view. The address carries the session's stream password, so it only goes to the authenticated
 * owner; view-only unless he takes control. Two of his devices share the same live view.
 */
export async function watchComputer(db: Db, id: string, o: { interactive?: boolean } = {}) {
  const s = await getComputer(db, id);
  if (!ACTIVE.includes(s.status) || !s.externalId) throw new NomadError("conflict", "Este computador não está ligado.");
  let key = openValue(s.streamKey as Sealed | null), host = s.streamHost;
  if (!key || !host) {
    const st = await (await machine(db, s)).streamStart();
    key = st.key; host = st.host;
    await db.update(computerSessions).set({ streamKey: sealValue(key), streamHost: host, updatedAt: new Date() }).where(eq(computerSessions.id, id));
  }
  await db.update(computerSessions).set({ lastViewedAt: new Date() }).where(eq(computerSessions.id, id));
  const prov = await providerOf(db, s.provider);
  return { url: await prov.viewerUrl({ key, host }, !!o.interactive), interactive: !!o.interactive, embeddable: prov.embeddable, provider: prov.name };
}
/** The viewer says it is still open; with nobody watching, the upkeep stops the frames. */
export async function stillWatching(db: Db, id: string) {
  await db.update(computerSessions).set({ lastViewedAt: new Date() }).where(and(eq(computerSessions.id, id), inArray(computerSessions.status, ACTIVE)));
}
export async function unwatchComputer(db: Db, id: string) {
  const s = await getComputer(db, id);
  if (s.streamKey && s.externalId && ACTIVE.includes(s.status)) await (await machine(db, s)).streamStop().catch(() => {});
  if (s.status === "owner") await machine(db, s).then((m) => m.setOwner?.(false)).catch(() => {});
  await db.update(computerSessions).set({ streamKey: null, streamHost: null, status: s.status === "owner" ? "running" : s.status, updatedAt: new Date() }).where(eq(computerSessions.id, id));
}

/** Owner takes control: the agent's actions are refused until he gives it back. */
export async function takeOverComputer(db: Db, id: string, by = "owner") {
  const s = await getComputer(db, id);
  if (s.status !== "running" && s.status !== "owner") throw new NomadError("conflict", "Este computador não está ligado.");
  await db.update(computerSessions).set({ status: "owner", activity: "você está no controle", updatedAt: new Date() }).where(eq(computerSessions.id, id));
  await machine(db, s).then((m) => m.setOwner?.(true)).catch(() => {});
  await audit(db, by, "computer.takeover", "ok", id);
  return watchComputer(db, id, { interactive: true });
}
export async function giveBackComputer(db: Db, id: string, by = "owner") {
  const [s] = await db.update(computerSessions).set({ status: "running", activity: "controle devolvido ao agente", updatedAt: new Date() })
    .where(and(eq(computerSessions.id, id), eq(computerSessions.status, "owner"))).returning();
  if (!s) throw new NomadError("conflict", "Você não está no controle deste computador.");
  await machine(db, s).then((m) => m.setOwner?.(false)).catch(() => {});
  await audit(db, by, "computer.giveback", "ok", id);
  return computerView(s);
}

// a small screenshot for the chat card, kept a few seconds in memory (never in the database)
const thumbs = new Map<string, { at: number; png: Uint8Array }>();
export async function computerThumbnail(db: Db, id: string) {
  const hit = thumbs.get(id);
  if (hit && Date.now() - hit.at < 8_000) return hit.png;
  const s = await getComputer(db, id);
  if (!ACTIVE.includes(s.status) || !s.externalId) throw new NomadError("conflict", "Este computador não está ligado.");
  const png = await (await machine(db, s)).screenshot();
  thumbs.set(id, { at: Date.now(), png });
  if (thumbs.size > 20) thumbs.delete(thumbs.keys().next().value!);
  return png;
}

export async function activeComputers(db: Db) {
  return (await db.select().from(computerSessions).where(inArray(computerSessions.status, ACTIVE)).orderBy(desc(computerSessions.createdAt)).limit(10)).map(computerView);
}

/** Shut down what nobody uses; stop frames nobody watches. Called by the cloud upkeep. */
export async function computerUpkeep(db: Db, now = Date.now()) {
  const live = await db.select().from(computerSessions).where(inArray(computerSessions.status, ACTIVE));
  let n = 0;
  if (!testProvider) {
    const img = await vercelImage(db).catch(() => null);
    if (img?.status === "preparing" || img?.status === "saving") await runSandboxOp(db, { op: "prep_check" }).catch(() => {});
    n += await refreshVercelUsage(db).catch(() => 0);
  }
  for (const s of live) {
    const lastUse = Math.max(s.lastActionAt?.getTime() ?? s.createdAt.getTime(), s.lastViewedAt?.getTime() ?? 0);
    if (s.status === "starting" && now - s.createdAt.getTime() > 5 * 60_000) {
      await db.update(computerSessions).set({ status: "failed", error: "não terminou de ligar em 5 min", endedAt: new Date(), endReason: "falhou ao ligar" }).where(eq(computerSessions.id, s.id));
      n++; continue;
    }
    if (s.expiresAt.getTime() < now) { await stopComputer(db, s.id, "nomad", "tempo da sessão esgotado").catch(() => {}); n++; continue; }
    if (now - lastUse > COMPUTER.idleMinutes * 60_000) { await stopComputer(db, s.id, "nomad", `ocioso por ${COMPUTER.idleMinutes} min`).catch(() => {}); n++; continue; }
    if (s.streamKey && now - (s.lastViewedAt?.getTime() ?? 0) > COMPUTER.viewerStaleMs) { await unwatchComputer(db, s.id).catch(() => {}); n++; }
  }
  return n;
}

/** Real numbers for Settings: sessions, minutes used, failures; nothing estimated. */
export async function computerUsage(db: Db) {
  const rows = await db.execute(sql`select
      count(*) filter (where status in ('starting','running','owner'))::int as active,
      count(*) filter (where created_at > now() - interval '7 days')::int as week,
      coalesce(round(sum(extract(epoch from (coalesce(ended_at, now()) - created_at))) filter (where created_at > now() - interval '7 days' and status <> 'failed') / 60), 0)::int as minutes_week,
      count(*) filter (where status = 'failed' and created_at > now() - interval '7 days')::int as failed_week,
      coalesce(sum(actions) filter (where created_at > now() - interval '7 days'), 0)::int as actions_week
    from computer_sessions`);
  const recent = await db.select().from(computerSessions).orderBy(desc(computerSessions.createdAt)).limit(8);
  const v = testProvider ? null : await vercelUsage(db).catch(() => null);
  return { ...(rows.rows[0] as Record<string, number>), recent: recent.map(computerView),
    vercel: v ? { cpu_ms: v.cpuMs, cpu_quota_ms: 5 * 3600_000, egress_bytes: v.egressBytes, egress_quota_bytes: 20 * 1024 ** 3, blocked: v.blocked, sessions: v.sessions,
      image: v.image ? { status: v.image.status, ready_at: v.image.readyAt ?? null, started_at: v.image.startedAt ?? null, error: v.image.error ?? null, log: v.image.log ?? null } : null } : null };
}
