import { syncObsidian } from "@nomad/memory";
import { db, guard } from "../../../lib/server";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
/** "Sincronizar agora": pulls changed notes and pushes new memories. */
export async function POST(req: Request) {
  const denied = await guard(req);
  if (denied) return denied;
  const out = await syncObsidian(db(), { batch: 150 });
  return Response.json(out, { status: out.ok ? 200 : out.reason === "not_configured" ? 503 : 502 });
}
