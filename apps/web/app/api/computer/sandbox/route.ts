import { after } from "next/server";
import { z } from "zod";
import { followPreparation, sandboxOp, verifyRelay } from "@nomad/orchestrator";
import { NomadError } from "@nomad/shared";
import { db } from "../../../../lib/server";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Vercel Sandbox operations asked by the NOMAD's MCP (another Vercel project). Only requests signed with the key
 * both projects derive from the database credential they share are accepted, for 60 s; no owner session needed,
 * and nothing here runs arbitrary commands for anyone else: the MCP already checked who asked and what is allowed.
 */
const op = z.discriminatedUnion("op", [
  z.object({ op: z.literal("create"), sessionId: z.string().max(80), minutes: z.number().int().min(1).max(44) }),
  z.object({ op: z.literal("prep_start") }),
  z.object({ op: z.literal("prep_check") }),
  z.object({ op: z.literal("stop"), name: z.string().max(200) }),
  z.object({ op: z.literal("usage"), name: z.string().max(200) }),
]);
export async function POST(req: Request) {
  const body = await req.text();
  if (!verifyRelay(body, req.headers.get("x-nomad-relay"))) return Response.json({ error: "Assinatura inválida." }, { status: 401 });
  const p = op.safeParse(JSON.parse(body));
  if (!p.success) return Response.json({ error: "Pedido inválido." }, { status: 400 });
  try {
    const out = await sandboxOp(db(), p.data);
    // first use: this server follows the preparation to the end and then does the order that was waiting
    if (p.data.op === "prep_start") after(() => followPreparation(db()).catch((e) => console.error("[sandbox] preparo", (e as Error).message)));
    return Response.json(out);
  }
  catch (e) {
    if (e instanceof NomadError) return Response.json({ error: e.message, reason: e.reason }, { status: e.code === "unavailable" ? 503 : 409 });
    console.error("[sandbox]", e);
    return Response.json({ error: `Vercel Sandbox: ${(e as Error).message.slice(0, 300)}` }, { status: 502 });
  }
}
