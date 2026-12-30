#!/usr/bin/env node
// Fake macOS tools for tests (open, osascript, shortcuts, sw_vers, sips): records the call; sips copies input to --out.
// osascript keeps the volume in a file next to the log, so a change can be read back like on the real Mac.
import { appendFileSync, copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
const args = process.argv.slice(2);
appendFileSync(process.env.FAKE_LOG, JSON.stringify({ bin: process.env.FAKE_AS ?? basename(process.argv[1]), args }) + "\n");
if (args.includes("--out")) copyFileSync(args[args.indexOf("--out") - 1], args[args.indexOf("--out") + 1]);
if (args[0] === "-productVersion") console.log("15.4");
const VOL = `${process.env.FAKE_LOG}.volume`;
const vol = () => (existsSync(VOL) ? JSON.parse(readFileSync(VOL, "utf8")) : { level: 40, muted: false });
const scripts = args.filter((_, i) => args[i - 1] === "-e");
if ((process.env.FAKE_AS ?? "") === "open" && args[1] === "NaoInstalado") { console.error("Unable to find application named 'NaoInstalado'"); process.exit(1); }
for (const s of scripts) {
  const v = vol();
  let m;
  if (s === "get volume settings") console.log(`output volume:${v.level}, input volume:50, alert volume:100, output muted:${v.muted}`);
  else if ((m = s.match(/^set volume output volume (\d+)$/))) writeFileSync(VOL, JSON.stringify({ ...v, level: Number(m[1]) }));
  else if ((m = s.match(/^set volume output muted (true|false)$/))) writeFileSync(VOL, JSON.stringify({ ...v, muted: m[1] === "true" }));
  else if ((m = s.match(/^application "(.+)" is running$/))) console.log(m[1] === "NaoAbre" ? "false" : "true");
}
if (args[0] === "run" && args[1] === "NOMAD Inexistente") { console.error("Shortcut not found"); process.exit(1); }
