import { z } from "zod";
import { pairDesktop } from "@nomad/orchestrator";
import { db, guard } from "../../../../lib/server";
export const dynamic = "force-dynamic";

/** From the owner's session inside the native NOMAD app: the app created the secret (and keeps it in the Keychain). */
const body = z.object({ secret: z.string().min(40).max(200), name: z.string().max(80), info: z.record(z.string(), z.unknown()).optional() });
export async function POST(req: Request) {
  const d = await guard(req); if (d) return d;
  const p = body.safeParse(await req.json().catch(() => null));
  if (!p.success) return Response.json({ error: "Pareamento inválido." }, { status: 400 });
  const dev = await pairDesktop(db(), p.data);
  return Response.json({ device_id: dev.id, name: dev.name });
}
