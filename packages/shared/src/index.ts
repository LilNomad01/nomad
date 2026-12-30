import { z } from "zod";

export const TASK_STATUSES = ["queued","assigned","running","waiting_approval","blocked","completed","failed","cancelled"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];
export const TERMINAL_STATUSES: TaskStatus[] = ["completed","failed","cancelled"];

export const INTEGRATION_LEVELS = [
  "not_configured","configured","authenticated","communication_validated",
  "execution_validated","auto_trigger_validated","blocked_external",
] as const;
export type IntegrationLevel = (typeof INTEGRATION_LEVELS)[number];

export const MEMORY_KINDS = ["personal","professional","project","operational","semantic","conversational"] as const;
export type MemoryKind = (typeof MEMORY_KINDS)[number];

/** Permissions a task execution may carry. */
export const TASK_PERMISSIONS = [
  "fs:read","fs:write","shell","network",
  "git:push","production","delete","send_external","publish","payment","sensitive_data",
  // a message to the owner HIMSELF on his paired chat (answer, link, report): not an outside send, no approval
  "notify_owner",
] as const;
export type TaskPermission = (typeof TASK_PERMISSIONS)[number];
/** Anything here needs a human approval before the task can run. */
export const SENSITIVE_PERMISSIONS: TaskPermission[] = ["fs:write","shell","network","git:push","production","delete","send_external","publish","payment","sensitive_data"];

export const taskInput = z.object({
  objective: z.string().min(3).max(8000),
  context: z.string().max(20000).default(""),
  assignedAgent: z.string().max(64).nullish(),
  requiredCapabilities: z.array(z.string().max(48)).max(12).default([]),
  priority: z.number().int().min(0).max(10).default(5),
  dependencies: z.array(z.uuid()).max(20).default([]),
  deadline: z.iso.datetime().nullish(),
  executionBudgetUsd: z.number().min(0).max(100).default(1),
  permissions: z.array(z.enum(TASK_PERMISSIONS)).max(11).default(["fs:read"]),
  expectedOutput: z.string().max(4000).default(""),
  parentTaskId: z.uuid().nullish(),
  correlationId: z.uuid().nullish(),
  projectId: z.uuid().nullish(),
  workspace: z.string().max(128).nullish(),
  idempotencyKey: z.string().max(200).nullish(),
  maxAttempts: z.number().int().min(1).max(5).default(3),
  timeoutSeconds: z.number().int().min(5).max(3600).default(600),
});
export type TaskInput = z.input<typeof taskInput>;

export class NomadError extends Error {
  constructor(public code: "forbidden"|"not_found"|"conflict"|"invalid"|"budget_exceeded"|"rate_limited"|"unauthorized"|"unavailable", message: string, public reason?: string) {
    super(message);
    this.name = "NomadError";
  }
}

const SECRET_PATTERNS = [
  /sk-[A-Za-z0-9_\-]{16,}/g, /nmd_[a-z]+_[A-Za-z0-9_\-]{20,}/g, /xi-[A-Za-z0-9]{20,}/g,
  /gh[pousr]_[A-Za-z0-9]{20,}/g, /Bearer\s+[A-Za-z0-9._\-]{16,}/gi, /postgres(ql)?:\/\/[^\s"']+/gi,
];
/** Removes credential-looking strings before anything is persisted or sent to a model. */
export function redact(text: string): string {
  return SECRET_PATTERNS.reduce((t, p) => t.replace(p, "[REDACTED]"), text);
}

export function env(name: string, fallback?: string): string {
  const v = process.env[name] ?? fallback;
  if (v === undefined || v === "") throw new NomadError("invalid", `Variável de ambiente obrigatória ausente: ${name}`);
  return v;
}
export const envNum = (name: string, fallback: number) => {
  const n = Number(process.env[name]);
  return process.env[name] && Number.isFinite(n) ? n : fallback;
};

/** Environment abilities an agent must have before it can be asked for a permission. */
export const ABILITIES = ["internet", "web", "authenticated-web", "code-execution", "files", "github", "vercel", "database", "audiovisual", "local-ops", "cloud-ops"] as const;
export type Ability = (typeof ABILITIES)[number];
export const ABILITY_LABEL: Record<Ability, string> = {
  internet: "Acesso à internet", web: "Navegação web", "authenticated-web": "Páginas com login", "code-execution": "Execução de código", files: "Arquivos",
  github: "GitHub", vercel: "Vercel", database: "Banco de dados", audiovisual: "Produção audiovisual", "local-ops": "Operações no Mac", "cloud-ops": "Operações na nuvem",
};
export const PERMISSION_ABILITY: Partial<Record<string, Ability>> = { network: "internet", shell: "code-execution", "git:push": "github", publish: "cloud-ops", production: "cloud-ops", "fs:read": "files", "fs:write": "files" };
/** Capabilities a task needs: what the plan asked for plus what its permissions imply (network → internet, ...). */
export const requiredFor = (capabilities: string[], permissions: string[]) =>
  [...new Set([...capabilities, ...permissions.map((p) => PERMISSION_ABILITY[p]).filter((a): a is Ability => !!a && a !== "files")])];
export * from "./approval-intent";
export * from "./tool-rules";
export * from "./spatial";
export * from "./desktop";
export * from "./desktop-intent";
export * from "./pilot";
export * from "./spatial-scene";
export * from "./spatial-library";
export * from "./spatial-library-parts";
export * from "./spatial-library-about";
export * from "./spatial-view";
export * from "./computer";
