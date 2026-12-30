/**
 * Vercel Sandbox + screen-relay as a NOMAD Cloud Computer provider (Hobby: free monthly allotment, nothing billed).
 *
 * - The sandbox (Firecracker microVM) is created from a snapshot prepared once (screen-relay, its engine, Chrome),
 *   so a computer is ready in seconds instead of the minutes `screen-relay install` takes.
 * - Sandbox operations (create, run a command, stop, usage) go through the Vercel SDK, authenticated by the Vercel
 *   project's own OIDC token: no new credential. They run in the web project; the MCP (another Vercel project)
 *   asks the web for them through a signed internal route (see relaySandbox).
 * - Input and screenshots go straight to the screen-relay engine in the sandbox over HTTPS, with the session token.
 * - The live view is screen-relay's own viewer, served by the NOMAD itself (public/computer-viewer) and connected
 *   straight to the sandbox: the engine is started with the NOMAD's address as an allowed origin.
 * - Actions go in one round trip to the NOMAD's agent inside the sandbox (nomad-node.mjs, HMAC-signed calls).
 * - Usage (Active CPU, data transfer) is read back from Vercel and summed: new computers stop at 80 % of the Hobby
 *   allotment instead of being paused by Vercel at 100 %.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { and, eq, gt, sql } from "drizzle-orm";
import { computerSessions, settings, type Db } from "@nomad/database";
import { NomadError } from "@nomad/shared";
import { audit } from "@nomad/security";
import { NODE_AGENT } from "./node-agent.gen";
import { nodeMachine } from "./computer-node";

export const VERCEL_HOBBY = { activeCpuMs: 5 * 3600_000, egressBytes: 20 * 1024 ** 3, maxMinutes: 44, guard: 0.8 } as const;
const PORT = 8080, AGENT_PORT = 8081;
export const RES = { width: 1280, height: 800 };
const PREP_KEY = "vercel_computer_image";
// a lower bitrate and 30 fps: the live view counts against the 20 GB/month of Sandbox data transfer
export const ENGINE_ENV: Record<string, string> = {
  SCREEN_RELAY_RESOLUTION: `${RES.width}x${RES.height}`, SCREEN_RELAY_FPS: "30",
  SCREEN_RELAY_BITRATE_MIN: "400k", SCREEN_RELAY_BITRATE_START: "1500k", SCREEN_RELAY_BITRATE_MAX: "3M",
  SCREEN_RELAY_AUDIO_OUTPUT: "off", SCREEN_RELAY_AUDIO_MIC: "off",
};
export const PREP_SCRIPT = [
  "set -e",
  "if command -v apt-get >/dev/null; then sudo apt-get update -y; sudo apt-get install -y imagemagick curl ca-certificates;",
  "  curl -fsSL -o /tmp/chrome.deb https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb && sudo apt-get install -y /tmp/chrome.deb;",
  "else sudo dnf install -y ImageMagick || true; sudo dnf install -y https://dl.google.com/linux/direct/google-chrome-stable_current_x86_64.rpm; fi",
  "sudo npm install -g screen-relay@0.2.0",
  "screen-relay install --yes",
  "screen-relay --version",
].join("\n");

/** Addresses whose pages may open the live view: only the NOMAD's own. */
export function viewerOrigins() {
  const v = [process.env.NOMAD_WEB_URL, process.env.VERCEL_PROJECT_PRODUCTION_URL && `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`, "http://localhost:3000"];
  return [...new Set(v.filter(Boolean).map((u) => { try { return new URL(u!).origin; } catch { return ""; } }).filter(Boolean))];
}
function bootScript(domain: string, secret: string) {
  const conf = { secret, port: AGENT_PORT, bind: "0.0.0.0", width: RES.width, height: RES.height, chrome: "google-chrome", warm: true };
  return `set -e
W="$HOME/nomad"; mkdir -p "$W/workspace"
screen-relay up -d --bind 0.0.0.0 --allow-origin ${viewerOrigins().join(",")} ${domain.startsWith("https://") ? `--public ${domain}` : ""} --json >/tmp/nomad-up.json
screen-relay status --show-token --json >/tmp/nomad-status.json
chmod 600 /tmp/nomad-status.json /tmp/nomad-up.json
# where screen-relay really is: the image installs it with sudo, whose npm folder is not this user's
SR="$(readlink -f "$(command -v screen-relay)")"; while [ "$SR" != / ] && ! grep -q '"name": *"screen-relay"' "$SR/package.json" 2>/dev/null; do SR="$(dirname "$SR")"; done
[ "$SR" != / ] || { echo "screen-relay não encontrado na imagem" >&2; exit 3; }
NOMAD_W="$W" NOMAD_SR="$SR" node -e '
const fs=require("fs"),path=require("path"),s=JSON.parse(fs.readFileSync("/tmp/nomad-status.json","utf8")).session,p=JSON.parse(fs.readFileSync(path.join(process.env.NOMAD_SR,"package.json"),"utf8"));
const e=p.exports&&p.exports["."],m=(e&&(e.import&&e.import.default||e.import||e.default))||p.main;
const W=process.env.NOMAD_W,c=${JSON.stringify(conf)};
Object.assign(c,{display:s.display,xauthority:s.xauthority||s.xauth||undefined,home:process.env.HOME,workspace:W+"/workspace",history:W+"/samples.jsonl",chromeArgs:process.getuid()===0?["--no-sandbox"]:[],relay:{module:path.join(process.env.NOMAD_SR,m),url:"http://127.0.0.1:${PORT}",token:s.token}});
fs.writeFileSync(W+"/config.json",JSON.stringify(c),{mode:384});
fs.writeFileSync(W+"/token",s.token,{mode:384});'
NOMAD_NODE_CONF="$W/config.json" setsid nohup screen-relay run -- node /tmp/nomad-node.mjs >"$W/agent.log" 2>&1 </dev/null &
UP=; for i in $(seq 1 100); do curl -s -o /dev/null http://127.0.0.1:${AGENT_PORT}/api/status && UP=1 && break; sleep 0.1; done
[ -n "$UP" ] || { echo "o agente não subiu: $(tail -c 600 "$W/agent.log")" >&2; exit 4; }
echo "NOMAD_READY $(cat "$W/token")"
`;
}

