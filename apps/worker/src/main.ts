import { eq, and } from "drizzle-orm";
import { agents, connect } from "@nomad/database";
import { envNum } from "@nomad/shared";
import { MemoryService } from "@nomad/memory";
import { seedAgents } from "@nomad/orchestrator";
import { defaultExecutors, parseWorkspaces } from "@nomad/connectors";
import { ClaudeBrain, CodexBrain, FallbackBrain, Nomad } from "@nomad/core";
import { Worker, availability } from "./worker";
import { EngineControlLoop, acquireLock, backoff, restWithWake, rotateLog, safeError, transient, untilOnline } from "./lifecycle";

let stop = false;
for (const s of ["SIGINT", "SIGTERM"] as const) process.on(s, () => { stop = true; wake?.(); });
// a connection that drops inside a background step must not take the engine down; a real defect still does (launchd restarts it)
for (const ev of ["unhandledRejection", "uncaughtException"] as const) process.on(ev, (e: unknown) => {
  console.error(`[motor] ${transient(e) ? "conexão perdida" : "erro fatal"}: ${safeError(e)}`);
  if (!transient(e)) process.exit(1);
});
rotateLog();
const releaseLock = await acquireLock(() => stop); // one engine per Mac: a second copy waits
// this Mac has no key of the Vercel Sandbox: its operations go through the web, signed (the same way the MCP does)
if (process.env.NOMAD_WEB_URL) (globalThis as { __nomadSandboxRelay?: string }).__nomadSandboxRelay = process.env.NOMAD_WEB_URL;
const { db, close } = connect();
const online = <T>(what: string, run: () => Promise<T>) => untilOnline(what, run, { stop: () => stop });
await online("partida", () => seedAgents(db)); // adds catalogue entries that are new in this version; never overwrites
// the paid-API agent from earlier versions leaves the roster, unless someone actually used it
await online("partida", () => db.update(agents).set({ revokedAt: new Date() }).where(and(eq(agents.slug, "claude-api"), eq(agents.integrationLevel, "not_configured"))));
const executors = defaultExecutors();
const memory = new MemoryService(db); // text search only: no embedding service
// GPT first; Claude (your subscription) answers when GPT hits its limit or fails, and the reply says so
const brain = new FallbackBrain(db, new CodexBrain(db), new ClaudeBrain(db));
const nomad = new Nomad(db, brain, memory, availability(db, executors));
const worker = new Worker({ db, memory, executors, nomad, brainHealth: () => brain.health(), workspaces: parseWorkspaces() });
const h = (await online("cérebro", () => brain.health())) ?? { available: false, detail: "encerrando" };
console.log(`[worker] cérebro: ${h.available ? h.detail : `indisponível: ${h.detail}`}`);
for (const e of executors) { const x = await e.health(); console.log(`[worker] ${e.slug}: ${x.available ? "disponível" : "indisponível"}`); }

var wake: (() => void) | null = null;
let lastWork = Date.now();
const control = new EngineControlLoop(db, async () => {
  const b = await brain.health();
  const parts = [`cérebro: ${b.available ? b.detail || "pronto" : `indisponível (${b.detail})`}`];
  for (const e of executors) { const x = await e.health(); parts.push(`${e.slug}: ${x.available ? "ok" : x.detail}`); }
  return parts.join(" · ");
});
let restart = false;
// the Mac app sends this when you open it: leave rest mode at once
process.on("SIGUSR2", () => { lastWork = Date.now(); wake?.(); });
const busyMs = envNum("NOMAD_POLL_MS", 2500);
// The free database sleeps after 5 quiet minutes. After 10 minutes without work the engine looks only every
// 12 minutes, so the database really does sleep; polling more often would use up the monthly allowance.
const restMs = envNum("NOMAD_IDLE_POLL_MS", 12 * 60_000);
const pause = (ms: number) => new Promise<void>((r) => { const t = setTimeout(r, ms); wake = () => { clearTimeout(t); r(); }; });
// while active, the conversation lane looks every 0.7 s; the full round (schedules, health, executors) keeps its pace
const chatMs = envNum("NOMAD_CHAT_POLL_MS", 700);
const restAfterMs = envNum("NOMAD_REST_AFTER_MS", 10 * 60_000);
let lastLoop = Date.now(), lost = 0; // lost: rounds in a row without the network
while (!stop) {
  // a gap much longer than any pause means the Mac slept: report fresh state and go on (connections are re-made by the pool)
  const gap = Date.now() - lastLoop;
  if (gap > restMs + 120_000) { console.log(`[motor] voltou do repouso do Mac depois de ${Math.round(gap / 60_000)} min`); control.note({ resumedAt: new Date().toISOString() }); lastWork = Date.now(); }
  lastLoop = Date.now();
  const failed = await worker.tick({ wait: false }).then(() => null, (e: unknown) => e);
  if (failed && transient(failed)) {
    const ms = backoff(lost++);
    if (lost <= 3 || lost % 10 === 0) console.error(`[motor] sem conexão (${safeError(failed)}); tento de novo em ${Math.round(ms / 1000)} s`);
    control.error(failed);
    await pause(ms);
    lastLoop = Date.now();
    continue;
  }
  if (failed) { console.error("[worker]", safeError(failed)); control.error(failed); }
  if (lost && !failed) { console.log(`[motor] conexão de volta depois de ${lost} tentativa(s)`); lost = 0; }
  if ((await control.tick().catch(() => null)) === "restart") { restart = true; break; }
  if (await worker.active().catch(() => true)) lastWork = Date.now();
  let delay = busyMs;
  if (Date.now() - lastWork > restAfterMs) {
    delay = Math.max(busyMs, Math.min(restMs, await worker.untilNextSchedule().catch(() => restMs)));
    await worker.rest(delay).catch((e) => console.error("[worker]", safeError(e)));
    // resting: the database sleeps, but a message from the app rings the cached wake bell and the engine looks in seconds
    if (!stop && (await restWithWake(delay, { stop: () => stop, pause, control }))) lastWork = Date.now();
    lastLoop = Date.now();
    continue;
  }
  for (let left = delay; left > 0 && !stop; left -= chatMs) {
    await pause(Math.min(chatMs, left));
    worker.chatTick();
  }
}
await worker.drain().catch(() => {});
await control.flush();
await close().catch(() => {});
releaseLock();
// asked from the app: leave, and launchd (KeepAlive) starts a fresh engine
if (restart) process.exit(0);
