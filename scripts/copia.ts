import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { env } from "@nomad/shared";

// Plano B: guarda o banco inteiro num arquivo neste Mac, ou recoloca esse arquivo em outro banco.
//   pnpm copia                         salva em ~/nomad-cloud/copias (ficam as 4 mais novas)
//   DESTINO_URL=... pnpm restaurar     recoloca a cópia mais nova num banco VAZIO
const dir = process.env.NOMAD_BACKUP_DIR || join(homedir(), "nomad-cloud", "copias");
const all = () => (existsSync(dir) ? readdirSync(dir).filter((f) => /^nomad-.*\.dump$/.test(f)).sort() : []);
/** The password goes through the environment, never on the command line, where any program could read it. */
function pg(bin: string, url: string, args: string[]) {
  const u = new URL(url), local = u.searchParams.get("sslmode") === "disable";
  const r = spawnSync(bin, args, { stdio: ["ignore", "pipe", "inherit"], encoding: "utf8", env: { ...process.env, PGHOST: u.hostname.replace("-pooler.", "."), PGPORT: u.port || "5432", PGUSER: decodeURIComponent(u.username),
    PGPASSWORD: decodeURIComponent(u.password), PGDATABASE: decodeURIComponent(u.pathname.slice(1)), PGSSLMODE: local ? "disable" : "require" } });
  if (r.error || r.status !== 0) { console.error(`ERRO: ${bin} falhou${r.error ? `: ${r.error.message}` : ""}.`); process.exit(1); }
  return r.stdout;
}

if (process.argv[2] === "restaurar") {
  const to = process.env.DESTINO_URL, file = all().at(-1);
  if (!to) { console.error("ERRO: informe o banco novo em DESTINO_URL."); process.exit(1); }
  if (!file) { console.error(`ERRO: nenhuma cópia em ${dir}.`); process.exit(1); }
  if (Number(pg("psql", to, ["-Atc", "select count(*) from information_schema.tables where table_schema = 'public'"])) > 0) { console.error("ERRO: o banco de destino não está vazio. Nada foi alterado."); process.exit(1); }
  pg("psql", to, ["-qc", "create extension if not exists vector; create schema if not exists drizzle"]);
  pg("pg_restore", to, ["--no-owner", "--no-privileges", "--single-transaction", "--schema=public", "--schema=drizzle", "--dbname", decodeURIComponent(new URL(to).pathname.slice(1)), join(dir, file)]);
  console.log(`Restaurado: ${file}`);
} else {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = join(dir, `nomad-${new Date().toISOString().slice(0, 16).replace(":", "h")}.dump`);
  for (const f of readdirSync(dir)) if (f.endsWith(".parcial")) rmSync(join(dir, f)); // sobra de uma tentativa que falhou
  pg("pg_dump", env("DATABASE_URL"), ["--format=custom", "--no-owner", "--no-privileges", "--file", `${file}.parcial`]);
  // só vira cópia (e só então apaga uma antiga) se o arquivo abre e tem os dados do NOMAD
  if (!/TABLE DATA public users /.test(pg("pg_restore", env("DATABASE_URL"), ["--list", `${file}.parcial`]))) { console.error("ERRO: o banco veio sem os dados do NOMAD. As cópias antigas foram mantidas."); process.exit(1); }
  chmodSync(`${file}.parcial`, 0o600);
  renameSync(`${file}.parcial`, file);
  for (const old of all().slice(0, -4)) rmSync(join(dir, old));
  console.log(`Cópia salva: ${file} (${(statSync(file).size / 1048576).toFixed(1)} MB)`);
}
