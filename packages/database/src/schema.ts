import { sql, type SQL } from "drizzle-orm";
import { bigint, real, boolean, customType, doublePrecision, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid, vector } from "drizzle-orm/pg-core";

const tsvector = customType<{ data: string }>({ dataType: () => "tsvector" });
const ts = (n: string) => timestamp(n, { withTimezone: true });
const id = () => uuid("id").primaryKey().defaultRandom();
const createdAt = () => ts("created_at").notNull().defaultNow();

export const users = pgTable("users", { id: id(), email: text("email").notNull().unique(), passwordHash: text("password_hash").notNull(), createdAt: createdAt() });
export const sessions = pgTable("sessions", { tokenHash: text("token_hash").primaryKey(), userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }), expiresAt: ts("expires_at").notNull(), createdAt: createdAt() });

// A device where the owner enrolled their face. The face only unlocks the device that holds the matching cookie.
export const faceDevices = pgTable("face_devices", { tokenHash: text("token_hash").primaryKey(), userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  descriptors: jsonb("descriptors").$type<number[][]>().notNull(), failures: integer("failures").notNull().default(0), expiresAt: ts("expires_at").notNull(), createdAt: createdAt(), lastUsedAt: ts("last_used_at") });

export const projects = pgTable("projects", { id: id(), slug: text("slug").notNull().unique(), name: text("name").notNull(), description: text("description").notNull().default(""), objectives: text("objectives").notNull().default(""), links: text("links").notNull().default(""), createdAt: createdAt() });

