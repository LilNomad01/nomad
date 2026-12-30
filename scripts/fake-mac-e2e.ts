// Run: DATABASE_URL=… NOMAD_BIN_*=/tmp/fake-* npx tsx scripts/fake-mac-e2e.ts (used by scripts/e2e-mac-control.ts)
// A fake Mac for the local server: pairs, then every 300 ms takes commands, runs the REAL executor with fake macOS tools, posts signed answers.
import { randomBytes } from "node:crypto";
import { pathToFileURL } from "node:url";
import { connect } from "@nomad/database";
import { pairDesktop, takeDesktop, finishDesktop, reportDesktopInfo } from "@nomad/orchestrator";
const db = connect(process.env.DATABASE_URL!).db;
const ex = await import(pathToFileURL("/home/claude/nomad/apps/desktop/executor.mjs").href);
const secret = randomBytes(32).toString("base64");
const d = await pairDesktop(db as any, { secret, name: "Mac de teste", info: {} });
const info = (await ex.handle({ mode: "info" })).info;
await reportDesktopInfo(db as any, d.id, { ...info, native: { accessibility: true, screen_recording: false, automation_note: "Spotify/Música: o macOS vai perguntar no primeiro uso" } });
console.log("paired", d.id);
const end = Date.now() + Number(process.env.RUN_MS ?? 120000);
while (Date.now() < end) {
  const got = await takeDesktop(db as any, d.id).catch(() => ({ commands: [] as any[] }));
  for (const c of got.commands) {
    const out = await ex.handle({ mode: "run", secret, payload: c.payload, sig: c.sig, paused: false, projectRoots: [] });
    await finishDesktop(db as any, d.id, out.body, out.sig).catch((e) => console.log("finish", e.message));
    console.log("ran", JSON.parse(c.payload).action, JSON.parse(out.body).text);
  }
  await new Promise((r) => setTimeout(r, 300));
}
process.exit(0);
