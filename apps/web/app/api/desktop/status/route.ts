import { desktopStatus } from "@nomad/orchestrator";
import { db, guard } from "../../../../lib/server";
export const dynamic = "force-dynamic";
export async function GET(req: Request) { const d = await guard(req); if (d) return d; return Response.json({ mac: await desktopStatus(db()) }); }
