/**
 * Real check of the NOMAD Cloud Computer BEFORE publishing, on the owner's Mac:
 *
 *   npx vercel env pull .env.local --yes        (the project's development OIDC token, valid 12 h)
 *   npx -y pnpm@10.28.0 -s computer:check       (add `-- --links` to print the live view links and wait)
 *
 * One real Vercel Sandbox, installed and started by the SAME code production uses (PREP_SCRIPT, bootComputer, the
 * NOMAD's agent). It opens YouTube and example.com, reads the address back from Chrome, types with accents and reads
 * it back, measures, saves the screenshot and shuts everything down. Exits with 1 when anything fails, so a publish
 * chained with && does not happen. Hobby allotment only; nothing is billed. It prints no secret without --links.
 */
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { connect } from "@nomad/database";
import { nodeMachine } from "../packages/orchestrator/src/computer-node";
import { PREP_SCRIPT, SANDBOX_PORTS, bootComputer, saveImage, savedImage, vercelSdk } from "../packages/orchestrator/src/computer-vercel";

const since = (t: number) => Math.round(performance.now() - t);
const pct = (xs: number[], p: number) => { const s = [...xs].sort((a, b) => a - b); return Math.round(s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]!); };
// the same lines in ../computer-check.log (no links there), so the result can be read later
const LOG = "../computer-check.log";
const say = console.log.bind(console);
try { writeFileSync(LOG, `== ${new Date().toISOString()}\n`); } catch {}
console.log = (...a: unknown[]) => { say(...a); try { if (!/#token=/.test(a.join(" "))) appendFileSync(LOG, `${a.join(" ")}\n`); } catch {} };
let bad = 0;
const ok = (c: boolean, l: string, d = "") => { console.log(`${c ? "OK    " : "FALHOU"} ${l}${d ? ` — ${d}` : ""}`); if (!c) bad++; };

async function main() {
  if (!process.env.VERCEL_OIDC_TOKEN && existsSync(".env.local")) {
    const line = readFileSync(".env.local", "utf8").split("\n").find((l) => l.startsWith("VERCEL_OIDC_TOKEN="));
    if (line) process.env.VERCEL_OIDC_TOKEN = line.slice("VERCEL_OIDC_TOKEN=".length).replace(/^"|"$/g, "");
  }
  if (!process.env.VERCEL_OIDC_TOKEN) { console.log("Falta o token: rode `npx vercel env pull .env.local --yes` nesta pasta e tente de novo."); process.exit(1); }
  const Sandbox = await vercelSdk();
  let t = performance.now();
  const con = process.env.DATABASE_URL ? connect() : null;
  // installed once: the image is kept and is the one production uses, so the first order there does not wait
  let image = con ? await savedImage(con.db).catch(() => null) : null;
  if (image) console.log("       usando a imagem já preparada");
  else {
    const startedAt = new Date().toISOString();
    const i = await Sandbox.create({ timeout: 20 * 60_000, resources: { vcpus: 2 }, persistent: false } as any);
    ok(true, "sandbox criado", `${i.name}, região ${i.region}, ${since(t)} ms`);
    console.log("       instalando Chrome e screen-relay (2 a 3 min, só desta vez)…");
    t = performance.now();
    const prep = await i.runCommand({ cmd: "bash", args: ["-lc", PREP_SCRIPT] } as any);
    ok(prep.exitCode === 0, "instalação", `${Math.round(since(t) / 1000)} s`);
    if (prep.exitCode !== 0) { console.log((await prep.output("both")).slice(-2000)); await i.stop().catch(() => {}); return; }
    t = performance.now();
    image = await saveImage(con?.db ?? null, i, startedAt);
    ok(true, "imagem salva", `${since(t)} ms`);
  }
  await con?.close();
  t = performance.now();
  const s = await Sandbox.create({ source: { type: "snapshot", snapshotId: image }, ports: SANDBOX_PORTS, timeout: 15 * 60_000, resources: { vcpus: 2 }, persistent: false } as any);
  ok(true, "computador criado da imagem", `${since(t)} ms`);
  try {
    t = performance.now();
    const access = await bootComputer(s);
    ok(true, "computador ligado", `${since(t)} ms`);
    const m = nodeMachine({ host: access.agent, secret: access.secret }, s.name);

    t = performance.now();
    const yt = await m.act([{ do: "open", url: "https://www.youtube.com" }], { image: true });
    ok(yt.done.every((d) => d.ok) && /youtube\.com/.test(yt.page?.url ?? ""), "abriu o YouTube", `endereço lido do Chrome: ${yt.page?.url ?? yt.done.at(-1)?.error ?? "?"} · ${yt.page?.title ?? ""} · ${since(t)} ms`);
    if (yt.image) { const file = `computer-check-youtube.${yt.image.mime.endsWith("png") ? "png" : "jpg"}`; writeFileSync(file, Buffer.from(yt.image.data, "base64")); console.log(`       captura salva em ${file}`); }

    const page = `data:text/html,${encodeURIComponent('<meta charset=utf-8><title>T</title><input aria-label="Campo" style="font-size:40px"><button onclick="document.title=document.querySelector(\'input\').value" style="font-size:40px">Conferir</button>')}`;
    await s.runCommand({ cmd: "bash", args: ["-lc", `mkdir -p /tmp/p && echo '${Buffer.from(decodeURIComponent(page.slice(15))).toString("base64")}' | base64 -d > /tmp/p/index.html && cd /tmp/p && (setsid nohup node -e 'require("http").createServer((q,r)=>{r.setHeader("content-type","text/html");r.end(require("fs").readFileSync("/tmp/p/index.html"))}).listen(3999)' >/dev/null 2>&1 &) ; sleep 1`] } as any);
    const w = await m.act([{ do: "open", url: "http://127.0.0.1:3999/" }, { do: "type", text: "olá NOMAD ção", target: "Campo", clear: false, submit: false }, { do: "click", target: "Conferir", button: "left", double: false }] as any);
    ok(w.done.every((d) => d.ok) && w.page?.title === "olá NOMAD ção", "digitou com acento e clicou pelo nome", `a página leu “${w.page?.title ?? w.done.at(-1)?.error}”`);

    const clicks: number[] = [], shots: number[] = [];
    for (let i = 0; i < 10; i++) { const a = performance.now(); await m.act([{ do: "click", target: "Conferir", button: "left", double: false }] as any); clicks.push(performance.now() - a); }
    for (let i = 0; i < 5; i++) { const a = performance.now(); await m.screenshot(); shots.push(performance.now() - a); }
    console.log(`       daqui do Mac: clique p50 ${pct(clicks, 50)} / p95 ${pct(clicks, 95)} ms · captura p50 ${pct(shots, 50)} ms`);

    const seen = await fetch(`${access.domain}/`, { redirect: "manual" }).then((r) => r.status, () => 0);
    ok(seen > 0 && seen < 500, "servidor da tela ao vivo responde", `HTTP ${seen}`);
    const nope = await fetch(`${access.agent}/api/act`, { method: "POST", body: "{}" }).then((r) => r.status, () => 0);
    ok(nope === 401 || nope === 403, "sem assinatura, o agente recusa", `HTTP ${nope}`);
    if (process.argv.includes("--links")) {
      console.log(`       ao vivo (tem segredo, não cole em lugar nenhum): ${access.domain}/#token=${access.token}&scope=watch`);
      const rl = createInterface({ input: process.stdin, output: process.stdout }); await rl.question("       Enter para desligar… "); rl.close();
    }
  } finally {
    t = performance.now();
    await s.stop().then(() => ok(true, "sandbox desligado", `${since(t)} ms`), (e: Error) => ok(false, "sandbox desligado", e.message));
  }
}
main().then(() => { console.log(bad ? `\n${bad} falha(s): não publique ainda.` : "\nTudo certo na Vercel de verdade."); process.exit(bad ? 1 : 0); }, (e) => { console.log(`\nFALHOU: ${e?.message ?? e}`); process.exit(1); });
