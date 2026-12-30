import { closeSync, copyFileSync, existsSync, mkdirSync, openSync, readFileSync, statSync, truncateSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { eq, sql } from "drizzle-orm";
import { runtime, type Db, type EngineCommands, type EngineControl } from "@nomad/database";
import { redact } from "@nomad/shared";
import { wakeKey } from "@nomad/shared/wake";

const LABEL = "com.nomad.worker";
const DIR = join(homedir(), ".nomad");
const LOCK = join(DIR, "worker.lock");
// the engine's start is when it got the lock, not when the process opened: a waiting copy must not obey an older restart
let startedAt = new Date().toISOString();

const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; } };

/**
 * One engine per Mac. A second copy (a Terminal run while launchd's is up) waits instead of competing for the
 * same queue, and takes over by itself if the first one stops.
 */
export async function acquireLock(stop: () => boolean) {
  mkdirSync(DIR, { recursive: true });
  let told = false;
  while (!stop()) {
    try {
      const fd = openSync(LOCK, "wx");
      writeFileSync(fd, String(process.pid)); closeSync(fd);
      startedAt = new Date().toISOString();
      const release = () => { try { if (readFileSync(LOCK, "utf8").trim() === String(process.pid)) unlinkSync(LOCK); } catch { /* already gone */ } };
      process.on("exit", release);
      return release;
    } catch {
      const other = Number(readFileSync(LOCK, "utf8").trim() || 0);
      if (!other || !alive(other) || other === process.pid) { try { unlinkSync(LOCK); } catch { /* raced */ } continue; } // stale lock from a crash
      if (!told) { console.log(`[motor] outro motor já está rodando (pid ${other}); este espera e assume se ele parar.`); told = true; }
      await new Promise((r) => setTimeout(r, 30_000));
    }
  }
  return () => {};
}

/** Keeps the log file small: past 5 MB the current file becomes .1 and starts empty (launchd keeps appending). */
export function rotateLog(file = process.env.NOMAD_LOG_FILE || join(homedir(), "Library", "Logs", "nomad-worker.log"), max = 5 * 1024 * 1024) {
  try {
    if (!existsSync(file)) return 0;
    const size = statSync(file).size;
    if (size <= max) return size;
    copyFileSync(file, `${file}.1`);
    truncateSync(file, 0);
    console.log(`[motor] log girado (${Math.round(size / 1024 / 1024)} MB guardados em ${file}.1)`);
    return 0;
  } catch { return 0; }
}

const launchctl = (args: string[]) => new Promise<{ ok: boolean; out: string }>((resolve) => {
  if (process.platform !== "darwin") return resolve({ ok: false, out: "não é macOS" });
  execFile("/bin/launchctl", args, { timeout: 10_000 }, (err, stdout, stderr) => resolve({ ok: !err, out: `${stdout}${stderr}`.trim() }));
});

/** Whether launchd starts the engine at login: `launchctl print-disabled` lists it as disabled when switched off. */
async function autoStartEnabled() {
  const r = await launchctl(["print-disabled", `gui/${process.getuid?.() ?? 501}`]);
  if (!r.ok) return null;
  return !new RegExp(`"${LABEL.replace(/\./g, "\\.")}"\\s*=>\\s*(true|disabled)`).test(r.out);
}

const CODES = /^(ECONNRESET|ETIMEDOUT|ECONNREFUSED|EPIPE|ENOTFOUND|EAI_AGAIN|ENETUNREACH|ENETDOWN|EHOSTUNREACH|57P01|57P02|57P03|08\w{3}|53300)$/;
const chain = (e: unknown) => { const out: any[] = []; const walk = (x: any, d: number) => { if (!x || d > 5) return; out.push(x); walk(x.cause, d + 1); for (const y of Array.isArray(x.errors) ? x.errors : []) walk(y, d + 1); }; walk(e, 0); return out; };
/** A lost network or a database that is waking up: worth trying again. Anything else is a real defect. */
export function transient(e: unknown) {
  return chain(e).some((x) => CODES.test(String(x.code ?? "")) || /connection terminated|connection timeout|timeout exceeded when trying to connect|query read timeout|socket hang up|before secure TLS|terminating connection/i.test(String(x.message ?? "")));
}
/** One line for the log: the cause and its code. Never the SQL, its values or the address with the password. */
export function safeError(e: unknown) {
  const c = chain(e), root = c.find((x) => x.code) ?? c[c.length - 1] ?? {};
  const msg = String(root.message ?? e).split("\n")[0]!;
  return redact(`${root.code ? `${root.code}: ` : ""}${/^Failed query/i.test(msg) ? "consulta ao banco falhou" : msg}`.replace(/\b\w+:\/\/\S+/g, "[endereço]")).slice(0, 200);
}
/** Next wait: 1 s, 2 s, 4 s… up to 1 min, with a little chance so retries do not line up. */
export const backoff = (n: number, max = 60_000) => Math.round(Math.min(max, 1000 * 2 ** Math.min(n, 10)) * (0.8 + Math.random() * 0.2));
/** Tries until the network is back. A real defect still ends it at once; `stop` ends the wait. */
export async function untilOnline<T>(what: string, run: () => Promise<T>, o: { stop: () => boolean; pause?: (ms: number) => Promise<void>; log?: (s: string) => void }): Promise<T | undefined> {
  const pause = o.pause ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms))), log = o.log ?? console.log;
  for (let n = 0; !o.stop(); n++) {
    try { const v = await run(); if (n) log(`[motor] ${what}: voltou depois de ${n} tentativa(s)`); return v; }
    catch (e) {
      if (!transient(e)) throw e;
      const ms = backoff(n);
      if (n < 3 || n % 10 === 0) log(`[motor] ${what}: sem conexão (${safeError(e)}); tento de novo em ${Math.round(ms / 1000)} s`);
      await pause(ms);
    }
  }
  return undefined;
}

