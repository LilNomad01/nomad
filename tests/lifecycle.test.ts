import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const home = mkdtempSync(join(tmpdir(), "nomad-home-"));
process.env.HOME = home;
let stamp = "1";
const hits: string[] = [];
const server = createServer((req, res) => { hits.push(String(req.headers["x-nomad-wake"])); res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ stamp })); });
let L: typeof import("../apps/worker/src/lifecycle");
beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  process.env.NOMAD_WEB_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.NOMAD_WAKE_POLL_MS = "40";
  L = await import("../apps/worker/src/lifecycle");
});
afterAll(() => { server.close(); delete process.env.NOMAD_WEB_URL; });
const fakeControl = { note: () => {} } as any;
const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

describe("motor do Mac", () => {
  it("um só motor: a trava guarda o pid e libera ao sair; trava de processo morto é retomada", async () => {
    const release = await L.acquireLock(() => false);
    expect(readFileSync(join(home, ".nomad", "worker.lock"), "utf8")).toBe(String(process.pid));
    release();
    writeFileSync(join(home, ".nomad", "worker.lock"), "999999"); // a crashed engine's lock
    const again = await L.acquireLock(() => false);
    expect(readFileSync(join(home, ".nomad", "worker.lock"), "utf8")).toBe(String(process.pid));
    again();
  });
  it("gira o log depois do limite e guarda a cópia", () => {
    const f = join(home, "w.log");
    writeFileSync(f, "x".repeat(2000));
    expect(L.rotateLog(f, 1000)).toBe(0);
    expect(statSync(f).size).toBe(0);
    expect(statSync(`${f}.1`).size).toBe(2000);
  });
  it("em repouso, acorda em segundos quando o carimbo muda, sem tocar no banco", async () => {
    process.env.DATABASE_URL ||= "postgres://x/y_test";
    setTimeout(() => { stamp = "2"; }, 150);
    const t0 = Date.now();
    const woke = await L.restWithWake(10_000, { stop: () => false, pause, control: fakeControl });
    expect(woke).toBe(true);
    expect(Date.now() - t0).toBeLessThan(2000);
    expect(hits[0]).toMatch(/^[0-9a-f]{64}$/);
  });
  it("sem novidade, espera o tempo inteiro e volta sem acordar", async () => {
    expect(await L.restWithWake(200, { stop: () => false, pause, control: fakeControl })).toBe(false);
  });
});
