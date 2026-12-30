import { z } from "zod";
import { eq } from "drizzle-orm";
import { spatialPresentations } from "@nomad/database";
import { NomadError } from "@nomad/shared";
import { ackScene, answerMeasure, claimPresentation, currentPresentation, directPresentation, endPresentation, presentSpatial, reportPresentation, setSceneTree, DIRECT_ACTIONS } from "@nomad/orchestrator";
import { db, guard } from "../../../../lib/server";
export const dynamic = "force-dynamic";

/** The presentation on the 3D table, whole (scene and script), for the owner's devices. */
export async function GET(req: Request) {
  const d = await guard(req); if (d) return d;
  const p = await currentPresentation(db());
  return Response.json({ presentation: p && { id: p.id, revision: p.revision, scene: p.scene, script: p.script, step: p.step, status: p.status, control: p.control, leader: p.leader,
    view: p.view, viewRev: p.viewRev, hasTree: !!(p.tree && (p.tree as unknown[]).length), asks: (p.asks as { id: string; q: unknown; answer: unknown }[]).filter((x) => !x.answer).map((x) => ({ id: x.id, q: x.q })) } }, { headers: { "cache-control": "no-store" } });
}

const device = z.string().regex(/^[0-9a-f-]{36}$/);
const body = z.discriminatedUnion("op", [
  // the owner starting one himself (the Lab's demonstration); the brain uses spatial_present on the MCP
  z.object({ op: z.literal("create"), scene: z.unknown(), script: z.unknown() }),
  z.object({ op: z.literal("claim"), id: z.uuid(), device, in_call: z.boolean() }),
  z.object({ op: z.literal("progress"), id: z.uuid(), device, step: z.number().int().min(0).max(40), status: z.enum(["loading", "playing", "paused", "failed"]),
    camera: z.record(z.string(), z.union([z.number(), z.string()])).optional(), problem: z.string().max(600).nullish() }),
  z.object({ op: z.literal("control"), action: z.enum(DIRECT_ACTIONS), step: z.number().int().min(1).max(40).optional() }),
  z.object({ op: z.literal("end"), id: z.uuid() }),
  // interactive scene: what the device really shows, the tree of the file it opened, a measurement it made
  z.object({ op: z.literal("applied"), id: z.uuid(), device, rev: z.number().int().min(0), report: z.record(z.string(), z.unknown()) }),
  z.object({ op: z.literal("tree"), id: z.uuid(), device, tree: z.array(z.object({ id: z.string().max(160), name: z.string().max(160), parent: z.string().max(160).nullable(), children: z.array(z.string().max(160)).max(500),
    kind: z.enum(["assembly", "part", "subpart"]), material: z.string().max(80).optional(), size_mm: z.tuple([z.number(), z.number(), z.number()]).optional() })).max(2000) }),
  z.object({ op: z.literal("answer"), id: z.uuid(), ask: z.uuid(), answer: z.record(z.string(), z.unknown()) }),
]);
export async function POST(req: Request) {
  const d = await guard(req); if (d) return d;
  const p = body.safeParse(await req.json().catch(() => null));
  if (!p.success) return Response.json({ error: "Pedido inválido." }, { status: 400 });
  const a = p.data, base = db();
  try {
    switch (a.op) {
      case "create": return Response.json(await presentSpatial(base, { scene: a.scene, script: a.script }, "owner"));
      case "claim": return Response.json(await claimPresentation(base, a.id, a.device, a.in_call));
      case "progress": return Response.json(await reportPresentation(base, a.id, a.device, a));
      case "control": return Response.json(await directPresentation(base, a, "owner"));
      case "applied": return Response.json(await ackScene(base, a.id, a.device, a.rev, a.report));
      case "tree": return Response.json(await setSceneTree(base, a.id, a.device, a.tree));
      case "answer": return Response.json(await answerMeasure(base, a.id, a.ask, a.answer));
      case "end": {
        const [row] = await base.select({ id: spatialPresentations.id }).from(spatialPresentations).where(eq(spatialPresentations.id, a.id));
        return Response.json({ ended: row ? await endPresentation(base, a.id, "owner") : false });
      }
    }
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: e instanceof NomadError && e.code === "invalid" ? 400 : 500 });
  }
}
