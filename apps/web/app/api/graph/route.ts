import { buildGraph } from "../../../lib/graph";
import { guard } from "../../../lib/server";
export const dynamic = "force-dynamic";
export async function GET(req: Request) {
  const denied = await guard(req);
  if (denied) return denied;
  const since = new URL(req.url).searchParams.get("since");
  const at = since ? new Date(since) : undefined;
  return Response.json(await buildGraph(at && !isNaN(+at) && Date.now() - +at < 3600e3 ? at : undefined));
}
