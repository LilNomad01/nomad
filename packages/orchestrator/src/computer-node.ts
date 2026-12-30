/**
 * Talking to nomad-node.mjs, the NOMAD's agent inside a cloud computer (Oracle VM or Vercel Sandbox). Every call is
 * signed with that computer's own secret; a batch of actions is ONE round trip.
 */
import { createHmac } from "node:crypto";
import { NomadError, type ComputerAction } from "@nomad/shared";

export type NodeAccess = { host: string; secret: string };
export type ActPage = { url: string; title: string; elements: { role: string; name: string; x: number; y: number }[] };
export type ActResult = { done: { ok: boolean; ms: number; output?: string; error?: string }[]; page: ActPage | null; image: { mime: string; data: string } | null; ms: number };

export const signNode = (secret: string, method: string, path: string, body: string, ts = Date.now()) =>
  `${ts}.${createHmac("sha256", Buffer.from(secret, "hex")).update(`${ts}.${method}.${path}.${body}`).digest("hex")}`;
export function viewTicket(secret: string, scope: "watch" | "control", minutes = 15) {
  const exp = Date.now() + minutes * 60_000;
  return `${exp}.${scope}.${createHmac("sha256", Buffer.from(secret, "hex")).update(`${exp}.${scope}`).digest("hex")}`;
}

export async function nodeCall(node: NodeAccess, method: "GET" | "POST", path: string, body?: unknown, o: { raw?: boolean; timeoutMs?: number } = {}): Promise<any> {
  const text = body === undefined ? "" : JSON.stringify(body);
  const r = await fetch(`${node.host}${path}`, { method, headers: { "content-type": "application/json", "x-nomad-node": signNode(node.secret, method, path, text) },
    body: method === "POST" ? text : undefined, signal: AbortSignal.timeout(o.timeoutMs ?? 30_000) });
  if (o.raw && r.ok) return new Uint8Array(await r.arrayBuffer());
  const out = await r.json().catch(() => ({}));
  if (!r.ok) throw new NomadError(r.status === 409 ? "conflict" : "unavailable", out.error ?? `A VM respondeu ${r.status}.`, out.reason);
  return out;
}


/** The part of a machine that is the same wherever the agent runs. */
export function nodeMachine(node: NodeAccess, id: string) {
  const call = (path: string, body?: unknown, o?: { raw?: boolean; timeoutMs?: number }) => nodeCall(node, "POST", path, body ?? {}, o);
  return {
    id,
    act: (actions: ComputerAction[], o: { image?: boolean } = {}) => call("/api/act", { actions, image: !!o.image },
      { timeoutMs: 45_000 + actions.reduce((n, a) => n + (a.do === "run" ? a.timeout_s * 1000 : a.do === "wait" ? a.ms : 0), 0) }) as Promise<ActResult>,
    screenshot: () => call("/api/screenshot", {}, { raw: true }) as Promise<Uint8Array>,
    setOwner: async (holding: boolean) => { await call("/api/control", { owner: holding }); },
    streamStop: async () => {}, // frames flow only while a viewer is connected
    status: () => call("/api/status", {}, { timeoutMs: 8000 }),
  };
}
