/**
 * Oracle Cloud Always Free as the NOMAD's persistent cloud computer (ARM64, on 24/7, files kept on its own disk).
 *
 * - The NOMAD never calls Oracle's API and holds no Oracle credential: the owner creates the Always Free VM in
 *   Oracle's console and runs infra/oracle/setup.sh on it with a one-time code. So the NOMAD cannot create a paid
 *   resource. Zero Cost Guard: the VM checks its own shape and size before installing, and the NOMAD checks them
 *   again when the VM enrolls (VM.Standard.A1.Flex within 2 OCPU / 12 GB, ARM64).
 * - Every call to the VM is signed with the node's secret (made on the VM, sent once over HTTPS at enrollment,
 *   kept sealed here). The live view gets a ticket of at most 15 min; "watch" reaches a view-only VNC on the VM.
 * - The computer is shared and persistent: a NOMAD "session" is a lease on it. Ending a session releases it;
 *   the machine, its files and its browser profile stay.
 * - Oracle reclaims Always Free VMs idle for 7 days (CPU p95, network and memory under 20%). The NOMAD shows the
 *   VM's own 7-day figures and warns; it never creates artificial load to avoid that.
 */
import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { settings, type Db } from "@nomad/database";
import { NomadError } from "@nomad/shared";
import { nodeCall, nodeMachine, viewTicket } from "./computer-node";
import { audit, openValue, sealValue, type Sealed } from "@nomad/security";

const NODE_KEY = "oracle_node";
const ENROLL_KEY = "oracle_enroll";
export const ORACLE_FREE = { shape: "VM.Standard.A1.Flex", ocpus: 2, memoryGB: 12, blockGB: 200, egressTB: 10 } as const;

type Node = { host: string; secret: string; shape: string; ocpus: number; memoryGB: number; region: string; arch: string; enrolledAt: string };

export async function oracleNode(db: Db): Promise<Node | null> {
  const [r] = await db.select().from(settings).where(eq(settings.key, NODE_KEY));
  const v = openValue(r?.value as Sealed | undefined);
  return v ? JSON.parse(v) as Node : null;
}

/** A one-time code for the VM's setup, valid 1 h; the command the owner pastes on the VM. */
export async function oracleEnrollCommand(db: Db, publicUrl: string, by = "owner") {
  const code = randomBytes(18).toString("base64url");
  const v = sealValue(JSON.stringify({ code, exp: Date.now() + 3600_000 }));
  await db.insert(settings).values({ key: ENROLL_KEY, value: v }).onConflictDoUpdate({ target: settings.key, set: { value: v, updatedAt: new Date() } });
  await audit(db, by, "computer.oracle.enroll_code", "ok", "oracle");
  const base = publicUrl.replace(/\/$/, "");
  return { command: `curl -fsSL ${base}/oracle/setup.sh | sudo NOMAD_URL=${base} NOMAD_ENROLL=${code} bash`, expiresInMinutes: 60 };
}

