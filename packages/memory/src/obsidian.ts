import { and, desc, eq, ilike, inArray, isNull, notLike, or, sql } from "drizzle-orm";
import { memories, obsidianNotes, obsidianSync, type Db } from "@nomad/database";
import { openSecret } from "@nomad/security";

/**
 * Two-way sync with the owner's Obsidian vault through its Git repository (Obsidian Git plugin):
 * notes come in (title, [[links]], #tags, text) and NOMAD memories go out as one note per month.
 * Uses a fine-grained GitHub token limited to that one repository, typed in the app and sealed in the database
 * (or, as before, from the server's environment). It never goes back to the browser.
 */
const API = "https://api.github.com";
// the token typed in the app (sealed in the database) wins over the old one from the server's environment
let appToken: { value: string | null; at: number } = { value: null, at: 0 };
/** Loads the token saved from the app (at most once a minute). */
export async function loadGithubToken(db: Db) {
  if (Date.now() - appToken.at < 60_000) return appToken.value;
  appToken = { value: await openSecret(db, "github_token").catch(() => null), at: Date.now() };
  return appToken.value;
}
export function forgetGithubToken() { appToken = { value: null, at: 0 }; }
const token = () => (appToken.value ?? process.env.GITHUB_TOKEN ?? "").trim();
export const obsidianConfigured = () => !!(process.env.OBSIDIAN_REPO && token());
/** Checks a token against the vault repository before it is saved: it must see the repo and be able to write. */
export async function checkGithubToken(candidate: string) {
  if (!process.env.OBSIDIAN_REPO) return { ok: false, reason: "OBSIDIAN_REPO não está definido no servidor." };
  const res = await fetch(`${API}/repos/${repo()}`, { signal: AbortSignal.timeout(10_000), headers: { authorization: `Bearer ${candidate.trim()}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" } });
  if (res.status === 401) return { ok: false, reason: "O GitHub recusou este token (401): confira se copiou inteiro e se não expirou." };
  if (res.status === 404) return { ok: false, reason: `Este token não enxerga o repositório ${repo()}: em "Repository access" escolha ele.` };
  if (!res.ok) return { ok: false, reason: `O GitHub respondeu ${res.status}.` };
  const info = (await res.json()) as { permissions?: { push?: boolean } };
  if (info.permissions && !info.permissions.push) return { ok: false, reason: 'O token lê mas não escreve: dê "Contents: Read and write".' };
  return { ok: true, reason: "" };
}
const repo = () => process.env.OBSIDIAN_REPO!.replace(/^https:\/\/github\.com\//, "").replace(/\.git$/, "");
const gh = async (path: string, init: RequestInit = {}) => {
  const res = await fetch(`${API}/repos/${repo()}${path}`, { ...init, signal: AbortSignal.timeout(15_000),
    headers: { authorization: `Bearer ${token()}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", ...(init.headers ?? {}) } });
  if (!res.ok) throw new Error(`GitHub respondeu ${res.status} ao ${path ? `ler ${path.split("?")[0]}` : `abrir o repositório ${repo()}`}${res.status === 401 ? " (token inválido ou expirado)" : res.status === 404 ? " (o token não enxerga este repositório)" : ""}`);
  return res.json() as Promise<any>;
};

export function parseNote(path: string, text: string) {
  const body = text.replace(/^---\n[\s\S]*?\n---\n?/, "");
  const fm = text.match(/^---\n([\s\S]*?)\n---/)?.[1] ?? "";
  const title = fm.match(/^title:\s*(.+)$/m)?.[1]?.replace(/^["']|["']$/g, "") ?? path.split("/").pop()!.replace(/\.md$/i, "");
  const links = [...new Set([...body.matchAll(/\[\[([^\]|#^]+)(?:[#^][^\]|]*)?(?:\|[^\]]*)?\]\]/g)].map((m) => m[1]!.trim().split("/").pop()!.replace(/\.md$/i, "")))];
  const fmTags = fm.match(/^tags:\s*\[?([^\]\n]*)\]?/m)?.[1]?.split(/[,\s]+/).filter(Boolean) ?? [];
  const tags = [...new Set([...[...body.matchAll(/(?:^|\s)#([\p{L}\p{N}_/-]+)/gu)].map((m) => m[1]!), ...fmTags])];
  return { title, links, tags, content: body.slice(0, 40_000) };
}

const IGNORE = /(^|\/)\.(obsidian|trash|git)\//;

/** One sync pass. Light on purpose: at most `batch` changed notes are downloaded per run; the rest come next run. */
export async function syncObsidian(db: Db, { batch = 80 } = {}) {
  await loadGithubToken(db);
  if (!obsidianConfigured()) return { ok: false, reason: "not_configured" as const };
  await db.insert(obsidianSync).values({ id: "vault" }).onConflictDoNothing();
  await db.update(obsidianSync).set({ lastRunAt: new Date() }).where(eq(obsidianSync.id, "vault"));
  try {
    const info = await gh("");
    const tree = await gh(`/git/trees/${encodeURIComponent(info.default_branch)}?recursive=1`);
    const files = (tree.tree as { path: string; sha: string; type: string }[]).filter((f) => f.type === "blob" && /\.md$/i.test(f.path) && !IGNORE.test(f.path));
    const known = new Map((await db.select({ path: obsidianNotes.path, sha: obsidianNotes.sha }).from(obsidianNotes)).map((r) => [r.path, r.sha]));
    const changed = files.filter((f) => known.get(f.path) !== f.sha).slice(0, batch);
    for (const f of changed) {
      const blob = await gh(`/git/blobs/${f.sha}`);
      const note = parseNote(f.path, Buffer.from(blob.content, "base64").toString("utf8"));
      await db.insert(obsidianNotes).values({ path: f.path, sha: f.sha, ...note })
        .onConflictDoUpdate({ target: obsidianNotes.path, set: { sha: f.sha, ...note, updatedAt: new Date() } });
    }
    const alive = new Set(files.map((f) => f.path));
    const gone = [...known.keys()].filter((p) => !alive.has(p));
    if (gone.length) await db.delete(obsidianNotes).where(inArray(obsidianNotes.path, gone));
    const exported = await exportMemories(db, info.default_branch);
    const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(obsidianNotes) as [{ n: number }];
    await db.update(obsidianSync).set({ lastOkAt: new Date(), lastError: null, notes: n }).where(eq(obsidianSync.id, "vault"));
    return { ok: true as const, notes: n, updated: changed.length, removed: gone.length, pending: Math.max(0, files.filter((f) => known.get(f.path) !== f.sha).length - changed.length), exported };
  } catch (e) {
    await db.update(obsidianSync).set({ lastError: (e as Error).message.slice(0, 300) }).where(eq(obsidianSync.id, "vault"));
    return { ok: false as const, reason: (e as Error).message };
  }
}

/** NOMAD memories (not the ones that came from the vault) are appended to NOMAD/Memórias/AAAA-MM.md. */
async function exportMemories(db: Db, branch: string) {
  const [state] = await db.select().from(obsidianSync).where(eq(obsidianSync.id, "vault"));
  const done = new Set(state?.exported ?? []);
  const fresh = (await db.select({ id: memories.id, kind: memories.kind, content: memories.content, createdBy: memories.createdBy, trusted: memories.trusted, createdAt: memories.createdAt })
    .from(memories).where(and(isNull(memories.deletedAt), notLike(memories.source, "obsidian:%"))).orderBy(memories.createdAt).limit(500)).filter((m) => !done.has(m.id)).slice(0, 40);
  if (!fresh.length) return 0;
  const byMonth = new Map<string, typeof fresh>();
  for (const m of fresh) { const k = m.createdAt.toISOString().slice(0, 7); byMonth.set(k, [...(byMonth.get(k) ?? []), m]); }
  for (const [month, list] of byMonth) {
    const path = `NOMAD/Memórias/${month}.md`;
    const current = await gh(`/contents/${encodeURIComponent(path).replace(/%2F/g, "/")}?ref=${encodeURIComponent(branch)}`).catch(() => null);
    const before = current ? Buffer.from(current.content, "base64").toString("utf8") : `# Memórias do NOMAD — ${month}\n\nEscritas pelo NOMAD e pelos agentes. Ligadas a [[BRAIN]].\n`;
    const lines = list.map((m) => `\n- ${m.createdAt.toISOString().slice(0, 16).replace("T", " ")} · ${m.kind} · ${m.trusted ? "você" : m.createdBy}${m.trusted ? "" : " (não verificado)"}: ${m.content.replace(/\n+/g, " ").slice(0, 1200)}`).join("");
    await gh(`/contents/${encodeURIComponent(path).replace(/%2F/g, "/")}`, { method: "PUT", body: JSON.stringify({ message: `NOMAD: ${list.length} memória(s)`, branch, content: Buffer.from(before + lines + "\n").toString("base64"), ...(current ? { sha: current.sha } : {}) }) });
  }
  await db.update(obsidianSync).set({ exported: [...done, ...fresh.map((m) => m.id)].slice(-5000) }).where(eq(obsidianSync.id, "vault"));
  return fresh.length;
}

export async function searchNotes(db: Db, query: string, limit = 8) {
  const words = query.split(/\s+/).filter((w) => w.length > 2).slice(0, 6);
  if (!words.length) return [];
  const rows = await db.select({ path: obsidianNotes.path, title: obsidianNotes.title, content: obsidianNotes.content, tags: obsidianNotes.tags }).from(obsidianNotes)
    .where(or(...words.map((w) => or(ilike(obsidianNotes.title, `%${w}%`), ilike(obsidianNotes.content, `%${w}%`)))!)).orderBy(desc(obsidianNotes.updatedAt)).limit(60);
  const score = (r: { title: string; content: string }) => words.reduce((s, w) => s + (r.title.toLowerCase().includes(w.toLowerCase()) ? 5 : 0) + Math.min(5, r.content.toLowerCase().split(w.toLowerCase()).length - 1), 0);
  return rows.sort((a, b) => score(b) - score(a)).slice(0, limit).map((r) => {
    const i = Math.max(0, r.content.toLowerCase().indexOf(words[0]!.toLowerCase()) - 200);
    return { path: r.path, title: r.title, tags: r.tags, excerpt: r.content.slice(i, i + 700) };
  });
}

/** Writes a note into the vault (it reaches Obsidian on the next Git pull). Only inside NOMAD/, never overwriting other notes. */
export async function writeNote(title: string, content: string, author: string, db?: Db) {
  if (db) await loadGithubToken(db);
  if (!obsidianConfigured()) throw new Error("Cofre do Obsidian não configurado.");
  const safe = title.replace(/[\\/:*?"<>|#^[\]]/g, " ").replace(/\s+/g, " ").trim().slice(0, 120) || "Nota";
  const path = `NOMAD/Notas/${safe}.md`;
  const info = await gh("");
  const enc = encodeURIComponent(path).replace(/%2F/g, "/");
  const current = await gh(`/contents/${enc}?ref=${encodeURIComponent(info.default_branch)}`).catch(() => null);
  const body = `${current ? Buffer.from(current.content, "base64").toString("utf8") + "\n\n" : `# ${safe}\n\n`}<!-- ${author}, ${new Date().toISOString().slice(0, 16)} -->\n${content.slice(0, 20_000)}\n`;
  await gh(`/contents/${enc}`, { method: "PUT", body: JSON.stringify({ message: `NOMAD (${author}): ${safe}`, branch: info.default_branch, content: Buffer.from(body).toString("base64"), ...(current ? { sha: current.sha } : {}) }) });
  return { path };
}