type Probe = () => Promise<string>;

/**
 * The engine's side of the controls in Settings: it reports what it really is (process, version, wake signal,
 * start with the Mac) and carries out the owner's commands (restart, test, start with the Mac on or off).
 */
export class EngineControlLoop {
  private control: EngineControl = { pid: process.pid, node: process.version, version: process.env.NOMAD_BUILD || "" };
  private at = 0;
  constructor(private db: Db, private probe: Probe) {}

  note(patch: Partial<EngineControl>) { this.control = { ...this.control, ...patch }; this.at = 0; }
  error(e: unknown) { this.note({ lastError: safeError(e), lastErrorAt: new Date().toISOString() }); }

  /** Called every loop; works at most every 30 s. Returns "restart" when the owner asked for one. */
  async tick(): Promise<"restart" | null> {
    if (Date.now() - this.at < 30_000) return null;
    this.at = Date.now();
    const [row] = await this.db.select({ commands: runtime.commands, control: runtime.control }).from(runtime).where(eq(runtime.id, "local"));
    const cmd: EngineCommands = row?.commands ?? {};
    if (cmd.restartAt && cmd.restartAt > startedAt) {
      console.log("[motor] reinício pedido pelo app");
      await this.flush();
      return "restart";
    }
    if (cmd.testAt && cmd.testAt > (this.control.testedAt ?? "")) {
      const detail = await this.probe().catch((e) => `falhou: ${(e as Error).message}`);
      this.control.testedAt = new Date().toISOString(); this.control.testDetail = redact(detail).slice(0, 600);
    }
    if (typeof cmd.autoStart === "boolean" && cmd.autoStart !== this.control.autoStart) {
      const r = await launchctl([cmd.autoStart ? "enable" : "disable", `gui/${process.getuid?.() ?? 501}/${LABEL}`]);
      this.control.autoStart = r.ok ? cmd.autoStart : await autoStartEnabled();
      this.control.autoStartDetail = r.ok ? (cmd.autoStart ? "O motor liga sozinho quando você entra no Mac." : "O motor não liga mais sozinho; abra o app NOMAD para ligar.") : `O macOS recusou: ${r.out.slice(0, 200)}`;
    } else if (this.control.autoStart === undefined) this.control.autoStart = await autoStartEnabled();
    this.control.logBytes = rotateLog();
    await this.flush();
    return null;
  }

  async flush() {
    this.control.startedAt = startedAt;
    await this.db.execute(sql`update runtime set control = ${JSON.stringify(this.control)}::jsonb where id = 'local'`).catch(() => null);
  }
}

/**
 * Waits up to `ms` while resting, asking the web app's cached wake stamp every few seconds. Returns early when
 * new work was posted (stamp changed) or `stop()` says so. Without NOMAD_WEB_URL it simply sleeps.
 */
export async function restWithWake(ms: number, o: { stop: () => boolean; pause: (ms: number) => Promise<void>; control: EngineControlLoop }) {
  const base = (process.env.NOMAD_WEB_URL || "").replace(/\/$/, "");
  const key = wakeKey();
  const every = Number(process.env.NOMAD_WAKE_POLL_MS) || 8000;
  if (!base || !key) { await o.pause(ms); return false; }
  let first: string | null = null;
  const end = Date.now() + ms;
  let failures = 0;
  while (!o.stop() && Date.now() < end) {
    try {
      const r = await fetch(`${base}/api/engine/wake`, { headers: { "x-nomad-wake": key }, signal: AbortSignal.timeout(6000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const { stamp } = (await r.json()) as { stamp: string };
      if (failures || !first) o.control.note({ wakeSignal: true, wakeError: null, wakeCheckedAt: new Date().toISOString() });
      failures = 0;
      if (first === null) first = stamp;
      else if (stamp !== first) return true;
    } catch (e) {
      if (++failures === 3) o.control.note({ wakeSignal: false, wakeError: (e as Error).message.slice(0, 120), wakeCheckedAt: new Date().toISOString() });
    }
    await o.pause(Math.min(every * (failures > 2 ? 4 : 1), Math.max(0, end - Date.now())));
  }
  return false;
}