/** The VM enrolls itself. Checked: the one-time code, the Always Free shape and size, and that the secret really opens it. */
export async function oracleEnroll(db: Db, b: { code: string; host: string; secret: string; shape: string; ocpus: number; memoryGB: number; region: string; arch: string }) {
  const [r] = await db.select().from(settings).where(eq(settings.key, ENROLL_KEY));
  const pending = (() => { const v = openValue(r?.value as Sealed | undefined); return v ? JSON.parse(v) as { code: string; exp: number } : null; })();
  if (!pending || pending.code !== b.code || Date.now() > pending.exp) throw new NomadError("forbidden", "Código de instalação inválido ou vencido: gere outro no NOMAD.");
  const why = zeroCostGuard(b);
  if (why) { await audit(db, "oracle-vm", "computer.oracle.enroll", "denied", b.host, why); throw new NomadError("forbidden", `Zero Cost Guard: ${why}`); }
  if (!/^(https:\/\/)?[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(b.host) || !/^[0-9a-f]{64}$/.test(b.secret)) throw new NomadError("invalid", "Endereço ou segredo da VM inválido.");
  const node: Node = { host: b.host.startsWith("https://") ? b.host : `https://${b.host}`, secret: b.secret, shape: b.shape, ocpus: b.ocpus, memoryGB: b.memoryGB, region: b.region, arch: b.arch, enrolledAt: new Date().toISOString() };
  // proof: a signed status call with this secret must work before anything is kept
  const st = await nodeCall(node, "POST", "/api/status", {}).catch((e) => { throw new NomadError("unavailable", `A VM não respondeu com esse segredo: ${(e as Error).message}`); });
  if (st?.arch !== "arm64") throw new NomadError("forbidden", "Zero Cost Guard: a VM não respondeu como ARM64.");
  const v = sealValue(JSON.stringify(node));
  await db.insert(settings).values({ key: NODE_KEY, value: v }).onConflictDoUpdate({ target: settings.key, set: { value: v, updatedAt: new Date() } });
  await db.delete(settings).where(eq(settings.key, ENROLL_KEY)); // used once
  await audit(db, "oracle-vm", "computer.oracle.enroll", "ok", node.host, `${b.shape} ${b.ocpus} OCPU ${b.memoryGB} GB ${b.region}`);
  return { ok: true, host: node.host };
}

export async function forgetOracle(db: Db, by = "owner") {
  await db.delete(settings).where(eq(settings.key, NODE_KEY));
  await audit(db, by, "computer.oracle.forget", "ok", "oracle");
}

export function zeroCostGuard(b: { shape: string; ocpus: number; memoryGB: number; arch: string }): string | null {
  if (b.arch !== "aarch64" && b.arch !== "arm64") return `arquitetura ${b.arch} (o Always Free usado é a Ampere A1, ARM64)`;
  if (b.shape !== ORACLE_FREE.shape) return `shape ${b.shape} não é o ${ORACLE_FREE.shape} do Always Free`;
  if (b.ocpus > ORACLE_FREE.ocpus || b.memoryGB > ORACLE_FREE.memoryGB) return `${b.ocpus} OCPU / ${b.memoryGB} GB passa do Always Free (${ORACLE_FREE.ocpus} OCPU / ${ORACLE_FREE.memoryGB} GB contínuos por mês)`;
  return null;
}

/** Real figures from the VM, with the round trip measured from this server. */
export async function oracleStatus(db: Db) {
  const node = await oracleNode(db);
  if (!node) return null;
  const t = performance.now();
  try {
    const st = await nodeCall(node, "POST", "/api/status", {}, { timeoutMs: 8000 });
    const rtt = Math.round(performance.now() - t);
    const w = st.week as null | { hours: number; cpuP95: number; memP95: number; netP95Mbps: number };
    // Oracle's rule needs all three under 20 % for 7 days; with less than 7 days of samples it is only a forecast
    const idleRisk = w ? w.cpuP95 < 20 && w.memP95 < 20 : null;
    return { online: true, host: node.host, region: node.region, shape: node.shape, ocpus: node.ocpus, memoryGB: node.memoryGB, enrolledAt: node.enrolledAt, rttMs: rtt,
      cpu: st.cpu, memory: st.memory, disk: st.disk, uptime: st.uptime, load: st.load, owner: st.owner, week: w, idleRisk, guard: zeroCostGuard({ ...node, arch: "aarch64" }) };
  } catch (e) {
    return { online: false, host: node.host, region: node.region, shape: node.shape, error: (e as Error).message.slice(0, 200) };
  }
}

export function oracleProvider(db: Db) {
  const get = async () => { const n = await oracleNode(db); if (!n) throw new NomadError("unavailable", "Computador da Oracle não ligado ao NOMAD.", "oracle_not_enrolled"); return n; };
  const machine = (node: Node) => ({
    ...nodeMachine(node, node.host),
    streamStart: async () => ({ key: "ticket", host: node.host }), // the real ticket is made for each view (viewerUrl)
    kill: async () => { await nodeCall(node, "POST", "/api/control", { owner: false }); }, // a session ends; the persistent machine stays
  });
  return {
    name: "oracle",
    embeddable: true,
    maxMinutes: 240,
    create: async () => machine(await get()),
    connect: async () => machine(await get()),
    kill: async () => { const n = await get(); await nodeCall(n, "POST", "/api/control", { owner: false }).catch(() => {}); },
    /** noVNC on the VM behind a ticket of at most 15 min; "watch" reaches a view-only VNC there. */
    viewerUrl: async (_s: { key: string; host: string }, interactive: boolean) => {
      const n = await get();
      const u = new URL(`${n.host}/view/vnc.html`);
      for (const [k, v] of Object.entries({ autoconnect: "true", resize: "scale", reconnect: "true", reconnect_delay: "1000" })) u.searchParams.set(k, v);
      u.searchParams.set("path", `websockify?t=${viewTicket(n.secret, interactive ? "control" : "watch")}`);
      if (!interactive) u.searchParams.set("view_only", "true");
      return u.toString();
    },
  };
}
