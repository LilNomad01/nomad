import { createHash } from "node:crypto";
import { and, cosineDistance, desc, eq, inArray, isNotNull, isNull, or, sql, type SQL } from "drizzle-orm";
import { memories, memoryVersions, type Db } from "@nomad/database";
import { NomadError, redact, type MemoryKind } from "@nomad/shared";
import { canAccessProject, type AgentIdentity } from "@nomad/security";

export interface Embedder { embed(text: string): Promise<number[]> }
export type Viewer = "owner" | AgentIdentity;

const normalize = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
const hash = (s: string) => createHash("sha256").update(normalize(s)).digest("hex");

/** Access rule: personal and conversational memory never leaves the owner's side unless explicitly shared. */
function visibility(viewer: Viewer): SQL | undefined {
  if (viewer === "owner") return undefined;
  const shared = sql`${memories.sharedWith} ? ${viewer.slug}`;
  const open = sql`${memories.kind} not in ('personal','conversational')`;
  const project = viewer.allProjects ? sql`true`
    : viewer.projectIds.length ? or(isNull(memories.projectId), inArray(memories.projectId, viewer.projectIds))! : isNull(memories.projectId);
  return or(shared, and(open, project));
}

const columns = {
  id: memories.id, kind: memories.kind, projectId: memories.projectId, content: memories.content, source: memories.source,
  createdBy: memories.createdBy, trusted: memories.trusted, importance: memories.importance, version: memories.version, updatedAt: memories.updatedAt,
};

export class MemoryService {
  constructor(private db: Db, private embedder?: Embedder) {}

  private async tryEmbed(text: string) {
    if (!this.embedder) return null;
    try { return await this.embedder.embed(text); } catch (e) { console.error("[memory] embedding indisponível:", (e as Error).message); return null; }
  }

  async store(input: { kind: MemoryKind; content: string; source: string; createdBy: string; projectId?: string | null; trusted?: boolean; importance?: number }) {
    const content = redact(input.content.trim());
    if (!content) throw new NomadError("invalid", "Memória vazia.");
    const contentHash = hash(content);
    const same = and(eq(memories.kind, input.kind), eq(memories.contentHash, contentHash), isNull(memories.deletedAt),
      input.projectId ? eq(memories.projectId, input.projectId) : isNull(memories.projectId));
    const [dup] = await this.db.select(columns).from(memories).where(same);
    if (dup) return { ...dup, deduplicated: true };
    const [row] = await this.db.insert(memories).values({
      kind: input.kind, content, contentHash, source: input.source, createdBy: input.createdBy, projectId: input.projectId ?? null,
      trusted: input.trusted ?? false, importance: input.importance ?? 3, embedding: await this.tryEmbed(content),
    }).onConflictDoNothing().returning(columns);
    if (!row) { const [again] = await this.db.select(columns).from(memories).where(same); return { ...again!, deduplicated: true }; }
    return { ...row, deduplicated: false };
  }

  private async owned(id: string, viewer: Viewer) {
    const [row] = await this.db.select().from(memories).where(and(eq(memories.id, id), isNull(memories.deletedAt)));
    if (!row) throw new NomadError("not_found", "Memória não encontrada.");
    // agents may only change what they wrote themselves
    if (viewer !== "owner" && (row.createdBy !== viewer.slug || !canAccessProject(viewer, row.projectId))) throw new NomadError("forbidden", "Você só pode alterar memórias que você criou.");
    return row;
  }

  async update(id: string, content: string, viewer: Viewer) {
    const row = await this.owned(id, viewer);
    const clean = redact(content.trim());
    await this.db.insert(memoryVersions).values({ memoryId: id, version: row.version, content: row.content, changedBy: viewer === "owner" ? "user" : viewer.slug });
    const [next] = await this.db.update(memories).set({ content: clean, contentHash: hash(clean), version: row.version + 1, embedding: await this.tryEmbed(clean), updatedAt: new Date(), trusted: viewer === "owner" })
      .where(eq(memories.id, id)).returning(columns);
    return next!;
  }

  /** Deletion is a real erase of content and history, requested by the owner. */
  async forget(id: string) {
    await this.db.delete(memories).where(eq(memories.id, id));
  }

  async share(id: string, agentSlug: string, viewer: Viewer) {
    const row = await this.owned(id, viewer);
    if (viewer !== "owner" && (row.kind === "personal" || row.kind === "conversational")) throw new NomadError("forbidden", "Memória pessoal só é compartilhada pelo dono.");
    await this.db.update(memories).set({ sharedWith: [...new Set([...row.sharedWith, agentSlug])] }).where(eq(memories.id, id));
  }

  async list(viewer: Viewer, opts: { kind?: MemoryKind; projectId?: string; limit?: number } = {}) {
    return this.db.select(columns).from(memories).where(and(isNull(memories.deletedAt), visibility(viewer),
      opts.kind ? eq(memories.kind, opts.kind) : undefined, opts.projectId ? eq(memories.projectId, opts.projectId) : undefined))
      .orderBy(desc(memories.updatedAt)).limit(Math.min(opts.limit ?? 30, 100));
  }

  /** Hybrid retrieval: full-text (any term) + vector similarity, merged by reciprocal rank. */
  async search(viewer: Viewer, query: string, opts: { projectId?: string | null; limit?: number } = {}) {
    const limit = Math.min(opts.limit ?? 8, 25);
    const base = and(isNull(memories.deletedAt), visibility(viewer),
      opts.projectId ? or(eq(memories.projectId, opts.projectId), isNull(memories.projectId)) : undefined);
    const terms = [...new Set(query.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [])].slice(0, 20);
    const textRows = terms.length ? await (() => {
      const q = sql`to_tsquery('portuguese', ${terms.join(" | ")})`;
      return this.db.select(columns).from(memories).where(and(base, sql`${memories.search} @@ ${q}`))
        .orderBy(sql`ts_rank(${memories.search}, ${q}) desc`, desc(memories.importance)).limit(limit * 2);
    })() : [];
    const vec = await this.tryEmbed(query);
    const vecRows = vec ? await this.db.select({ ...columns, distance: cosineDistance(memories.embedding, vec) }).from(memories)
      .where(and(base, isNotNull(memories.embedding))).orderBy(cosineDistance(memories.embedding, vec)).limit(limit * 2) : [];
    const score = new Map<string, { row: (typeof textRows)[number]; score: number }>();
    const add = (rows: typeof textRows) => rows.forEach((row, i) => {
      const e = score.get(row.id) ?? { row, score: 0 };
      e.score += 1 / (20 + i) + row.importance / 2000;
      score.set(row.id, e);
    });
    add(textRows);
    add(vecRows.filter((r) => Number(r.distance) < 0.75).map(({ distance: _d, ...r }) => r));
    return [...score.values()].sort((a, b) => b.score - a.score).slice(0, limit).map((e) => e.row);
  }
}
export * from "./obsidian";
