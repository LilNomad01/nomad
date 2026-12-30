/**
 * The publisher: how anything the agents build reaches GitHub and Vercel. Runs on the owner's Mac with the logins he
 * already has there (gh and vercel). There is no model here and no free command: it receives a folder and what to do
 * with it, and runs a short fixed list. Every run waits for the owner's approval first (git:push / publish permissions).
 *
 * - Only folders inside the authorized workspace. Never the NOMAD itself or forbidden projects (resolveWorkspace).
 * - New repositories are private. An existing repository gets a new branch, never a push to its main line.
 * - Vercel gets a preview; production only when asked for by name.
 * - Files with keys or passwords stop it before anything leaves the Mac.
 */
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { ExecutionError, exec, type Executor, type RunInput, type RunOutput } from "./index";

export type PublishOrder = { folder: string; github: boolean; vercel: boolean; production: boolean; message: string };
const FOLDER = /^[\p{L}\p{N}][\p{L}\p{N} _.-]{0,79}$/u;
const SKIP = new Set(["node_modules", ".git", ".vercel", ".next", ".turbo", "dist", "build", ".DS_Store"]);
const SECRET_FILE = /(^|\/)(\.env(\..+)?|.+\.(pem|p12|pfx|key)|id_(rsa|ed25519|ecdsa)|\.npmrc|\.netrc|credentials\.json|service-account.*\.json)$/i;
const SECRET_TEXT = /-----BEGIN [A-Z ]*PRIVATE KEY-----|\bgh[pousr]_[A-Za-z0-9]{30,}|\bgithub_pat_[A-Za-z0-9_]{40,}|\bsk-(ant-|proj-)?[A-Za-z0-9_-]{24,}|\bAKIA[0-9A-Z]{16}\b|\bAIza[0-9A-Za-z_-]{35}\b|\bpostgres(ql)?:\/\/[^\s:@/]+:[^\s:@/]{6,}@|\bsk_live_[0-9A-Za-z]{20,}|\bAPP_USR-[0-9a-f-]{30,}/;
const MARK = ".nomad-entrega";

/** The order is the JSON object in the task's context. Anything unclear stops here, in words the owner understands. */
export function parseOrder(context: string): PublishOrder {
  const m = context.match(/\{[^{}]*"folder"[^{}]*\}/);
  let o: Record<string, unknown> | null = null;
  try { o = m ? JSON.parse(m[0]) : null; } catch {}
  if (!o) throw new ExecutionError('Pedido de publicação sem os dados: o contexto precisa ter {"folder": "nome-da-pasta", "github": true, "vercel": true, "production": false}.', false);
  const folder = String(o.folder ?? "").trim().replace(/^\.?\//, "").replace(/\/$/, "");
  if (!FOLDER.test(folder) || folder.includes("..")) throw new ExecutionError(`Nome de pasta inválido: ${folder.slice(0, 80)}`, false);
  const order = { folder, github: o.github === true, vercel: o.vercel === true, production: o.production === true, message: String(o.message ?? "Entrega pelo NOMAD").replace(/[\r\n]+/g, " ").slice(0, 120) };
  if (!order.github && !order.vercel) throw new ExecutionError("Diga para onde publicar: github, vercel ou os dois.", false);
  return order;
}
export const slugOf = (folder: string) => folder.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "projeto";

function files(dir: string, at = dir, out: string[] = []): string[] {
  for (const n of readdirSync(at)) {
    if (SKIP.has(n)) continue;
    const p = join(at, n), s = lstatSync(p);
    if (s.isSymbolicLink()) throw new ExecutionError(`A pasta tem um atalho (${relative(dir, p)}) que pode levar para fora dela: tire antes de publicar.`, false);
    if (s.isDirectory()) files(dir, p, out); else out.push(relative(dir, p).split(sep).join("/"));
    if (out.length > 20_000) throw new ExecutionError("Pasta grande demais para publicar (mais de 20 mil arquivos).", false);
  }
  return out;
}
/** Keys and passwords: files named like them never go out (ignored); found inside another file, it stops. */
export function safety(dir: string) {
  const all = files(dir), hidden = all.filter((f) => SECRET_FILE.test(f) && !/\.env\.(example|sample)$/i.test(f));
  for (const f of all) {
    if (hidden.includes(f) || lstatSync(join(dir, f)).size > 1_500_000) continue;
    if (SECRET_TEXT.test(readFileSync(join(dir, f), "latin1"))) throw new ExecutionError(`Parei: ${f} parece ter uma senha ou chave dentro. Nada foi publicado.`, false);
  }
  if (!all.length) throw new ExecutionError("A pasta está vazia: não há o que publicar.", false);
  return { count: all.length - hidden.length, hidden };
}
/** Adds the lines that are missing to an ignore file; what the owner wrote there stays. */
function ignore(path: string, lines: string[]) {
  const now = existsSync(path) ? readFileSync(path, "utf8") : "", have = new Set(now.split("\n").map((l) => l.trim()));
  const add = lines.filter((l) => !have.has(l));
  if (add.length) writeFileSync(path, `${now}${now && !now.endsWith("\n") ? "\n" : ""}${add.join("\n")}\n`);
}
/** Files an agent in the cloud handed over become a folder here. An existing folder that is not such a hand-over is never touched. */
export function receive(dir: string, list: { name: string; content: string }[]) {
  if (existsSync(dir) && readdirSync(dir).length && !existsSync(join(dir, MARK))) throw new ExecutionError("Já existe uma pasta com esse nome que não foi criada por uma entrega: escolha outro nome.", false);
  mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, MARK), "Pasta criada pelo NOMAD com a entrega de um agente.\n");
  for (const f of list) {
    const name = f.name.replace(/\\/g, "/").replace(/^\.?\//, "");
    if (!name || name.split("/").some((p) => p === ".." || p === "" || p === ".git") || SECRET_FILE.test(name)) throw new ExecutionError(`Arquivo recusado na entrega: ${f.name.slice(0, 120)}`, false);
    const p = join(dir, name); mkdirSync(dirname(p), { recursive: true });
    if (!realpathSync(dirname(p)).startsWith(realpathSync(dir))) throw new ExecutionError(`Arquivo fora da pasta: ${f.name.slice(0, 120)}`, false);
    writeFileSync(p, f.content);
  }
}