/** Turns a sandbox that has the image into a NOMAD computer (used by production and by scripts/computer-check.ts). */
export async function bootComputer(s: any) {
  const domain = s.domain(PORT).replace(/\/$/, ""), agent = s.domain(AGENT_PORT).replace(/\/$/, ""), secret = randomBytes(32).toString("hex");
  await s.writeFiles([{ path: "/tmp/nomad-node.mjs", content: Buffer.from(NODE_AGENT) }, { path: "/tmp/nomad-boot.sh", content: Buffer.from(bootScript(domain, secret)) }]);
  // one command does everything: engine up, the NOMAD's agent up, Chrome warm
  const r = await s.runCommand({ cmd: "bash", args: ["-l", "/tmp/nomad-boot.sh"], env: { ...ENGINE_ENV } });
  const token = (await r.stdout()).split("\n").find((l: string) => l.startsWith("NOMAD_READY "))?.slice(12).trim();
  if (r.exitCode !== 0 || !token || !/^[0-9a-f]{64}$/.test(token)) throw new NomadError("unavailable", `o computador não terminou de ligar: ${(await r.stderr()).slice(-700)}`, "vercel_engine");
  return { domain, token, agent, secret } as { domain: string; token: string; agent: string; secret: string };
}
/** The image kept for production (null when there is none ready). */
export const savedImage = async (db: Db) => { const p = await prepState(db); return p?.status === "ready" ? p.snapshotId ?? null : null; };
/** An installed sandbox becomes the image production starts from (the sandbox stops with it). */
export async function saveImage(db: Db | null, s: any, startedAt: string) {
  const snap = await s.snapshot({ expiration: 0 });
  if (db) try { await setPrep(db, { status: "ready", snapshotId: snap.snapshotId, readyAt: new Date().toISOString(), startedAt }); await audit(db, "owner", "computer.prepare", "ok", "vercel", "imagem salva pela verificação"); } catch { console.log("       (não gravei a imagem no banco; o NOMAD prepara a dele no primeiro uso)"); }
  return snap.snapshotId as string;
}
export const SANDBOX_PORTS = [PORT, AGENT_PORT];

