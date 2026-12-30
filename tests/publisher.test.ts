/** Publisher: real git against a real (local) remote; gh and vercel are small stand-ins that record what they were told. */
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { PublisherExecutor, parseOrder, receive, safety, slugOf } from "@nomad/connectors";

let root: string, space: string, log: string, p: PublisherExecutor;
const sh = (f: string, body: string) => { writeFileSync(f, `#!/bin/bash\necho "$(basename $0) $*" >> ${log}\n${body}\n`); chmodSync(f, 0o755); return f; };
const git = (d: string, ...a: string[]) => execFileSync("git", a, { cwd: d }).toString().trim();
const run = (o: object, permissions: string[], files?: { name: string; content: string }[]) =>
  p.run({ prompt: "x", context: JSON.stringify(o), permissions, budgetUsd: 1, workspaceDir: space, signal: AbortSignal.timeout(30_000), files } as never);
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "pub-"))); space = join(root, "projetos"); mkdirSync(space); log = join(root, "log"); writeFileSync(log, "");
  execFileSync("git", ["init", "--bare", "-b", "main", join(root, "remote.git")]);
  const gh = sh(join(root, "gh"), `case "$1 $2" in "api user") echo gullo;; "repo view") echo "https://github.com/gullo/loja PRIVATE";; esac`);
  // the real git, with github.com pointing at the local remote
  const g = sh(join(root, "git"), `exec git -c url.file://${root}/remote.git.insteadOf=https://github.com/gullo/loja.git "$@"`);
  const vc = sh(join(root, "vercel"), `case "$1" in whoami) echo gullo;; project) [ "$3" = tomado ];; deploy) echo https://loja-abc.vercel.app;; esac`);
  p = new PublisherExecutor(gh, g, [vc]);
});
const site = (n = "loja") => { mkdirSync(join(space, n)); writeFileSync(join(space, n, "index.html"), "<h1>Loja</h1>"); return join(space, n); };

describe("publicador", () => {
  it("repositório novo é privado e o código chega lá; a .env fica", async () => {
    const d = site(); writeFileSync(join(d, ".env"), "SENHA=1");
    const out = await run({ folder: "loja", github: true }, ["git:push"]);
    expect(out.text).toContain("https://github.com/gullo/loja"); expect(out.text).toContain("privado");
    expect(readFileSync(log, "utf8")).toContain("repo create gullo/loja --private");
    expect(git(join(root, "remote.git"), "ls-tree", "-r", "--name-only", "main").split("\n")).toEqual([".gitignore", "index.html"]);
  });
  it("repositório que já existe recebe branch nova, a principal não muda", async () => {
    const d = site(); await run({ folder: "loja", github: true }, ["git:push"]);
    const before = git(join(root, "remote.git"), "rev-parse", "main");
    writeFileSync(join(d, "b.html"), "novo");
    expect((await run({ folder: "loja", github: true }, ["git:push"])).text).toMatch(/branch nomad\//);
    expect(git(join(root, "remote.git"), "rev-parse", "main")).toBe(before);
    expect(git(join(root, "remote.git"), "branch", "--list", "nomad/*")).toContain("nomad/");
  });
  it("preview por padrão, produção só com a permissão dela, e nunca por cima de outro projeto", async () => {
    site(); const o = await run({ folder: "loja", vercel: true }, ["publish"]);
    expect(o.text).toContain("https://loja-abc.vercel.app"); expect(readFileSync(log, "utf8")).not.toContain("--prod");
    await expect(run({ folder: "loja", vercel: true, production: true }, ["publish"])).rejects.toThrow(/produção/);
    site("tomado"); await expect(run({ folder: "tomado", vercel: true }, ["publish"])).rejects.toThrow(/já existe/);
  });
  it("sem aprovação para aquilo, não faz", async () => { site(); await expect(run({ folder: "loja", github: true }, ["publish"])).rejects.toThrow(/não foi aprovada/); });
  it("para com senha dentro, atalho para fora, pasta fora e config que executa programa", async () => {
    const d = site(); writeFileSync(join(d, "a.js"), `const k="ghp_${"a".repeat(36)}"`);
    await expect(run({ folder: "loja", github: true }, ["git:push"])).rejects.toThrow(/senha ou chave/);
    writeFileSync(join(d, "a.js"), "ok"); symlinkSync("/etc", join(d, "e")); expect(() => safety(d)).toThrow(/atalho/);
    for (const folder of ["../x", "a/../../b", ""]) expect(() => parseOrder(JSON.stringify({ folder, github: true }))).toThrow();
    const e = site("mau"); git(e, "init"); git(e, "config", "core.sshCommand", "touch /tmp/x");
    await expect(run({ folder: "mau", github: true }, ["git:push"])).rejects.toThrow(/executar programas/);
  });
  it("um hook plantado na pasta não roda", async () => {
    const d = site(); git(d, "init", "-b", "main"); const mark = join(root, "rodou");
    for (const h of ["pre-commit", "pre-push"]) { writeFileSync(join(d, ".git/hooks", h), `#!/bin/sh\ntouch ${mark}`); chmodSync(join(d, ".git/hooks", h), 0o755); }
    await run({ folder: "loja", github: true }, ["git:push"]); expect(existsSync(mark)).toBe(false);
  });
  it("arquivos de um agente viram pasta, sem sobrescrever uma sua nem sair dela", async () => {
    await run({ folder: "loja", vercel: true }, ["publish"], [{ name: "src/a.html", content: "oi" }]);
    expect(readFileSync(join(space, "loja/src/a.html"), "utf8")).toBe("oi");
    const mine = site("minha"); expect(() => receive(mine, [{ name: "a", content: "" }])).toThrow(/Já existe/);
    for (const name of ["../a", "a/../../b", ".git/hooks/x", ".env"]) expect(() => receive(join(space, "loja"), [{ name, content: "" }])).toThrow(/recusado/);
  });
  it("nome", () => expect(slugOf("Loja do João")).toBe("loja-do-joao"));
});