export const agents = pgTable("agents", {
  id: id(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  provider: text("provider").notNull(),
  mode: text("mode").notNull(), // local_cli | api | mcp_pull | relay
  capabilities: jsonb("capabilities").$type<string[]>().notNull().default([]),
  scopes: jsonb("scopes").$type<string[]>().notNull().default([]),
  integrationLevel: text("integration_level").notNull().default("not_configured"),
  authMethod: text("auth_method").notNull().default(""),
  limitations: text("limitations").notNull().default(""),
  knownCosts: text("known_costs").notNull().default(""),
  supportsDirect: boolean("supports_direct").notNull().default(false),
  supportsAsync: boolean("supports_async").notNull().default(true),
  supportsExternalTrigger: boolean("supports_external_trigger").notNull().default(false),
  evidence: jsonb("evidence").$type<{ at: string; level: string; note: string }[]>().notNull().default([]),
  lastHeartbeatAt: ts("last_heartbeat_at"),
  lastTestAt: ts("last_test_at"),
  allProjects: boolean("all_projects").notNull().default(false),
  revokedAt: ts("revoked_at"),
  paused: boolean("paused").notNull().default(false), // owner stopped new delegations
  // real ability matrix: internet, web, authenticated-web, code-execution, files, github, vercel, database, audiovisual, local-ops, cloud-ops
  // value: "verified" (a real run proved it), "declared" (the provider documents it, not yet proven here) or "none"
  abilities: jsonb("abilities").$type<Record<string, "verified" | "declared" | "none">>().notNull().default({}),
  // who this agent may message outside (WhatsApp numbers, @handles); empty = every send asks the owner first
  recipients: jsonb("recipients").$type<string[]>().notNull().default([]),
  localOk: boolean("local_ok"), // last health check of the CLI on the owner's machine (null = never checked)
  localDetail: text("local_detail").notNull().default(""),
  localCheckedAt: ts("local_checked_at"),
  testRequestedAt: ts("test_requested_at"),
  createdAt: createdAt(),
});

export const agentProjects = pgTable("agent_projects", {
  agentId: uuid("agent_id").notNull().references(() => agents.id, { onDelete: "cascade" }),
  projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
}, (t) => [primaryKey({ columns: [t.agentId, t.projectId] })]);

export const agentTokens = pgTable("agent_tokens", {
  id: id(),
  agentId: uuid("agent_id").notNull().references(() => agents.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull().unique(),
  kind: text("kind").notNull(), // static | access | refresh
  scopes: jsonb("scopes").$type<string[]>().notNull(),
  clientId: text("client_id"),
  family: uuid("family"),
  label: text("label").notNull().default(""),
  expiresAt: ts("expires_at"),
  revokedAt: ts("revoked_at"),
  lastUsedAt: ts("last_used_at"),
  createdAt: createdAt(),
});

export const oauthClients = pgTable("oauth_clients", { clientId: text("client_id").primaryKey(), name: text("name").notNull(), redirectUris: jsonb("redirect_uris").$type<string[]>().notNull(), createdAt: createdAt() });
export const oauthCodes = pgTable("oauth_codes", {
  codeHash: text("code_hash").primaryKey(), clientId: text("client_id").notNull(),
  agentId: uuid("agent_id").notNull().references(() => agents.id, { onDelete: "cascade" }),
  redirectUri: text("redirect_uri").notNull(), codeChallenge: text("code_challenge").notNull(),
  scopes: jsonb("scopes").$type<string[]>().notNull(), expiresAt: ts("expires_at").notNull(), usedAt: ts("used_at"),
});

export const tasks = pgTable("tasks", {
  id: id(),
  parentTaskId: uuid("parent_task_id"),
  correlationId: uuid("correlation_id").notNull(),
  projectId: uuid("project_id").references(() => projects.id),
  objective: text("objective").notNull(),
  context: text("context").notNull().default(""),
  assignedAgent: text("assigned_agent"),
  createdBy: text("created_by").notNull(), // "user" | "orchestrator" | "scheduler" | agent slug
  requiredCapabilities: jsonb("required_capabilities").$type<string[]>().notNull().default([]),
  priority: integer("priority").notNull().default(5),
  dependencies: jsonb("dependencies").$type<string[]>().notNull().default([]),
  deadline: ts("deadline"),
  executionBudgetUsd: doublePrecision("execution_budget_usd").notNull().default(1),
  permissions: jsonb("permissions").$type<string[]>().notNull().default([]),
  expectedOutput: text("expected_output").notNull().default(""),
  workspace: text("workspace"),
  status: text("status").notNull().default("queued"),
  result: text("result"),
  error: text("error"),
  idempotencyKey: text("idempotency_key").unique(),
  depth: integer("depth").notNull().default(0),
  attempts: integer("attempts").notNull().default(0),
  maxAttempts: integer("max_attempts").notNull().default(3),
  timeoutSeconds: integer("timeout_seconds").notNull().default(600),
  availableAt: ts("available_at").notNull().defaultNow(),
  leaseOwner: text("lease_owner"),
  leaseExpiresAt: ts("lease_expires_at"),
  leaseId: uuid("lease_id"), // one per claim: a result from an older execution of the same task is refused
  executionStartedAt: ts("execution_started_at"), // first heartbeat of this execution
  leaseSession: text("lease_session"), // which authorized session of the agent holds it: two sessions of one agent never run the same task
  seenAt: ts("seen_at"), // first time the assigned agent read it from the queue (list_tasks / get_task)
  evidence: text("evidence"), // what the agent offers as proof (link, screenshot reference, platform id)
  startedAt: ts("started_at"),
  finishedAt: ts("finished_at"),
  createdAt: createdAt(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
}, (t) => [index("tasks_status_idx").on(t.status, t.priority), index("tasks_corr_idx").on(t.correlationId), index("tasks_agent_idx").on(t.assignedAgent, t.status)]);

export const memories = pgTable("memories", {
  id: id(),
  kind: text("kind").notNull(),
  projectId: uuid("project_id").references(() => projects.id, { onDelete: "cascade" }),
  content: text("content").notNull(),
  contentHash: text("content_hash").notNull(),
  source: text("source").notNull(),
  createdBy: text("created_by").notNull(),
  trusted: boolean("trusted").notNull().default(false),
  importance: integer("importance").notNull().default(3),
  version: integer("version").notNull().default(1),
  sharedWith: jsonb("shared_with").$type<string[]>().notNull().default([]),
  embedding: vector("embedding", { dimensions: 1536 }),
  search: tsvector("search").generatedAlwaysAs((): SQL => sql`to_tsvector('portuguese', content)`),
  deletedAt: ts("deleted_at"),
  createdAt: createdAt(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
}, (t) => [
  uniqueIndex("memories_dedupe_idx").on(t.kind, sql`coalesce(${t.projectId}, '00000000-0000-0000-0000-000000000000'::uuid)`, t.contentHash).where(sql`${t.deletedAt} is null`),
  index("memories_search_idx").using("gin", t.search),
  index("memories_embedding_idx").using("hnsw", t.embedding.op("vector_cosine_ops")),
]);
export const memoryVersions = pgTable("memory_versions", { id: id(), memoryId: uuid("memory_id").notNull().references(() => memories.id, { onDelete: "cascade" }), version: integer("version").notNull(), content: text("content").notNull(), changedBy: text("changed_by").notNull(), createdAt: createdAt() });

/**
 * Messages between agents. read_at is only the recipient's mailbox mark: the history stays visible after reading.
 * Messages that reach the coordinator from another agent (analyses, suggestions) also carry a processing state.
 */
export const agentMessages = pgTable("agent_messages", {
  id: id(), fromAgent: text("from_agent").notNull(), toAgent: text("to_agent").notNull(), taskId: uuid("task_id"), body: text("body").notNull(), readAt: ts("read_at"), createdAt: createdAt(),
  kind: text("kind").notNull().default("message"), // message | analysis | suggestion | opportunity | problem | result | coordinator_reply
  priority: text("priority").notNull().default("normal"), // low | normal | high
  projectId: uuid("project_id"),
  // received | analyzing | analyzed | accepted | deferred | declined | converted | done ("" = not for the coordinator)
  status: text("status").notNull().default(""),
  coordinatorReply: text("coordinator_reply"), processedBy: text("processed_by"), processedAt: ts("processed_at"),
  generatedTaskId: uuid("generated_task_id"), dedupeKey: text("dedupe_key"),
}, (t) => [index("agent_messages_status_idx").on(t.status, t.createdAt), index("agent_messages_dedupe_idx").on(t.dedupeKey)]);

/** Owner settings changed from the app (limits). Missing key = default. */
export const settings = pgTable("settings", { key: text("key").primaryKey(), value: jsonb("value").$type<unknown>().notNull(), updatedAt: ts("updated_at").notNull().defaultNow() });
export const events = pgTable("events", { id: id(), type: text("type").notNull(), actor: text("actor").notNull(), projectId: uuid("project_id"), taskId: uuid("task_id"), payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}), createdAt: createdAt() }, (t) => [index("events_created_idx").on(t.createdAt), index("events_type_idx").on(t.type, t.createdAt)]);
export const artifacts = pgTable("artifacts", { id: id(), taskId: uuid("task_id"), projectId: uuid("project_id"), name: text("name").notNull(), mime: text("mime").notNull(), size: integer("size").notNull(), content: text("content"), uri: text("uri"), createdBy: text("created_by").notNull(), sharedWith: jsonb("shared_with").$type<string[]>().notNull().default([]), createdAt: createdAt() });

export const approvals = pgTable("approvals", {
  id: id(), action: text("action").notNull(), summary: text("summary").notNull(),
  taskId: uuid("task_id"), requestedBy: text("requested_by").notNull(),
  // the conversation it came from: after the owner decides, the brain is woken there to carry on (no "já aprovei")
  requestId: uuid("request_id"),
  status: text("status").notNull().default("pending"), // pending | approved | rejected | expired
  decidedBy: text("decided_by"), decidedAt: ts("decided_at"),
  expiresAt: ts("expires_at").notNull(), createdAt: createdAt(),
});

export const schedules = pgTable("schedules", {
  id: id(), name: text("name").notNull(), intervalSeconds: integer("interval_seconds"), dailyAtUtc: text("daily_at_utc"),
  taskTemplate: jsonb("task_template").$type<Record<string, unknown>>().notNull(),
  status: text("status").notNull().default("active"), createdBy: text("created_by").notNull(),
  nextRunAt: ts("next_run_at").notNull(), lastRunAt: ts("last_run_at"), createdAt: createdAt(),
});

export const usageRecords = pgTable("usage_records", {
  id: id(), category: text("category").notNull(), provider: text("provider").notNull(), model: text("model").notNull(),
  agent: text("agent").notNull(), taskId: uuid("task_id"), projectId: uuid("project_id"),
  inputTokens: integer("input_tokens").notNull().default(0), cachedTokens: integer("cached_tokens").notNull().default(0),
  outputTokens: integer("output_tokens").notNull().default(0), costUsd: doublePrecision("cost_usd").notNull().default(0),
  estimated: boolean("estimated").notNull().default(true), createdAt: createdAt(),
  // conversation | voice | routine | triage | execution | retry — only executions count against the operational limit
  purpose: text("purpose").notNull().default("execution"),
}, (t) => [index("usage_created_idx").on(t.createdAt)]);

export const feedback = pgTable("feedback", { id: id(), taskId: uuid("task_id").notNull().references(() => tasks.id, { onDelete: "cascade" }), agent: text("agent").notNull(), source: text("source").notNull(), score: integer("score").notNull(), comment: text("comment").notNull().default(""), createdAt: createdAt() });

export const operations = pgTable("operations", {
  correlationId: uuid("correlation_id").primaryKey(), request: text("request").notNull(), projectId: uuid("project_id"),
  status: text("status").notNull().default("running"), // running | consolidating | done | failed
  reworkRound: integer("rework_round").notNull().default(0), answer: text("answer"),
  createdAt: createdAt(), updatedAt: ts("updated_at").notNull().defaultNow(),
});
export const chatMessages = pgTable("chat_messages", { id: id(), role: text("role").notNull(), content: text("content").notNull(), correlationId: uuid("correlation_id"),
  // one conversation across channels: where the line was written (app, voice, whatsapp...) and which request it belongs to
  channel: text("channel").notNull().default("app"), requestId: uuid("request_id"),
  // a NOMAD line for an outside channel (WhatsApp...) waits here until the relay agent picks it up to deliver
  deliveredAt: ts("delivered_at"),
  // the relay agent's confirmation that it really sent it (and the platform's message id, when it shows one)
  confirmedAt: ts("confirmed_at"), providerMessageId: text("provider_message_id"), createdAt: createdAt() },
  (t) => [index("chat_request_idx").on(t.requestId), index("chat_created_idx").on(t.createdAt), index("chat_corr_idx").on(t.correlationId)]);
export const auditLogs = pgTable("audit_logs", { id: id(), actor: text("actor").notNull(), action: text("action").notNull(), target: text("target").notNull().default(""), outcome: text("outcome").notNull(), detail: text("detail").notNull().default(""), createdAt: createdAt() }, (t) => [index("audit_created_idx").on(t.createdAt), index("audit_actor_idx").on(t.actor, t.action, t.createdAt)]);

/** What the owner asked for, waiting for a brain. Claimed by the local worker or by an agent holding brain:coordinate. */
export const requests = pgTable("requests", {
  id: id(), content: text("content").notNull(), projectId: uuid("project_id"), workspace: text("workspace"),
  attachments: jsonb("attachments").$type<string[]>().notNull().default([]), // artifact ids
  origin: text("origin").notNull().default("user"), // user | schedule
  status: text("status").notNull().default("pending"), // pending | thinking | answered | failed | cancelled
  claimedBy: text("claimed_by"), claimedAt: ts("claimed_at"), correlationId: uuid("correlation_id"), error: text("error"),
  // who opened it: the owner in the app, or an agent relaying the owner from a channel (whatsapp), and from which address
  channel: text("channel").notNull().default("app"), createdBy: text("created_by").notNull().default("owner"), sender: text("sender"),
  // loop guard: how many agent hops led here, and the request or task that caused it
  hop: integer("hop").notNull().default(0), parentCorrelationId: uuid("parent_correlation_id"), idempotencyKey: text("idempotency_key").unique(),
  createdAt: createdAt(), updatedAt: ts("updated_at").notNull().defaultNow(),
}, (t) => [index("requests_status_idx").on(t.status, t.createdAt), index("requests_corr_idx").on(t.correlationId), index("requests_claimed_idx").on(t.claimedBy, t.status)]);

/**
 * Each authorized session of an agent (one OAuth family or static token), kept apart: the same identity can run in
 * several environments (the Muse app, its WhatsApp, its routine, its mail) with different tools and accounts.
 */
export const agentSessions = pgTable("agent_sessions", {
  id: id(), agentSlug: text("agent_slug").notNull(), sessionKey: text("session_key").notNull(), client: text("client").notNull().default(""),
  environment: text("environment").notNull().default("não informado"), capabilities: jsonb("capabilities").$type<Record<string, unknown>>().notNull().default({}),
  firstSeenAt: ts("first_seen_at").notNull().defaultNow(), lastSeenAt: ts("last_seen_at").notNull().defaultNow(), declaredAt: ts("declared_at"), calls: integer("calls").notNull().default(0),
}, (t) => [uniqueIndex("agent_session_unique").on(t.agentSlug, t.sessionKey)]);

/** Every read of an agent's queue (list_tasks / claim_task): the effective polling interval comes from here, not from a claim. */
export const queuePolls = pgTable("queue_polls", {
  id: id(), agentSlug: text("agent_slug").notNull(), sessionKey: text("session_key").notNull(), tool: text("tool").notNull(), found: integer("found").notNull().default(0), at: ts("at").notNull().defaultNow(),
}, (t) => [index("queue_polls_agent_at").on(t.agentSlug, t.at)]);

/** Each call to the public yes/no watch route: rate limit across instances, effective interval, first positive per task. */
export const watchHits = pgTable("watch_hits", {
  id: id(), agentSlug: text("agent_slug").notNull(), origin: text("origin").notNull(), pending: boolean("pending").notNull(), at: ts("at").notNull().defaultNow(),
}, (t) => [index("watch_hits_at").on(t.at), index("watch_hits_origin_at").on(t.origin, t.at)]);

/**
 * NOMAD Spatial (3D lab). The model file itself stays in the owner's browser (it can be big); the server keeps only
 * what is needed to talk about it: what is open, its real parts (names, sizes from the geometry), the commands the
 * brain sends to it, and the owner's spatial notes.
 */
export const spatialState = pgTable("spatial_state", {
  id: text("id").primaryKey(), // "owner": one lab per owner
  modelName: text("model_name"), fingerprint: text("fingerprint"), format: text("format"), units: text("units"),
  parts: jsonb("parts").$type<{ name: string; size: [number, number, number]; material?: string }[]>().notNull().default([]),
  selected: text("selected"), exploded: real("exploded").notNull().default(0), source: text("source"),
  // what the screen shows beyond the list of parts: hidden ones, opacities, camera, mechanism, the outer shell, the conversation
  scene: jsonb("scene").$type<Record<string, unknown>>(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});
export const spatialCommands = pgTable("spatial_commands", {
  id: id(), command: jsonb("command").$type<{ action: string; part?: string; parts?: string[]; value?: number; delta?: number; text?: string }>().notNull(),
  status: text("status").notNull().default("pending"), // pending | done | failed
  result: text("result"), createdBy: text("created_by").notNull(), createdAt: createdAt(), doneAt: ts("done_at"),
}, (t) => [index("spatial_commands_status").on(t.status, t.createdAt)]);
/**
 * A 3D presentation directed by the brain: scene + script, while it lasts. Temporary by design: the row is deleted
 * when the presentation ends (and by the upkeep after 6 h). Models stay on the devices, in memory; nothing else is kept.
 * The leader is the device that narrates (the one in the call); the others follow its step and camera.
 */
export const spatialPresentations = pgTable("spatial_presentations", {
  id: id(), title: text("title").notNull(),
  scene: jsonb("scene").$type<Record<string, unknown>>().notNull(), script: jsonb("script").$type<unknown[]>().notNull(),
  status: text("status").notNull().default("loading"), // loading | playing | paused | ended | failed
  step: integer("step").notNull().default(0), revision: integer("revision").notNull().default(1),
  leader: text("leader"), leaderInCall: boolean("leader_in_call").notNull().default(false), leaderSeenAt: ts("leader_seen_at"),
  camera: jsonb("camera").$type<Record<string, number | string>>(), problem: text("problem"),
  // what the brain or the owner asked the narrating device to do next (pause, resume, go to a step…), applied once by seq
  control: jsonb("control").$type<{ seq: number; action: string; step?: number }>().notNull().default({ seq: 0, action: "start" }),
  // interactive engineering: the scene state every device renders, its undo/redo history, the narrating device's
  // confirmation of what it really shows, the model's assembly tree, and pending measurements
  view: jsonb("view").$type<Record<string, unknown>>(), viewRev: integer("view_rev").notNull().default(0),
  history: jsonb("history").$type<{ past: unknown[]; future: unknown[] }>().notNull().default({ past: [], future: [] }),
  viewAck: jsonb("view_ack").$type<{ rev: number; device: string; at: string; report: Record<string, unknown> }>(),
  tree: jsonb("tree").$type<unknown[]>(), asks: jsonb("asks").$type<unknown[]>().notNull().default([]),
  requestId: uuid("request_id"), createdBy: text("created_by").notNull(), createdAt: createdAt(), updatedAt: ts("updated_at").notNull().defaultNow(),
});
export const spatialNotes = pgTable("spatial_notes", {
  id: id(), fingerprint: text("fingerprint").notNull(), part: text("part").notNull(),
  point: jsonb("point").$type<[number, number, number]>().notNull(), text: text("text").notNull(), createdAt: createdAt(),
}, (t) => [index("spatial_notes_fp").on(t.fingerprint)]);

/**
 * NOMAD Desktop: the owner's Mac, paired from the native NOMAD app. The device secret is sealed in settings
 * (secret:desktop:<id>), never here. Commands are signed with it; the Mac signs its answers with it.
 */
export const desktopDevices = pgTable("desktop_devices", {
  id: id(), name: text("name").notNull(), info: jsonb("info").$type<Record<string, unknown>>().notNull().default({}),
  permissions: jsonb("permissions").$type<Record<string, boolean>>().notNull().default({}),
  pausedAt: ts("paused_at"), lastSeenAt: ts("last_seen_at"), revokedAt: ts("revoked_at"), createdAt: createdAt(),
});
export const desktopCommands = pgTable("desktop_commands", {
  id: id(), deviceId: uuid("device_id").notNull(), action: text("action").notNull(), category: text("category").notNull(),
  args: jsonb("args").$type<Record<string, unknown>>().notNull().default({}),
  status: text("status").notNull(), // approval | pending | sent | done | failed | expired | cancelled
  approvalId: uuid("approval_id"), requestId: uuid("request_id"),
  result: text("result"), data: text("data"), fileId: uuid("file_id"),
  createdBy: text("created_by").notNull(), createdAt: createdAt(), expiresAt: ts("expires_at").notNull(), sentAt: ts("sent_at"), doneAt: ts("done_at"),
}, (t) => [index("desktop_commands_status").on(t.status, t.createdAt), index("desktop_commands_approval").on(t.approvalId)]);

/** Addresses proven to be the owner on a channel (paired with a one-time code shown in the logged-in app). */
export const ownerChannels = pgTable("owner_channels", {
  id: id(), channel: text("channel").notNull(), address: text("address").notNull(), label: text("label").notNull().default(""),
  relayAgent: text("relay_agent").notNull(), verifiedAt: ts("verified_at").notNull().defaultNow(), lastUsedAt: ts("last_used_at"),
  // the owner's standing authorization for this pairing: answers, results, links and notices to HIM on this chat go
  // straight, with no internal approval. Never covers other people. Revoked in the app (directRevokedAt).
  directDelivery: boolean("direct_delivery").notNull().default(true), directRevokedAt: ts("direct_revoked_at"),
}, (t) => [uniqueIndex("owner_channel_unique").on(t.channel, t.address)]);
export const channelPairings = pgTable("channel_pairings", {
  id: id(), codeHash: text("code_hash").notNull().unique(), channel: text("channel").notNull(), expiresAt: ts("expires_at").notNull(), usedAt: ts("used_at"), createdAt: createdAt(),
});

/** The owner's Obsidian vault, mirrored from its Git repository. The vault stays the source of truth. */
export const obsidianNotes = pgTable("obsidian_notes", {
  path: text("path").primaryKey(), title: text("title").notNull(), sha: text("sha").notNull(), content: text("content").notNull(),
  links: jsonb("links").$type<string[]>().notNull().default([]), tags: jsonb("tags").$type<string[]>().notNull().default([]),
  updatedAt: ts("updated_at").notNull().defaultNow(),
}, (t) => [index("obsidian_title_idx").on(t.title)]);

/** Sync bookkeeping: last run, memories already written to the vault. */
export const obsidianSync = pgTable("obsidian_sync", {
  id: text("id").primaryKey(), lastRunAt: ts("last_run_at"), lastOkAt: ts("last_ok_at"), lastError: text("last_error"), notes: integer("notes").notNull().default(0),
  exported: jsonb("exported").$type<string[]>().notNull().default([]),
});

/** MCP Events: a client (ChatGPT Work chat or a dot) asked to be told when something happens. */
export const eventSubscriptions = pgTable("event_subscriptions", {
  id: text("id").primaryKey(), agentSlug: text("agent_slug").notNull(), name: text("name").notNull(),
  arguments: jsonb("arguments").$type<Record<string, unknown>>().notNull().default({}), argsKey: text("args_key").notNull(),
  url: text("url").notNull(), secret: text("secret").notNull(),
  refreshBefore: ts("refresh_before"), failures: integer("failures").notNull().default(0), lastDeliveryAt: ts("last_delivery_at"), lastError: text("last_error"),
  createdAt: createdAt(), updatedAt: ts("updated_at").notNull().defaultNow(),
}, (t) => [uniqueIndex("event_sub_unique").on(t.agentSlug, t.name, t.argsKey, t.url)]);

/** Outbox: every delivery is stored first, then sent; failures are retried with the same eventId. */
export const eventDeliveries = pgTable("event_deliveries", {
  id: id(), subscriptionId: text("subscription_id").notNull().references(() => eventSubscriptions.id, { onDelete: "cascade" }),
  eventId: text("event_id").notNull(), body: text("body").notNull(), attempts: integer("attempts").notNull().default(0),
  status: text("status").notNull().default("pending"), // pending | delivered | dead
  nextAttemptAt: ts("next_attempt_at").notNull().defaultNow(), lastError: text("last_error"), createdAt: createdAt(), deliveredAt: ts("delivered_at"),
}, (t) => [index("event_deliveries_due").on(t.status, t.nextAttemptAt), uniqueIndex("event_deliveries_once").on(t.subscriptionId, t.eventId)]);

/** One row per engine process (the worker on the owner's machine): proof that something can act right now. */
export const runtime = pgTable("runtime", {
  id: text("id").primaryKey(), lastSeenAt: ts("last_seen_at").notNull().defaultNow(), brain: text("brain").notNull().default(""),
  brainOk: boolean("brain_ok").notNull().default(false), brainDetail: text("brain_detail").notNull().default(""),
  workspaces: jsonb("workspaces").$type<string[]>().notNull().default([]),
  // set while the engine rests so the database can sleep: when it will look again
  nextCheckAt: ts("next_check_at"),
  // written by the engine: process, version, wake signal, last errors (never secrets)
  control: jsonb("control").$type<EngineControl>().notNull().default({}),
  // written by the owner from the app: restart, connection test, start with the Mac
  commands: jsonb("commands").$type<EngineCommands>().notNull().default({}),
});
export type EngineControl = { pid?: number; startedAt?: string; version?: string; node?: string; wakeSignal?: boolean; wakeCheckedAt?: string; wakeError?: string | null;
  autoStart?: boolean | null; autoStartDetail?: string; logBytes?: number; lastError?: string | null; lastErrorAt?: string | null; resumedAt?: string | null; testedAt?: string | null; testDetail?: string };
export type EngineCommands = { restartAt?: string; testAt?: string; autoStart?: boolean; autoStartAt?: string };

/** Passkeys (Touch ID, Face ID, Windows Hello): the device's own biometrics unlock a key that never leaves it. */
export const passkeys = pgTable("passkeys", {
  id: id(), userId: uuid("user_id").notNull(), credentialId: text("credential_id").notNull().unique(), publicKey: text("public_key").notNull(),
  counter: integer("counter").notNull().default(0), transports: jsonb("transports").$type<string[]>().notNull().default([]),
  name: text("name").notNull().default(""), createdAt: createdAt(), lastUsedAt: ts("last_used_at"),
});
/** One-time WebAuthn challenges: used once, valid for 5 minutes. */
export const webauthnChallenges = pgTable("webauthn_challenges", {
  id: id(), challenge: text("challenge").notNull(), userId: uuid("user_id"), kind: text("kind").notNull(), expiresAt: ts("expires_at").notNull(), createdAt: createdAt(),
});

/**
 * Starting a cloud agent for one task through its official trigger (Claude Code scheduled task, API trigger).
 * One row per task (idempotent): queued → firing → fired → (started → claimed → delivered), or retry / failed.
 * The trigger only starts the session; the task itself travels through the MCP (claim_task, submit_result).
 */
export const agentDispatches = pgTable("agent_dispatches", {
  id: id(),
  taskId: uuid("task_id").notNull().references(() => tasks.id),
  agent: text("agent").notNull(),
  status: text("status").notNull().default("queued"), // queued | firing | fired | retry | failed | delivered
  attempts: integer("attempts").notNull().default(0),
  nextAttemptAt: ts("next_attempt_at"),
  httpStatus: integer("http_status"),
  error: text("error"),
  sessionId: text("session_id"),
  sessionUrl: text("session_url"),
  firedAt: ts("fired_at"),
  startedAt: ts("started_at"), // first MCP call by the agent after the trigger: the session is really running
  claimedAt: ts("claimed_at"),
  deliveredAt: ts("delivered_at"),
  createdAt: createdAt(),
  updatedAt: ts("updated_at"),
}, (t) => [uniqueIndex("agent_dispatches_task").on(t.taskId), index("agent_dispatches_status").on(t.status, t.nextAttemptAt)]);

/**
 * NOMAD Cloud Computer: one virtual computer (a provider's sandbox, E2B first) per session, owned by the owner and
 * started for one agent, goal and optional task. Only state and metadata live here: the screen goes straight from
 * the provider to the owner's browser, never through the server or this table.
 */
export const computerSessions = pgTable("computer_sessions", {
  id: id(),
  provider: text("provider").notNull(),
  externalId: text("external_id"),
  status: text("status").notNull().default("starting"), // starting | running | owner | ended | failed
  goal: text("goal").notNull(),
  agent: text("agent").notNull(),
  taskId: uuid("task_id"),
  requestId: uuid("request_id"),
  activity: text("activity").notNull().default(""),
  actions: integer("actions").notNull().default(0),
  access: jsonb("access"), // sealed provider access kept with the session (Vercel: sandbox address and screen-relay token)
  streamKey: jsonb("stream_key"), // sealed live-view password, only while someone watches (E2B)
  streamHost: text("stream_host"),
  pendingAction: jsonb("pending_action"), // a sensitive action waiting for the owner's yes: {hash, approvalId, action}
  lastActionAt: ts("last_action_at"),
  lastViewedAt: ts("last_viewed_at"),
  expiresAt: ts("expires_at").notNull(),
  endedAt: ts("ended_at"),
  endReason: text("end_reason"),
  error: text("error"),
  cpuMs: integer("cpu_ms").notNull().default(0), // provider-reported Active CPU (Vercel)
  egressBytes: bigint("egress_bytes", { mode: "number" }).notNull().default(0), // provider-reported data transfer (Vercel)
  usageAt: ts("usage_at"), // final usage read after the end
  createdAt: createdAt(),
  updatedAt: ts("updated_at"),
}, (t) => [index("computer_sessions_status").on(t.status, t.expiresAt), index("computer_sessions_provider").on(t.provider, t.createdAt)]);