// ---------------- the Vercel SDK side (runs in the web project) ----------------
type Op =
  | { op: "create"; sessionId: string; minutes: number }
  | { op: "stop"; name: string }
  | { op: "usage"; name: string }
  | { op: "prep_start" }
  | { op: "prep_check" };

let testSdk: any = null;
/** Tests run the same operations on this machine instead of a real sandbox. */
export function setSandboxSdkForTests(x: any) { testSdk = x; }
export async function vercelSdk(): Promise<any> { return testSdk ?? (await import("@vercel/sandbox")).Sandbox; }
const sdk = vercelSdk;

async function prepState(db: Db) {
  const [r] = await db.select().from(settings).where(eq(settings.key, PREP_KEY));
  return (r?.value ?? null) as null | { status: "preparing" | "saving" | "ready" | "failed"; savingAt?: string; sandbox?: string; snapshotId?: string; startedAt?: string; readyAt?: string; error?: string; log?: string; cpuMs?: number; egressBytes?: number };
}
async function setPrep(db: Db, v: Record<string, unknown>) {
  await db.insert(settings).values({ key: PREP_KEY, value: v }).onConflictDoUpdate({ target: settings.key, set: { value: v, updatedAt: new Date() } });
}

/** The operations themselves, with the SDK. Only the web project (OIDC of its own Vercel project) calls this directly. */
export async function sandboxOp(db: Db, o: Op): Promise<any> {
  const Sandbox = await sdk();
  switch (o.op) {
    case "create": {
      const prep = await prepState(db);
      if (prep?.status !== "ready" || !prep.snapshotId) throw new NomadError("unavailable", "A imagem do computador na Vercel ainda não foi preparada.", "vercel_not_prepared");
      const s = await Sandbox.create({ source: { type: "snapshot", snapshotId: prep.snapshotId }, ports: SANDBOX_PORTS, timeout: Math.min(o.minutes, VERCEL_HOBBY.maxMinutes) * 60_000 + 60_000,
        resources: { vcpus: 2 }, persistent: false });
      try {
        return { name: s.name, ...(await bootComputer(s)) };
      } catch (e) { await s.stop().catch(() => {}); throw e; }
    }
    case "stop": {
      const s = await Sandbox.get({ name: o.name }).catch(() => null);
      if (!s) return { ok: true };
      await s.runCommand({ cmd: "bash", args: ["-lc", "screen-relay down || true"], timeoutMs: 15_000 } as any).catch(() => {});
      await s.stop();
      return { ok: true };
    }
    case "usage": {
      const s = await Sandbox.get({ name: o.name }).catch(() => null);
      return s ? { cpuMs: s.activeCpuUsageMs ?? s.totalActiveCpuDurationMs ?? 0, egressBytes: s.totalEgressBytes ?? 0, status: s.status } : { cpuMs: 0, egressBytes: 0, status: "gone" };
    }
    case "prep_start": {
      const cur = await prepState(db);
      if ((cur?.status === "preparing" || cur?.status === "saving") && cur.startedAt && Date.now() - Date.parse(cur.startedAt) < 40 * 60_000) return cur;
      const s = await Sandbox.create({ timeout: 40 * 60_000, resources: { vcpus: 2 }, persistent: false } as any);
      await s.runCommand({ cmd: "bash", args: ["-lc", `( ${PREP_SCRIPT.replace(/\n/g, "\n")} ) > /tmp/nomad-prep.log 2>&1; echo $? > /tmp/nomad-prep.done`], detached: true } as any);
      const v = { status: "preparing", sandbox: s.name, startedAt: new Date().toISOString() };
      await setPrep(db, v);
      await audit(db, "owner", "computer.prepare", "ok", "vercel", s.name);
      return v;
    }
    case "prep_check": {
      const cur = await prepState(db);
      if (cur?.status === "saving" && Date.now() - Date.parse(cur.savingAt ?? "") > 5 * 60_000) { const v = { ...cur, status: "failed", error: "a imagem não terminou de ser salva" }; await setPrep(db, v); return v; }
      if (cur?.status !== "preparing" || !cur.sandbox) return cur;
      const s = await Sandbox.get({ name: cur.sandbox }).catch(() => null);
      if (!s) { const v = { ...cur, status: "failed", error: "o sandbox de preparo sumiu (tempo esgotado?)" }; await setPrep(db, v); return v; }
      const done = await s.readFileToBuffer({ path: "/tmp/nomad-prep.done" }).catch(() => null);
      if (!done) return cur; // still installing
      const code = done.toString().trim();
      const log = (await s.readFileToBuffer({ path: "/tmp/nomad-prep.log" }).catch(() => null))?.toString().slice(-1500) ?? "";
      const used = { cpuMs: s.activeCpuUsageMs ?? 0, egressBytes: s.totalEgressBytes ?? 0 };
      if (code !== "0") { await s.stop().catch(() => {}); const v = { ...cur, ...used, status: "failed", error: `instalação saiu com ${code}`, log }; await setPrep(db, v); return v; }
      // two servers may be watching: only one saves the image
      const [mine] = await db.update(settings).set({ value: { ...cur, status: "saving", savingAt: new Date().toISOString() } }).where(and(eq(settings.key, PREP_KEY), sql`${settings.value}->>'status' = 'preparing'`)).returning();
      if (!mine) return prepState(db);
      const snap = await s.snapshot({ expiration: 0 }); // kept until replaced; the sandbox stops with it
      const v = { status: "ready", snapshotId: snap.snapshotId, readyAt: new Date().toISOString(), startedAt: cur.startedAt, log: log.slice(-400), ...used };
      await setPrep(db, v);
      return v;
    }
  }
}

