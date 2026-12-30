import { after } from "next/server";
import { cloudUpkeep, prunePerf } from "@nomad/orchestrator";
import { loadGithubToken, obsidianConfigured, syncObsidian } from "@nomad/memory";
import { redact } from "@nomad/shared";
import { db, guard } from "../../../lib/server";
import { snapshot } from "../../../lib/state";
export const dynamic = "force-dynamic";
export async function GET(req: Request) {
  const denied = await guard(req);
  if (denied) return denied;
  after(async () => {
    // the upkeep that used to need the Mac (leases, automations, routing, webhook retries) runs here, at most once a minute
    await cloudUpkeep(db()).catch(() => null);
    const r = globalThis as { nomadPruneAt?: number };
    if (Date.now() - (r.nomadPruneAt ?? 0) > 3600_000) { r.nomadPruneAt = Date.now(); await prunePerf(db()).catch(() => null); }
    // the vault is pulled at most every 10 minutes while the console is open
    const g = globalThis as { nomadVaultAt?: number };
    await loadGithubToken(db()).catch(() => null);
    if (obsidianConfigured() && Date.now() - (g.nomadVaultAt ?? 0) > 600_000) { g.nomadVaultAt = Date.now(); await syncObsidian(db(), { batch: 60 }).catch(() => null); }
  });
  try {
    return Response.json(await snapshot(new URL(req.url).searchParams.get("q")?.slice(0, 200) ?? ""));
  } catch (e) {
    // say what broke, so a failure is diagnosable from the screen instead of a blank "could not read"
    console.error("[state]", e);
    return Response.json({ error: `Não consegui montar o estado: ${redact((e as Error).message).slice(0, 200)}` }, { status: 500 });
  }
}
