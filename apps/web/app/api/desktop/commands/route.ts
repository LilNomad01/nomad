import { NomadError } from "@nomad/shared";
import { takeDesktop } from "@nomad/orchestrator";
import { db, guard } from "../../../../lib/server";
export const dynamic = "force-dynamic";

/** The NOMAD page in the Mac app collects signed commands (each handed over once). Also the Mac's heartbeat. */
export async function GET(req: Request) {
  const d = await guard(req); if (d) return d;
  const url = new URL(req.url), device = url.searchParams.get("device") ?? "";
  if (!/^[0-9a-f-]{36}$/.test(device)) return Response.json({ error: "Mac inválido." }, { status: 400 });
  try { return Response.json(await takeDesktop(db(), device, url.searchParams.get("peek") === "1"), { headers: { "cache-control": "no-store" } }); }
  catch (e) { return Response.json({ error: (e as Error).message, unpaired: e instanceof NomadError && e.code === "forbidden" }, { status: e instanceof NomadError && e.code === "forbidden" ? 403 : 500 }); }
}