// ---------------- the signed hop from the MCP project to the web project ----------------
// both projects reach the same database, maybe by different addresses (pooled, direct, other options): only the password counts
const dbPassword = () => { try { return new URL(process.env.DATABASE_URL ?? "").password; } catch { return process.env.DATABASE_URL ?? ""; } };
const relayKey = () => createHmac("sha256", `nomad-sandbox-relay:${dbPassword()}`).update("v1").digest();
export function signRelay(body: string, ts = Date.now()) { return `${ts}.${createHmac("sha256", relayKey()).update(`${ts}.${body}`).digest("hex")}`; }
export function verifyRelay(body: string, sig: string | null) {
  if (!sig) return false;
  const [ts, mac] = sig.split(".");
  if (!ts || !mac || Math.abs(Date.now() - Number(ts)) > 60_000) return false;
  const want = Buffer.from(createHmac("sha256", relayKey()).update(`${ts}.${body}`).digest("hex"));
  const got = Buffer.from(mac);
  return want.length === got.length && timingSafeEqual(want, got);
}

/** Where to run a sandbox operation: here (web) or through the web (MCP sets globalThis.__nomadSandboxRelay). */
export async function runSandboxOp(db: Db, o: Op): Promise<any> {
  const relay = (globalThis as { __nomadSandboxRelay?: string }).__nomadSandboxRelay;
  if (!relay) return sandboxOp(db, o);
  const body = JSON.stringify(o);
  const r = await fetch(`${relay.replace(/\/$/, "")}/api/computer/sandbox`, { method: "POST", headers: { "content-type": "application/json", "x-nomad-relay": signRelay(body) }, body, signal: AbortSignal.timeout(110_000) });
  const out = await r.json().catch(() => ({}));
  if (!r.ok) throw new NomadError(r.status === 503 ? "unavailable" : "conflict", out.error ?? `Falha no Vercel Sandbox (${r.status}).`, out.reason);
  return out;
}

// ---------------- the provider ----------------
export async function relayClient(domain: string, token: string) {
  const { createClient } = await import("screen-relay");
  return createClient({ url: domain, token, timeout: 15_000 });
}

