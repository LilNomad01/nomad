import { and, asc, eq, gt, sql } from "drizzle-orm";
import { spatialCommands, spatialNotes, spatialState, type Db } from "@nomad/database";
import type { SpatialCommand } from "@nomad/shared";

/** What is open in the lab right now (reported by the owner's browser), or null. "Open" = reported in the last 2 min. */
export async function spatialNow(db: Db) {
  const [s] = await db.select().from(spatialState).where(eq(spatialState.id, "owner"));
  if (!s || !s.modelName) return null;
  const notes = s.fingerprint ? await db.select({ part: spatialNotes.part, text: spatialNotes.text }).from(spatialNotes).where(eq(spatialNotes.fingerprint, s.fingerprint)) : [];
  return { ...s, open: Date.now() - s.updatedAt.getTime() < 120_000, notes };
}
export async function reportSpatial(db: Db, st: { modelName: string | null; fingerprint?: string | null; format?: string | null; units?: string | null; parts?: { name: string; size: [number, number, number]; material?: string }[]; selected?: string | null; exploded?: number; source?: string | null; scene?: Record<string, unknown> | null }) {
  const v = { modelName: st.modelName, fingerprint: st.fingerprint ?? null, format: st.format ?? null, units: st.units ?? null, parts: (st.parts ?? []).slice(0, 2000),
    selected: st.selected ?? null, exploded: st.exploded ?? 0, source: st.source ?? null, scene: st.scene ?? null, updatedAt: new Date() };
  await db.insert(spatialState).values({ id: "owner", ...v }).onConflictDoUpdate({ target: spatialState.id, set: v });
}

/** The brain (or the owner elsewhere) sends a command; the open lab runs it and answers. Waits up to waitMs for the answer. */
export async function sendSpatial(db: Db, cmd: SpatialCommand, by: string, waitMs = 8000) {
  const [row] = await db.insert(spatialCommands).values({ command: cmd, createdBy: by }).returning();
  const end = Date.now() + waitMs;
  while (Date.now() < end) {
    await new Promise((r) => setTimeout(r, 400));
    const [x] = await db.select().from(spatialCommands).where(eq(spatialCommands.id, row!.id));
    if (x && x.status !== "pending") return x;
  }
  // no answer in time: cancel it, so it never fires later by surprise when the lab is opened
  await db.update(spatialCommands).set({ status: "failed", result: "O laboratório não respondeu a tempo.", doneAt: new Date() })
    .where(and(eq(spatialCommands.id, row!.id), eq(spatialCommands.status, "pending")));
  return (await db.select().from(spatialCommands).where(eq(spatialCommands.id, row!.id)))[0]!;
}
/** For the lab: commands not run yet, oldest first. Old unrun commands (lab was closed) expire instead of firing later. */
export async function pendingSpatial(db: Db) {
  await db.update(spatialCommands).set({ status: "failed", result: "O laboratório não estava aberto.", doneAt: new Date() })
    .where(and(eq(spatialCommands.status, "pending"), sql`${spatialCommands.createdAt} < now() - interval '2 minutes'`));
  return db.select().from(spatialCommands).where(and(eq(spatialCommands.status, "pending"), gt(spatialCommands.createdAt, sql`now() - interval '2 minutes'`))).orderBy(asc(spatialCommands.createdAt)).limit(10);
}
export async function finishSpatial(db: Db, id: string, ok: boolean, result: string) {
  await db.update(spatialCommands).set({ status: ok ? "done" : "failed", result: result.slice(0, 2000), doneAt: new Date() }).where(and(eq(spatialCommands.id, id), eq(spatialCommands.status, "pending")));
}
export const listSpatialNotes = (db: Db, fp: string) => db.select().from(spatialNotes).where(eq(spatialNotes.fingerprint, fp)).orderBy(asc(spatialNotes.createdAt));
export async function addSpatialNote(db: Db, n: { fingerprint: string; part: string; point: [number, number, number]; text: string }) {
  const [row] = await db.insert(spatialNotes).values({ ...n, text: n.text.slice(0, 1000) }).returning();
  return row!;
}
export const dropSpatialNote = (db: Db, id: string) => db.delete(spatialNotes).where(eq(spatialNotes.id, id));