const RUNS = /^\s*(hooksPath|fsmonitor|sshCommand|helper|clean|smudge|process|program|proxy|gitProxy|editor|pager|askPass|uploadpack|receivepack|insteadOf|pushInsteadOf|path|textconv|command)\s*=|^\s*\[\s*(include|alias|filter)/im;
const STAMP = () => new Date().toISOString().replace(/[-:]/g, "").slice(0, 13).replace("T", "-");
export class PublisherExecutor implements Executor {
  slug = "publisher";
  private seen: { at: number; value: { available: boolean; detail: string; github: string; vercel: string } } | null = null;
  constructor(private gh = process.env.NOMAD_GH_BIN || "gh", private git = process.env.NOMAD_GIT_BIN || "git", private vercel = (process.env.NOMAD_VERCEL_BIN || "npx -y vercel@latest").split(" ")) {}
  private run_(bin: string, args: string[], cwd?: string, ms = 120_000, signal?: AbortSignal) {
    return exec(bin, args, { cwd, signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(ms)]) : AbortSignal.timeout(ms) }).catch((e: Error) => ({ code: 127, stdout: "", stderr: e.message }));
  }
  /** Who is logged in where, on this Mac. Names only, never a token. */
  async health() {
    if (this.seen && Date.now() - this.seen.at < 30 * 60_000) return this.seen.value;
    // the first check can take a minute (npx downloads the CLI): the engine never waits for it
    this.checking ??= this.look().finally(() => { this.checking = null; });
    return Promise.race([this.checking, new Promise<{ available: boolean; detail: string; github: string; vercel: string }>((r) => setTimeout(() => r(this.seen?.value ?? { available: false, detail: "Verificando os logins do GitHub e da Vercel…", github: "", vercel: "" }), 2000).unref())]);
  }
  private checking: Promise<{ available: boolean; detail: string; github: string; vercel: string }> | null = null;
  private async look() {
    const [g, v] = await Promise.all([this.run_(this.gh, ["api", "user", "-q", ".login"], undefined, 20_000), this.run_(this.vercel[0]!, [...this.vercel.slice(1), "whoami"], undefined, 60_000)]);
    const user = (r: { code: number; stdout: string }) => (r.code === 0 ? r.stdout.trim().split("\n").at(-1)!.replace(/[^\w.-]/g, "") : "");
    const github = user(g), vercel = user(v);
    const value = { available: !!github || !!vercel, github, vercel, detail: `GitHub: ${github || (g.code === 127 ? "programa gh não instalado (brew install gh)" : "sem login (gh auth login)")} · Vercel: ${vercel || "sem login (npx vercel login)"}` };
    this.seen = { at: value.available ? Date.now() : Date.now() - 25 * 60_000, value };
    return value;
  }
  async run(i: RunInput): Promise<RunOutput> {
    const order = parseOrder(i.context ?? i.prompt);
    if (order.github && !i.permissions.includes("git:push")) throw new ExecutionError("Esta tarefa não foi aprovada para enviar ao GitHub.", false);
    if (order.vercel && !i.permissions.includes("publish")) throw new ExecutionError("Esta tarefa não foi aprovada para publicar.", false);
    if (order.production && !i.permissions.includes("production")) throw new ExecutionError("Esta tarefa não foi aprovada para produção.", false);
    if (!i.workspaceDir) throw new ExecutionError("Falta a pasta autorizada.", false);
    const dir = join(i.workspaceDir, order.folder);
    if (i.files?.length) receive(dir, i.files);
    if (!existsSync(dir)) throw new ExecutionError(`Não achei a pasta “${order.folder}” dentro da pasta de projetos.`, false);
    if (!realpathSync(dir).startsWith(i.workspaceDir + sep)) throw new ExecutionError("Essa pasta fica fora da área autorizada.", false);
    if (new RegExp(process.env.NOMAD_FORBIDDEN_PATHS || "friday|f\\.r\\.i\\.d\\.a\\.y|03m", "i").test(order.folder)) throw new ExecutionError("Projeto protegido: não publico esta pasta.", false);
    const s = safety(dir), who = this.seen?.value.available ? this.seen.value : await (this.checking ?? this.look()), out: string[] = [], failed: string[] = [];
    if (s.hidden.length) out.push(`Ficaram de fora por segurança: ${s.hidden.slice(0, 5).join(", ")}.`);
    if (order.github) await this.toGithub(dir, order, who.github, i).then((t) => out.push(t), (e: Error) => failed.push(`GitHub: ${e.message}`));
    if (order.vercel) await this.toVercel(dir, order, who.vercel, i).then((t) => out.push(t), (e: Error) => failed.push(`Vercel: ${e.message}`));
    if (failed.length && failed.length === Number(order.github) + Number(order.vercel)) throw new ExecutionError(failed.join("\n"), false);
    return { text: [`Publicação de “${order.folder}” (${s.count} arquivos).`, ...out, ...failed.map((f) => `NÃO FOI: ${f}`)].join("\n"), model: "publicador (sem IA)", inputTokens: 0, cachedTokens: 0, outputTokens: 0, costUsd: null };
  }
  private async toGithub(dir: string, o: PublishOrder, login: string, i: RunInput) {
    if (!login) throw new Error((await this.look()).detail.split(" · ")[0]!.replace("GitHub: ", ""));
    // the folder was written by agents: nothing in it may make git run a program (hooks, filters, helpers)
    const own = join(dir, ".git"), conf = join(own, "config");
    if (existsSync(own) && !lstatSync(own).isDirectory()) throw new Error("a pasta usa um repositório que fica em outro lugar.");
    if (existsSync(conf) && RUNS.test(readFileSync(conf, "utf8"))) throw new Error("a configuração do repositório manda executar programas: confira o .git/config antes.");
    const SAFE = ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", "-c", "credential.https://github.com.helper=", "-c", `credential.https://github.com.helper=!${this.gh} auth git-credential`];
    const git = async (...args: string[]) => { const a = [...SAFE, ...args]; const r = await this.run_(this.git, a, dir, 120_000, i.signal); if (r.code !== 0) throw new Error(`git ${args.find((x) => /^[a-z][a-z-]+$/.test(x) && x !== "-c")}: ${(r.stderr || r.stdout).trim().slice(-300)}`); return r.stdout.trim(); };
    const has = async (...a: string[]) => { const r = await this.run_(this.git, [...SAFE, ...a], dir, 30_000); return r.code === 0 ? r.stdout.trim() : ""; };
    ignore(join(dir, ".gitignore"), [".env*", "!.env.example", "node_modules", ".vercel", ".next", "*.pem", "*.key", MARK]);
    i.onEvent?.({ kind: "command", detail: "GitHub: preparando o repositório" });
    // its own repository: a folder that only sits inside another one gets a new one here
    if (!existsSync(join(dir, ".git"))) await git("init", "-b", "main");
    await git("add", "-A");
    // a file with a key that was committed before keeps being tracked in spite of the ignore list
    const tracked = (await git("ls-files")).split("\n").filter((f) => SECRET_FILE.test(f) && !/\.env\.(example|sample)$/i.test(f));
    if (tracked.length) throw new Error(`o repositório já guarda ${tracked[0]}, que costuma ter senha: tire antes de enviar.`);
    if (await has("status", "--porcelain")) {
      const id = (await has("config", "user.email")) ? [] : ["-c", `user.name=${login}`, "-c", `user.email=${login}@users.noreply.github.com`];
      await git(...id, "commit", "-m", o.message);
    }
    const remote = await has("config", "--get", "remote.origin.url");
    if (!remote) {
      const name = `${login}/${slugOf(o.folder)}`;
      const r = await this.run_(this.gh, ["repo", "create", name, "--private"], tmpdir(), 60_000, i.signal);
      if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim().slice(-300));
      await git("remote", "add", "origin", `https://github.com/${name}.git`);
      await git("push", "-u", "origin", "HEAD:refs/heads/main");
      const seen = await this.run_(this.gh, ["repo", "view", name, "--json", "url,visibility", "-q", ".url + \" \" + .visibility"], tmpdir(), 30_000);
      if (seen.code !== 0) throw new Error("criei o repositório, mas não consegui conferir se ele está lá.");
      const [url, vis] = seen.stdout.trim().split(" ");
      return `GitHub: repositório ${vis === "PRIVATE" ? "privado " : ""}criado e conferido: ${url}`;
    }
    if (!/^(https:\/\/([^@/]+@)?github\.com\/|git@github\.com:)[\w.-]+\/[\w.-]+$/.test(remote)) throw new Error("o repositório desta pasta não é do GitHub.");
    const branch = `nomad/${STAMP()}`;
    await git("push", "origin", `HEAD:refs/heads/${branch}`);
    const sha = await has("rev-parse", "HEAD"), there = (await has("ls-remote", "origin", `refs/heads/${branch}`)).split(/\s/)[0];
    if (!there || there !== sha) throw new Error("enviei, mas o GitHub não confirmou a mesma versão.");
    const web = remote.replace(/^git@github\.com:/, "https://github.com/").replace(/^https:\/\/[^@/]+@/, "https://").replace(/\.git$/, "");
    return `GitHub: enviado para a branch ${branch} (a principal não foi alterada): ${web}/tree/${branch}`;
  }
  private async toVercel(dir: string, o: PublishOrder, login: string, i: RunInput) {
    if (!login) throw new Error("sem login neste Mac: rode npx vercel login uma vez.");
    ignore(join(dir, ".vercelignore"), [".env*", "*.pem", "*.key", "node_modules", ".git", MARK]);
    i.onEvent?.({ kind: "command", detail: o.production ? "Vercel: publicando em produção" : "Vercel: criando o preview" });
    // never lands on top of another project of his that happens to have the same name
    if (!existsSync(join(dir, ".vercel", "project.json"))) {
      const same = await this.run_(this.vercel[0]!, [...this.vercel.slice(1), "project", "inspect", slugOf(o.folder)], tmpdir(), 60_000, i.signal);
      if (same.code === 0) throw new Error(`já existe um projeto “${slugOf(o.folder)}” na sua Vercel que não é desta pasta: use outro nome de pasta.`);
    }
    // a new project takes the folder's name; the name of a linked one stays as it is
    const link = existsSync(join(dir, ".vercel", "project.json")) ? { code: 0, stdout: "", stderr: "" } : await this.run_(this.vercel[0]!, [...this.vercel.slice(1), "link", "--yes", "--project", slugOf(o.folder), "--cwd", dir], tmpdir(), 120_000, i.signal);
    if (link.code !== 0) throw new Error((link.stderr || link.stdout).trim().slice(-300));
    const r = await this.run_(this.vercel[0]!, [...this.vercel.slice(1), "deploy", "--yes", "--cwd", dir, ...(o.production ? ["--prod"] : [])], tmpdir(), 600_000, i.signal);
    const url = [...`${r.stdout}\n${r.stderr}`.matchAll(/https:\/\/[a-z0-9.-]+\.vercel\.app\b/gi)].at(r.stdout.includes("https://") ? 0 : -1)?.[0];
    if (r.code !== 0 || !url) throw new Error((r.stderr || r.stdout).trim().slice(-400) || "a Vercel não devolveu o endereço.");
    const status = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(15_000) }).then((x) => x.status, () => 0);
    const note = status === 200 ? "conferido, abre normalmente" : status === 401 || status === 302 || status === 307 ? "no ar; a Vercel pede o seu login para abrir previews" : status ? `respondeu ${status}` : "não consegui abrir daqui para conferir";
    return `Vercel (${o.production ? "produção" : "preview"}): ${url} (${note})`;
  }
}
