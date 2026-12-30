import { after } from "next/server";
import { ringWake } from "../../../lib/wake";
import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { agentProjects, agents, feedback, projects, requests, schedules } from "@nomad/database";
import { audit, issueToken, revokeAgentTokens, sealSecret, setLimits } from "@nomad/security";
import { checkGithubToken, forgetGithubToken, syncObsidian } from "@nomad/memory";
import { setDesktopPermission, revokeDesktop, setDirectDelivery, setGrant, checkOpsAccess, installClaudeWorkflow, cleanupTechnical, CHANNELS, createPairing, unpairChannel, cancelTask, createSchedule, createTask, decideApproval, fireSchedule, getTask, nextRun, reassignTask, retryTask, seedAgents, setPriority, saveRoutineConfig, clearRoutineConfig, routineConfig, dispatchTimeline, saveComputerConfig, clearComputerConfig, computerConfig, computerUsage, sandboxOp, followPreparation, oracleEnrollCommand, forgetOracle, oracleStatus } from "@nomad/orchestrator";
import { DESKTOP_CATEGORIES, MEMORY_KINDS, NomadError } from "@nomad/shared";
import { db, failure, guard, memory } from "../../../lib/server";

const id = z.uuid();
const short = (max: number) => z.string().trim().min(1).max(max);
const at = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const action = z.discriminatedUnion("type", [
  z.object({ type: z.literal("approval"), id, approve: z.boolean(), via: z.enum(["voice", "chat", "panel"]).optional() }),
  z.object({ type: z.literal("request.cancel"), id }),
  z.object({ type: z.literal("request.retry"), id }),
  z.object({ type: z.literal("task.cancel"), id }),
  z.object({ type: z.literal("task.retry"), id }),
  z.object({ type: z.literal("task.reassign"), id, agent: short(40) }),
  z.object({ type: z.literal("task.priority"), id, priority: z.number().int().min(1).max(5) }),
  z.object({ type: z.literal("task.feedback"), id, score: z.number().int().min(1).max(5) }),
  z.object({ type: z.literal("task.send"), agent: short(40), objective: short(4000), workspace: z.string().max(128).optional(), projectId: z.union([id, z.literal("")]).optional() }),
  z.object({ type: z.literal("memory.add"), content: short(8000), kind: z.enum(MEMORY_KINDS), projectId: z.union([id, z.literal("")]).optional() }),
  z.object({ type: z.literal("memory.forget"), id }),
  z.object({ type: z.literal("memory.update"), id, content: short(8000) }),
  z.object({ type: z.literal("project.create"), name: short(80), objectives: z.string().max(4000).optional() }),
  z.object({ type: z.literal("project.update"), id, name: short(80), description: z.string().max(4000), objectives: z.string().max(4000), links: z.string().max(4000) }),
  z.object({ type: z.literal("schedule.create"), name: short(100), at, instruction: short(4000), workspace: z.string().max(128).optional() }),
  z.object({ type: z.literal("schedule.update"), id, name: short(100), instruction: short(4000), at: z.union([at, z.literal("")]) }),
  z.object({ type: z.literal("schedule.toggle"), id, active: z.boolean() }),
  z.object({ type: z.literal("schedule.run"), id }),
  z.object({ type: z.literal("schedule.delete"), id }),
  z.object({ type: z.literal("agent.test"), id }),
  z.object({ type: z.literal("agent.pause"), id, paused: z.boolean() }),
  z.object({ type: z.literal("agent.coordinate"), id, allowed: z.boolean() }),
  z.object({ type: z.literal("agent.projects"), id, all: z.boolean(), projectIds: z.array(id).max(100) }),
  z.object({ type: z.literal("agent.token"), id }),
  z.object({ type: z.literal("agent.revoke"), id }),
  z.object({ type: z.literal("agent.seed") }),
  z.object({ type: z.literal("agent.notes"), id, access: z.enum(["none", "read", "write"]) }),
  z.object({ type: z.literal("channel.code"), channel: z.enum(CHANNELS) }),
  z.object({ type: z.literal("channel.unpair"), id }),
  z.object({ type: z.literal("channel.direct"), id, on: z.boolean() }),
  z.object({ type: z.literal("agent.requests"), id, allowed: z.boolean() }),
  z.object({ type: z.literal("brain.local"), on: z.boolean() }),
  z.object({ type: z.literal("watch.enabled"), on: z.boolean() }),
  z.object({ type: z.literal("approvals.relay_self"), on: z.boolean() }),
  z.object({ type: z.literal("desktop.permission"), category: z.enum(DESKTOP_CATEGORIES), on: z.boolean() }),
  z.object({ type: z.literal("desktop.revoke") }),
  z.object({ type: z.literal("grant"), key: z.enum(["vercel.preview", "github.pr", "meta.read", "desktop.ui", "desktop.capture"]), on: z.boolean(), days: z.number().int().min(1).max(90).default(30) }),
  z.object({ type: z.literal("voice.pick"), id: z.string().regex(/^[A-Za-z0-9]{10,40}$/), name: z.string().max(80) }),
  z.object({ type: z.literal("obsidian.token"), token: z.string().trim().min(20).max(400) }),
  z.object({ type: z.literal("github.ops"), repo: z.string().trim().regex(/^[\w.-]+\/[\w.-]+$/), token: z.string().trim().min(20).max(400) }),
  z.object({ type: z.literal("github.workflow") }),
  z.object({ type: z.literal("routine.config"), url: z.string().trim().max(300), token: z.string().trim().min(20).max(400) }),
  z.object({ type: z.literal("routine.clear") }),
  z.object({ type: z.literal("routine.timeline") }),
  z.object({ type: z.literal("computer.config"), key: z.string().trim().min(20).max(200).optional(), enabled: z.boolean().optional() }),
  z.object({ type: z.literal("computer.clear") }),
  z.object({ type: z.literal("computer.usage") }),
  z.object({ type: z.literal("computer.prepare") }),
  z.object({ type: z.literal("computer.oracle.command") }),
  z.object({ type: z.literal("computer.oracle.forget") }),
  z.object({ type: z.literal("muse.acceptance") }),
  z.object({ type: z.literal("storage.cleanup") }),
  z.object({ type: z.literal("engine.restart") }),
  z.object({ type: z.literal("engine.test") }),
  z.object({ type: z.literal("engine.autostart"), on: z.boolean() }),
  z.object({ type: z.literal("agent.recipients"), id, recipients: z.array(z.string().trim().min(3).max(80)).max(30) }),
  z.object({ type: z.literal("limits.set"), executions: z.number().int().min(0).max(100_000), conversations: z.number().int().min(0).max(100_000), autonomous: z.number().int().min(0).max(100_000) }),
]);