export function vercelProvider(db: Db) {
  const machine = (name: string, access: Record<string, string>) => ({
    ...nodeMachine({ host: access.agent!, secret: access.secret! }, name),
    access,
    streamStart: async () => ({ key: access.token!, host: access.domain! }), // the engine is always ready; frames only flow to an open viewer
    kill: async () => { await runSandboxOp(db, { op: "stop", name }); },
  });
  return {
    name: "vercel",
    embeddable: true,
    maxMinutes: VERCEL_HOBBY.maxMinutes,
    create: async (o: { timeoutMs: number; metadata: Record<string, string> }) => {
      const { name, ...access } = await runSandboxOp(db, { op: "create", sessionId: o.metadata.nomad_session ?? "", minutes: Math.ceil(o.timeoutMs / 60_000) - 1 });
      return machine(name, access);
    },
    connect: async (name: string, access?: Record<string, string> | null) => {
      if (!access?.domain || !access.token || !access.agent || !access.secret) throw new NomadError("conflict", "Sem o acesso deste computador (sessão antiga ou incompleta).");
      return machine(name, access);
    },
    kill: async (name: string) => { await runSandboxOp(db, { op: "stop", name }); },
    // the NOMAD's own page; the address of the computer and its token stay in the fragment (never sent to a server)
    viewerUrl: (s: { key: string; host: string }, interactive: boolean) => `/computer-viewer/index.html#host=${encodeURIComponent(s.host)}&token=${s.key}&scope=${interactive ? "control" : "watch"}&transport=ws`,
    usage: async (name: string) => runSandboxOp(db, { op: "usage", name }) as Promise<{ cpuMs: number; egressBytes: number }>,
  };
}
/**
 * Usage of the last 30 days (Hobby counts from the first use): sessions plus the one-time image preparation.
 * Vercel reported 0 for a real session on 21/12/2026, so a session without a figure counts its whole time on: the
 * guard may stop early, never late.
 */
export async function vercelUsage(db: Db) {
  const [r] = (await db.execute(sql`select coalesce(sum(case when cpu_ms > 0 then cpu_ms else extract(epoch from (coalesce(ended_at, now()) - created_at)) * 1000 end) filter (where status <> 'failed'),0)::bigint as cpu, coalesce(sum(egress_bytes),0)::bigint as egress, count(*)::int as n
    from computer_sessions where provider = 'vercel' and created_at > now() - interval '30 days'`)).rows as { cpu: string; egress: string; n: number }[];
  const prep = await prepState(db);
  const prepRecent = prep?.startedAt && Date.now() - Date.parse(prep.startedAt) < 30 * 86_400_000;
  const cpuMs = Number(r?.cpu ?? 0) + (prepRecent ? prep?.cpuMs ?? 0 : 0);
  const egressBytes = Number(r?.egress ?? 0) + (prepRecent ? prep?.egressBytes ?? 0 : 0);
  return { cpuMs, egressBytes, sessions: r?.n ?? 0, cpuShare: cpuMs / VERCEL_HOBBY.activeCpuMs, egressShare: egressBytes / VERCEL_HOBBY.egressBytes,
    blocked: cpuMs >= VERCEL_HOBBY.activeCpuMs * VERCEL_HOBBY.guard || egressBytes >= VERCEL_HOBBY.egressBytes * VERCEL_HOBBY.guard, image: prep };
}

/** Refresh the usage of running Vercel computers (Vercel reports it per sandbox). */
export async function refreshVercelUsage(db: Db) {
  const live = await db.select().from(computerSessions).where(and(eq(computerSessions.provider, "vercel"), sql`${computerSessions.externalId} is not null`,
    sql`(${computerSessions.status} in ('running','owner','starting') or (${computerSessions.endedAt} is not null and ${computerSessions.usageAt} is null))`, gt(computerSessions.createdAt, new Date(Date.now() - 2 * 86_400_000)))).limit(10);
  let n = 0;
  for (const s of live) {
    const u = await runSandboxOp(db, { op: "usage", name: s.externalId! }).catch(() => null);
    if (!u) continue;
    await db.update(computerSessions).set({ cpuMs: Math.round(u.cpuMs), egressBytes: Math.round(u.egressBytes), usageAt: s.endedAt ? new Date() : null }).where(eq(computerSessions.id, s.id));
    n++;
  }
  return n;
}
export { prepState as vercelImage };
