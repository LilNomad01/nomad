import { publish } from "./webhooks";
import { and, eq, lte } from "drizzle-orm";
import { requests, schedules, type Db } from "@nomad/database";
import { NomadError, taskInput, type TaskInput } from "@nomad/shared";
import { createTask, emit } from "./tasks";

export function nextRun(s: { intervalSeconds: number | null; dailyAtUtc: string | null }, from = new Date()) {
  if (s.intervalSeconds) return new Date(from.getTime() + s.intervalSeconds * 1000);
  const [h, m] = s.dailyAtUtc!.split(":").map(Number);
  const d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate(), h, m));
  if (d <= from) d.setUTCDate(d.getUTCDate() + 1);
  return d;
}

export async function createSchedule(db: Db, input: { name: string; intervalSeconds?: number | null; dailyAtUtc?: string | null; task?: TaskInput; request?: { content: string; projectId?: string | null; workspace?: string | null }; createdBy: string; paused?: boolean }) {
  if (!!input.intervalSeconds === !!input.dailyAtUtc) throw new NomadError("invalid", "Informe intervalSeconds OU dailyAtUtc.");
  if (input.intervalSeconds && input.intervalSeconds < 300) throw new NomadError("invalid", "Intervalo mínimo de 5 minutos.");
  if (input.dailyAtUtc && !/^([01]\d|2[0-3]):[0-5]\d$/.test(input.dailyAtUtc)) throw new NomadError("invalid", "dailyAtUtc no formato HH:MM.");
  // a "request" routine goes to the brain, which plans it like anything the owner types; only the owner may create one
  if (input.request && input.createdBy !== "user" && input.createdBy !== "orchestrator") throw new NomadError("forbidden", "Só o dono cria rotinas que passam pelo cérebro.");
  if (!input.request) taskInput.parse(input.task);
  const spec = { intervalSeconds: input.intervalSeconds ?? null, dailyAtUtc: input.dailyAtUtc ?? null };
  const [row] = await db.insert(schedules).values({ name: input.name, ...spec, taskTemplate: (input.request ? { request: input.request } : input.task) as Record<string, unknown>, createdBy: input.createdBy, status: input.paused ? "paused" : "active", nextRunAt: nextRun(spec) }).returning();
  return row!;
}

/** Fires due schedules. The idempotency key makes concurrent schedulers harmless. No model runs while idle. */
export async function tickSchedules(db: Db) {
  const due = await db.select().from(schedules).where(and(eq(schedules.status, "active"), lte(schedules.nextRunAt, new Date())));
  for (const s of due) {
    try { await fireSchedule(db, s, s.nextRunAt.toISOString()); }
    catch (e) { await emit(db, "schedule.error", "scheduler", null, { schedule: s.id, error: (e as Error).message }); }
    await db.update(schedules).set({ lastRunAt: new Date(), nextRunAt: nextRun(s) }).where(eq(schedules.id, s.id));
  }
  return due.length;
}

export async function fireSchedule(db: Db, s: typeof schedules.$inferSelect, key: string) {
  const template = s.taskTemplate as { request?: { content: string; projectId?: string | null; workspace?: string | null } };
  if (template.request && (s.createdBy === "user" || s.createdBy === "orchestrator")) {
    const [r] = await db.insert(requests).values({ ...template.request, origin: "schedule" }).returning({ id: requests.id, createdAt: requests.createdAt });
    await publish(db, "nomad.request.created", { request_id: r!.id, origin: "schedule", has_attachments: false, created_at: r!.createdAt.toISOString() });
    return;
  }
  // an agent-created schedule keeps the agent's trust level, so it cannot launder approvals
  const creator = ["user", "orchestrator"].includes(s.createdBy) ? "scheduler" : s.createdBy;
  await createTask(db, { ...(s.taskTemplate as TaskInput), idempotencyKey: `sched:${s.id}:${key}` }, creator);
}