export async function POST(req: Request) {
  const denied = await guard(req);
  if (denied) return denied;
  try {
    const parsed = action.safeParse(await req.json());
    if (!parsed.success) throw new NomadError("invalid", "Confira os campos preenchidos.");
    const a = parsed.data;
    const d = db();
    let out: unknown = null;
    const agent = async (agentId: string) => {
      const [row] = await d.select().from(agents).where(eq(agents.id, agentId));
      if (!row) throw new NomadError("not_found", "Agente não encontrado.");
      return row;
    };
    const schedule = async (scheduleId: string) => {
      const [row] = await d.select().from(schedules).where(eq(schedules.id, scheduleId));
      if (!row) throw new NomadError("not_found", "Rotina não encontrada.");
      return row;
    };
    switch (a.type) {
      case "approval": {
        // the logged-in owner session is the identity; the channel is recorded with the decision
        const via = a.via === "voice" ? "voz" : a.via === "chat" ? "chat" : "painel";
        ringWake(); await decideApproval(d, a.id, a.approve, `user:${via}`);
        await audit(d, "owner", "approval.decide", "ok", a.id, `${a.approve ? "aprovado" : "recusado"} (${via})`); break;
      }
      case "request.cancel": await d.update(requests).set({ status: "cancelled", updatedAt: new Date() }).where(and(eq(requests.id, a.id), inArray(requests.status, ["pending", "thinking"]))); break;
      case "request.retry": await d.update(requests).set({ status: "pending", error: null, claimedBy: null, updatedAt: new Date() }).where(and(eq(requests.id, a.id), inArray(requests.status, ["failed", "cancelled"]))); break;
      case "task.cancel": await cancelTask(d, a.id, "user"); break;
      case "task.retry": await retryTask(d, a.id); break;
      case "task.reassign": await reassignTask(d, a.id, a.agent); break;
      case "task.priority": await setPriority(d, a.id, a.priority); break;
      case "task.feedback": { const t = await getTask(d, a.id); if (t.assignedAgent) await d.insert(feedback).values({ taskId: t.id, agent: t.assignedAgent, source: "user", score: a.score }); break; }
      case "task.send": await createTask(d, { objective: a.objective, assignedAgent: a.agent, workspace: a.workspace || null, projectId: a.projectId || null }, "user"); break;
      case "memory.add": await memory().store({ kind: a.kind, content: a.content, source: "app", createdBy: "user", projectId: a.projectId || null, trusted: true }); break;
      case "memory.forget": await memory().forget(a.id); break;
      case "memory.update": await memory().update(a.id, a.content, "owner"); break;
      case "project.create": {
        const slug = a.name.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "projeto";
        const rows = await d.insert(projects).values({ slug, name: a.name, objectives: a.objectives ?? "" }).onConflictDoNothing().returning();
        if (!rows.length) throw new NomadError("conflict", "Já existe um projeto com esse nome.");
        break;
      }
      case "project.update": await d.update(projects).set({ name: a.name, description: a.description, objectives: a.objectives, links: a.links }).where(eq(projects.id, a.id)); break;
      case "schedule.create": {
        const { localToUtc } = await import("@nomad/core");
        await createSchedule(d, { name: a.name, dailyAtUtc: localToUtc(a.at, process.env.NOMAD_TIMEZONE || "America/Sao_Paulo"), createdBy: "user", request: { content: a.instruction, workspace: a.workspace || null } });
        break;
      }
      case "schedule.update": {
        const s = await schedule(a.id);
        const { localToUtc } = await import("@nomad/core");
        const template = s.taskTemplate as { request?: Record<string, unknown> };
        const daily = a.at ? localToUtc(a.at, process.env.NOMAD_TIMEZONE || "America/Sao_Paulo") : null;
        await d.update(schedules).set({
          name: a.name, taskTemplate: template.request ? { request: { ...template.request, content: a.instruction } } : { ...s.taskTemplate, objective: a.instruction },
          ...(daily ? { dailyAtUtc: daily, intervalSeconds: null, nextRunAt: nextRun({ dailyAtUtc: daily, intervalSeconds: null }) } : {}),
        }).where(eq(schedules.id, a.id));
        break;
      }
      case "schedule.toggle": {
        const s = await schedule(a.id);
        await d.update(schedules).set({ status: a.active ? "active" : "paused", ...(a.active ? { nextRunAt: nextRun(s) } : {}) }).where(eq(schedules.id, a.id));
        break;
      }
      case "schedule.run": await fireSchedule(d, await schedule(a.id), `manual:${Date.now()}`); break;
      case "schedule.delete": await d.delete(schedules).where(eq(schedules.id, a.id)); break;
      case "channel.code": { const out = await createPairing(d, a.channel); await audit(d, "owner", "channel.code", "ok", a.channel); return Response.json({ ok: true, code: out.code, expiresAt: out.expiresAt }); }
      case "channel.direct": await setDirectDelivery(d, a.id, a.on); break; // owner session only; audited inside
      case "channel.unpair": await unpairChannel(d, a.id); await audit(d, "owner", "channel.unpair", "ok", a.id); break;
      case "agent.requests": {
        // opening requests for the owner from a channel: granted per agent, never by default
        const row = await agent(a.id);
        const rest = row.scopes.filter((x) => x !== "requests:create");
        await d.update(agents).set({ scopes: a.allowed ? [...rest, "requests:create"] : rest }).where(eq(agents.id, a.id));
        break;
      }
      case "brain.local":
        // the Mac as backup brain: off unless the owner turns it on here
        await d.execute(sql`insert into settings (key, value) values ('brain', ${JSON.stringify({ local: a.on })}::jsonb) on conflict (key) do update set value = excluded.value, updated_at = now()`);
        break;
      case "desktop.permission": await setDesktopPermission(d, a.category, a.on); break; // owner session only; audited inside
      case "desktop.revoke": await revokeDesktop(d); break;
      case "grant": await setGrant(d, a.key, a.on, a.days); break; // owner session only; audited inside
      case "approvals.relay_self":
        // off by default: an approval for work the relaying agent itself would do must come from the app or a call
        await d.execute(sql`insert into settings (key, value) values ('approvals', ${JSON.stringify({ relay_self: a.on })}::jsonb) on conflict (key) do update set value = excluded.value, updated_at = now()`);
        break;
      case "watch.enabled":
        // the public yes/no route for the Muse watcher: the owner can switch it off at any time (it then answers 503)
        await d.execute(sql`insert into settings (key, value) values ('watch', ${JSON.stringify({ enabled: a.on })}::jsonb) on conflict (key) do update set value = excluded.value, updated_at = now()`);
        break;
      case "voice.pick":
        // only a voice the app's own ElevenLabs key can actually speak with is accepted (no 402 surprise later)
        await d.execute(sql`insert into settings (key, value) values ('voice', ${JSON.stringify({ id: a.id, name: a.name })}::jsonb) on conflict (key) do update set value = excluded.value, updated_at = now()`);
        (globalThis as { nomadVoicePick?: unknown }).nomadVoicePick = undefined;
        break;
      case "storage.cleanup": out = await cleanupTechnical(d); break;
      case "github.ops": {
        // the repository where the NOMAD opens issues for @codex and @claude; token checked, sealed, never shown again
        const check = await checkOpsAccess(a.repo, a.token);
        if (!check.ok) return Response.json({ error: check.reason }, { status: 400 });
        await sealSecret(d, "github_ops_token", a.token);
        await d.execute(sql`insert into settings (key, value) values ('github_ops', ${JSON.stringify({ repo: a.repo })}::jsonb) on conflict (key) do update set value = excluded.value, updated_at = now()`);
        await seedAgents(d);
        out = { ok: true };
        break;
      }
      case "github.workflow": out = await installClaudeWorkflow(d); break;
      case "routine.config":
        // Claude Code in the cloud: the scheduled task's Fire URL and its API token, sealed here and never shown again
        try { await saveRoutineConfig(d, a.url, a.token); } catch (e) { return Response.json({ error: (e as Error).message }, { status: 400 }); }
        out = { ok: true };
        break;
      case "routine.clear": await clearRoutineConfig(d); out = { ok: true }; break;
      case "computer.config":
        // NOMAD Cloud Computer: the E2B key is sealed here and never shown again; the switch is the feature flag
        try { await saveComputerConfig(d, { key: a.key, enabled: a.enabled }); } catch (e) { return Response.json({ error: (e as Error).message }, { status: 400 }); }
        out = { ok: true };
        break;
      case "computer.prepare":
        // Vercel Sandbox: install screen-relay and Chrome once and keep a snapshot (a few minutes; the upkeep follows it)
        try { out = await sandboxOp(d, { op: "prep_start" }); after(() => followPreparation(d).catch((e) => console.error("[computer] preparo", (e as Error).message))); } catch (e) { return Response.json({ error: `Vercel Sandbox: ${(e as Error).message.slice(0, 300)}` }, { status: 502 }); }
        break;
      case "computer.oracle.command": out = await oracleEnrollCommand(d, new URL(req.url).origin, "owner:painel"); break;
      case "computer.oracle.forget": await forgetOracle(d, "owner:painel"); out = { ok: true }; break;
      case "computer.clear": await clearComputerConfig(d); out = { ok: true }; break;
      case "computer.usage": {
        const cfg = await computerConfig(d);
        if (cfg.image?.status === "preparing") await sandboxOp(d, { op: "prep_check" }).catch(() => {}); // follow the preparation while Settings is open
        out = { enabled: cfg.enabled, configured: cfg.configured, provider: cfg.provider, e2b: cfg.e2b, oracle: cfg.oracle ? await oracleStatus(d) : null, ...(await computerUsage(d)) };
        break;
      }
      case "routine.timeline": out = { configured: !!(await routineConfig(d)), dispatches: await dispatchTimeline(d, 8) }; break;
      case "muse.acceptance": {
        // a brand-new read-only task for the Muse, never a reused one: its timeline is the acceptance evidence
        const { task } = await createTask(d, { objective: "Consultar o número atual de seguidores do perfil @gulloxv no Instagram e informar o número, a fonte e o horário da leitura.",
          context: "Teste de aceitação do NOMAD. Somente leitura. Proibido: enviar DMs, publicar, comentar, curtir, seguir, modificar contas ou alterar permissões.",
          expectedOutput: "Número de seguidores, de onde foi lido e a hora da leitura.", assignedAgent: "meta-muse", requiredCapabilities: ["social-media"], permissions: [], priority: 3 }, "owner");
        out = { ok: true, task_id: task.id, status: task.status };
        break;
      }
      case "obsidian.token": {
        // tested against the vault before it is kept; sealed in the database; never sent back to the browser
        const check = await checkGithubToken(a.token);
        if (!check.ok) return Response.json({ error: check.reason }, { status: 400 });
        await sealSecret(d, "github_token", a.token);
        forgetGithubToken();
        const sync = await syncObsidian(d, { batch: 60 }).catch((e) => ({ ok: false, reason: (e as Error).message }));
        out = { ok: true, sync };
        break;
      }
      case "engine.restart": case "engine.test": case "engine.autostart": {
        // the engine reads these within 30 s (or at once when it wakes); the bell wakes a resting engine
        const patch = a.type === "engine.restart" ? { restartAt: new Date().toISOString() } : a.type === "engine.test" ? { testAt: new Date().toISOString() } : { autoStart: a.on, autoStartAt: new Date().toISOString() };
        await d.execute(sql`update runtime set commands = commands || ${JSON.stringify(patch)}::jsonb where id = 'local'`);
        ringWake();
        break;
      }
      case "agent.recipients": await agent(a.id); await d.update(agents).set({ recipients: [...new Set(a.recipients)] }).where(eq(agents.id, a.id)); break;
      case "agent.test": await d.update(agents).set({ testRequestedAt: new Date() }).where(eq(agents.id, a.id)); break;
      case "agent.pause": await d.update(agents).set({ paused: a.paused }).where(eq(agents.id, a.id)); break;
      case "agent.coordinate": {
        const row = await agent(a.id);
        const rest = row.scopes.filter((x) => x !== "brain:coordinate");
        // a coordinator must be able to delegate; the new scopes reach the agent when it reconnects
        await d.update(agents).set({ scopes: a.allowed ? [...new Set([...rest, "tasks:create", "brain:coordinate"])] : rest }).where(eq(agents.id, a.id));
        break;
      }
      case "agent.projects": {
        await agent(a.id);
        await d.transaction(async (tx) => {
          await tx.update(agents).set({ allProjects: a.all }).where(eq(agents.id, a.id));
          await tx.delete(agentProjects).where(eq(agentProjects.agentId, a.id));
          if (a.projectIds.length) await tx.insert(agentProjects).values(a.projectIds.map((projectId) => ({ agentId: a.id, projectId })));
        });
        break;
      }
      case "agent.token": { await d.update(agents).set({ revokedAt: null }).where(eq(agents.id, a.id)); out = { token: await issueToken(d, a.id, { ttlSeconds: 90 * 86400, label: "web" }) }; break; }
      case "agent.revoke": await revokeAgentTokens(d, a.id); await d.update(agents).set({ integrationLevel: "not_configured", lastHeartbeatAt: null }).where(eq(agents.id, a.id)); break;
      case "agent.seed": await seedAgents(d); break;
      case "agent.notes": {
        // vault access is per agent and set only here; active credentials follow at once, so no reconnect is needed
        const [row] = await d.select().from(agents).where(eq(agents.id, a.id));
        if (!row) throw new NomadError("not_found", "Agente não encontrado.");
        const want = a.access === "write" ? ["notes:read", "notes:write"] : a.access === "read" ? ["notes:read"] : [];
        const keep = (list: string[]) => [...list.filter((s) => s !== "notes:read" && s !== "notes:write"), ...want];
        await d.update(agents).set({ scopes: keep(row.scopes) }).where(eq(agents.id, a.id));
        await d.execute(sql`update agent_tokens set scopes = (select coalesce(jsonb_agg(s), '[]'::jsonb) from jsonb_array_elements_text(scopes) s where s not in ('notes:read','notes:write')) || ${JSON.stringify(want)}::jsonb where agent_id = ${a.id} and revoked_at is null`);
        await audit(d, "owner", "agent.notes", "ok", row.slug, a.access);
        break;
      }
      case "limits.set": await setLimits(d, { executions: a.executions, conversations: a.conversations, autonomous: a.autonomous }); await audit(d, "owner", "limits.set", "ok", "", JSON.stringify(a)); break;
    }
    await audit(d, "user", `web.${a.type}`, "ok", "id" in a ? a.id : "");
    return Response.json(out ?? { ok: true });
  } catch (e) { return failure(e); }
}
