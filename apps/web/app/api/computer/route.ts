import { z } from "zod";
import { activeComputers, computerThumbnail, giveBackComputer, stillWatching, stopComputer, takeOverComputer, unwatchComputer, watchComputer } from "@nomad/orchestrator";
import { NomadError } from "@nomad/shared";
import { db, guard } from "../../../lib/server";
export const dynamic = "force-dynamic";

/**
 * The owner's side of the NOMAD Cloud Computer (authenticated, owner only): list, thumbnail, live view, take control,
 * give back, stop. The live view address goes only to this response; the frames go from the provider to his browser.
 */
const fail = (e: unknown) => e instanceof NomadError
  ? Response.json({ error: e.message }, { status: e.code === "not_found" ? 404 : e.code === "conflict" ? 409 : 400 })
  : (console.error("[computer]", e), Response.json({ error: "Não consegui falar com o computador na nuvem." }, { status: 502 }));

export async function GET(req: Request) {
  const d = await guard(req); if (d) return d;
  const u = new URL(req.url);
  const id = u.searchParams.get("thumb");
  if (id) {
    if (!z.uuid().safeParse(id).success) return Response.json({ error: "Pedido inválido." }, { status: 400 });
    try {
      const png = await computerThumbnail(db(), id);
      return new Response(Buffer.from(png), { headers: { "content-type": "image/png", "cache-control": "private, max-age=8" } });
    } catch (e) { return fail(e); }
  }
  return Response.json({ computers: await activeComputers(db()) });
}

const body = z.object({ id: z.uuid(), op: z.enum(["watch", "still", "unwatch", "takeover", "giveback", "stop"]) });
export async function POST(req: Request) {
  const d = await guard(req); if (d) return d;
  const p = body.safeParse(await req.json().catch(() => null));
  if (!p.success) return Response.json({ error: "Pedido inválido." }, { status: 400 });
  const { id, op } = p.data;
  try {
    switch (op) {
      case "watch": return Response.json(await watchComputer(db(), id));
      case "still": await stillWatching(db(), id); return Response.json({ ok: true });
      case "unwatch": await unwatchComputer(db(), id); return Response.json({ ok: true });
      case "takeover": return Response.json(await takeOverComputer(db(), id, "owner:painel"));
      case "giveback": return Response.json(await giveBackComputer(db(), id, "owner:painel"));
      case "stop": return Response.json(await stopComputer(db(), id, "owner:painel", "encerrado pelo dono"));
    }
  } catch (e) { return fail(e); }
}
