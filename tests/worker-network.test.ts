/** The engine and a bad network: it waits and comes back; a real defect is not hidden; the log carries no secret. */
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { createServer, connect as tcp, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { backoff, safeError, transient, untilOnline } from "../apps/worker/src/lifecycle";
import { freshDb } from "./helpers";

const err = (code: string, message = code) => Object.assign(new Error(message), { code });
describe("motor e rede", () => {
  it("reconhece queda de rede mesmo embrulhada, e não confunde com defeito", () => {
    expect(transient(err("ECONNRESET"))).toBe(true);
    expect(transient(new Error("Failed query: select 1", { cause: err("ETIMEDOUT") }))).toBe(true);
    expect(transient(new AggregateError([err("ECONNREFUSED")], ""))).toBe(true);
    expect(transient(new Error("Connection terminated unexpectedly"))).toBe(true);
    expect(transient(err("42P01", "relation does not exist"))).toBe(false);
    expect(transient(new TypeError("x is undefined"))).toBe(false);
  });
  it("o log diz a causa, sem SQL, valores nem endereço do banco", () => {
    const e = new Error("Failed query: insert into x values ($1)\nparams: segredo-do-dono", { cause: err("ECONNRESET", "read ECONNRESET postgresql://u:senha@host/db") });
    const s = safeError(e);
    expect(s).toContain("ECONNRESET");
    expect(s).not.toMatch(/segredo|senha|insert/);
  });
  it("espera cada vez mais, até 1 min, e volta; defeito de verdade aparece na hora", async () => {
    expect(backoff(0)).toBeLessThanOrEqual(1000); expect(backoff(20)).toBeLessThanOrEqual(60_000); expect(backoff(20)).toBeGreaterThan(40_000);
    let n = 0; const waits: number[] = [];
    expect(await untilOnline("x", async () => { if (n++ < 4) throw err("ECONNRESET"); return "ok"; }, { stop: () => false, pause: async (ms) => { waits.push(ms); }, log: () => {} })).toBe("ok");
    expect(waits).toHaveLength(4); expect(waits[3]!).toBeGreaterThan(waits[0]!);
    await expect(untilOnline("x", async () => { throw err("42P01"); }, { stop: () => false, log: () => {} })).rejects.toThrow("42P01");
  });

  it("o processo de verdade: liga sem rede, trabalha quando ela volta, e sobrevive a uma queda no meio", async () => {
    const c = await freshDb();
    const real = new URL((c.pool.options as { connectionString?: string }).connectionString ?? process.env.DATABASE_URL!);
    // a door in front of the database that the test opens and closes
    let open = false; const socks = new Set<Socket>();
    const door = createServer((a) => { if (!open) return a.resetAndDestroy(); const b = tcp(Number(real.port || 5432), real.hostname); socks.add(a); a.pipe(b); b.pipe(a); for (const s of [a, b]) { s.on("error", () => {}); s.on("close", () => { a.destroy(); b.destroy(); socks.delete(a); }); } });
    await new Promise<void>((r) => door.listen(0, "127.0.0.1", r));
    const via = new URL(real); via.hostname = "127.0.0.1"; via.port = String((door.address() as { port: number }).port);
    const home = mkdtempSync(join(tmpdir(), "nomad-motor-"));
    let out = "", exited: number | null = null;
    const p = spawn(process.execPath, ["--import", "tsx", "apps/worker/src/main.ts"], { env: { ...process.env, HOME: home, DATABASE_URL: via.toString(), NOMAD_WEB_URL: "", NOMAD_POLL_MS: "300", NOMAD_LOG_FILE: join(home, "x.log") } });
    p.stdout.on("data", (d) => { out += d; }); p.stderr.on("data", (d) => { out += d; }); p.on("exit", (x) => { exited = x ?? -1; });
    const until = async (re: RegExp, ms = 25_000) => { const t = Date.now(); while (!re.test(out)) { if (exited !== null || Date.now() - t > ms) throw new Error(`não vi ${re}; saiu=${exited}\n${out}`); await new Promise((r) => setTimeout(r, 100)); } };
    try {
      await until(/partida: sem conexão/);
      open = true; await until(/\[worker\] cérebro/);
      await new Promise((r) => setTimeout(r, 1500));
      open = false; for (const s of socks) s.resetAndDestroy();
      await until(/\[motor\] sem conexão/);
      open = true; await until(/conexão de volta/);
      expect(exited).toBeNull();
      if (real.password) expect(out).not.toContain(`:${real.password}@`);
    } finally { p.kill("SIGTERM"); await new Promise((r) => (exited !== null ? r(0) : p.on("exit", r))); door.close(); await c.pool.end(); }
  }, 90_000);
});
