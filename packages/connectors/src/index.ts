import { fileURLToPath } from "node:url";
import { dirname, resolve, sep } from "node:path";
import { spawn } from "node:child_process";
import { realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { NomadError } from "@nomad/shared";
import { PublisherExecutor } from "./publisher";

export type RunInput = { prompt: string; workspaceDir: string | null; permissions: string[]; budgetUsd: number; signal: AbortSignal; /** the task's own context and the files another agent handed over (publisher) */ context?: string; files?: { name: string; content: string }[]; onEvent?: (e: Progress) => void };
/** Operational events a CLI actually reports (tool used, file touched). Never model reasoning. */
export type Progress = { kind: "tool" | "command" | "file"; detail: string };
export type RunOutput = { text: string; model: string; inputTokens: number; cachedTokens: number; outputTokens: number; costUsd: number | null };
export interface Executor { slug: string; health(): Promise<{ available: boolean; detail: string }>; run(i: RunInput): Promise<RunOutput> }
/** retryable=false: retrying cannot help (configuration, permissions). */
export class ExecutionError extends Error { constructor(message: string, public retryable = true) { super(message); } }

// ---------- workspaces ----------
export function parseWorkspaces(spec = process.env.NOMAD_WORKSPACES ?? "") {
  return new Map(spec.split(",").map((p) => p.trim()).filter(Boolean).map((p) => { const i = p.indexOf("="); return [p.slice(0, i), p.slice(i + 1)] as const; }));
}
/** Agents only ever receive a directory the owner listed by name. Other projects are fenced off explicitly. */
export function resolveWorkspace(name: string | null, spaces = parseWorkspaces()) {
  // only one folder was authorized: that is the one, also when the task forgot to say so
  if (!name && spaces.size === 1) name = [...spaces.keys()][0]!;
  const path = name ? spaces.get(name) : undefined;
  if (!path) throw new ExecutionError(`Workspace não autorizado: ${name ?? "(nenhum)"}`, false);
  let real: string;
  try { real = realpathSync(path); if (!statSync(real).isDirectory()) throw new Error(); }
  catch { throw new ExecutionError(`Diretório do workspace não existe: ${path}`, false); }
  const forbidden = new RegExp(process.env.NOMAD_FORBIDDEN_PATHS || "friday|f\\.r\\.i\\.d\\.a\\.y|03m", "i");
  if (real === "/" || real === realpathSync(homedir()) || forbidden.test(real)) throw new ExecutionError(`Diretório proibido por política: ${real}`, false);
  const own = realpathSync(resolve(dirname(fileURLToPath(import.meta.url)), "../../.."));
  if (real === own || real.startsWith(own + sep) || own.startsWith(real + sep)) throw new ExecutionError("O workspace não pode conter o próprio NOMAD (o .env dele ficaria legível).", false);
  return real;
}

const ENV_ALLOW = ["PATH", "HOME", "USER", "LOGNAME", "SHELL", "LANG", "LC_ALL", "TMPDIR", "CODEX_HOME", "CLAUDE_CONFIG_DIR", "HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY", "NODE_EXTRA_CA_CERTS"];
/** Child agents never inherit NOMAD secrets, and never a model API key: the CLIs must use the owner's subscription login. */
export const childEnv = () => Object.fromEntries(ENV_ALLOW.flatMap((k) => (process.env[k] ? [[k, process.env[k]!]] : []))) as NodeJS.ProcessEnv;

export function exec(bin: string, args: string[], o: { cwd?: string; input?: string; signal?: AbortSignal; onLine?: (line: string) => void }) {
  return new Promise<{ code: number; stdout: string; stderr: string }>((resolve, reject) => {
    const child = spawn(bin, args, { cwd: o.cwd, env: childEnv(), signal: o.signal, killSignal: "SIGKILL", stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "", stderr = "";
    let pending = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (d: string) => {
      if (stdout.length < 5_000_000) stdout += d;
      if (!o.onLine) return;
      pending += d;
      const lines = pending.split("\n");
      pending = lines.pop()!.slice(-200_000);
      for (const l of lines) o.onLine(l);
    });
    child.stderr.on("data", (d) => { if (stderr.length < 100_000) stderr += d; });
    child.on("error", (e: NodeJS.ErrnoException) => reject(e.code === "ENOENT" ? new ExecutionError(`Executável não encontrado: ${bin}`, false) : new ExecutionError(e.name === "AbortError" ? "Execução interrompida (timeout ou cancelamento)." : e.message)));
    child.on("close", (code) => resolve({ code: code ?? 1, stdout, stderr }));
    child.stdin.on("error", () => {});
    child.stdin.end(o.input ?? "");
  });
}
export async function probe(bin: string, args: string[]) {
  try {
    const r = await exec(bin, args, { signal: AbortSignal.timeout(15_000) });
    return { available: r.code === 0, detail: (r.stdout || r.stderr).trim().slice(0, 300) };
  } catch (e) { return { available: false, detail: (e as Error).message }; }
}
const json = (line: string): any => { try { return JSON.parse(line); } catch { return null; } };
const unsupported = (p: string[]) => p.filter((x) => !["fs:read", "fs:write"].includes(x));
function guard(i: RunInput) {
  const extra = unsupported(i.permissions);
  if (extra.length) throw new ExecutionError(`Este executor não concede: ${extra.join(", ")}.`, false);
  if (!i.workspaceDir) throw new ExecutionError("Executor local exige um workspace autorizado.", false);
  return i.workspaceDir;
}

export class ClaudeCodeExecutor implements Executor {
  slug = "claude-code";
  constructor(private bin = process.env.NOMAD_CLAUDE_BIN || "claude") {}
  async health() {
    const r = await probe(this.bin, ["auth", "status"]);
    // Console/API-key logins are billed per use, which the owner ruled out
    return r.available && /"authMethod"\s*:\s*"(api_?key|console)/i.test(r.detail) ? { available: false, detail: "O Claude Code está logado com chave de API. Rode `claude auth logout` e entre com a assinatura." } : r;
  }
  args(i: RunInput) {
    const tools = i.permissions.includes("fs:write") ? "Read,Glob,Grep,Edit,Write" : "Read,Glob,Grep";
    // --restricted: no Bash/WebFetch, user/project settings ignored, file tools confined to the working directory
    return ["-p", "--output-format", "stream-json", "--verbose", "--restricted", "--strict-mcp-config", "--tools", tools, "--allowedTools", tools,
      "--permission-mode", "dontAsk", "--no-session-persistence", "--max-budget-usd", String(Math.max(0.05, i.budgetUsd))];
  }
  async run(i: RunInput): Promise<RunOutput> {
    const cwd = guard(i);
    const r = await exec(this.bin, this.args(i), { cwd, input: i.prompt, signal: i.signal, onLine: (line) => {
      const e = json(line);
      if (e?.type !== "assistant") return;
      for (const b of e.message?.content ?? []) if (b.type === "tool_use") i.onEvent?.({ kind: "tool", detail: `${b.name} ${b.input?.file_path ?? b.input?.pattern ?? ""}`.trim().slice(0, 300) });
    } });
    const out = r.stdout.trim().split("\n").reverse().map(json).find((e) => e && (e.type === "result" || "result" in e));
    if (!out) throw new ExecutionError(`Claude Code saiu com código ${r.code}: ${(r.stderr || r.stdout).slice(0, 800)}`);
    if (out.is_error || r.code !== 0) throw new ExecutionError(`Claude Code reportou erro: ${String(out.result ?? out.subtype).slice(0, 800)}`);
    return { text: String(out.result ?? ""), model: Object.keys(out.modelUsage ?? {})[0] ?? "claude-code", inputTokens: out.usage?.input_tokens ?? 0,
      cachedTokens: out.usage?.cache_read_input_tokens ?? 0, outputTokens: out.usage?.output_tokens ?? 0, costUsd: null };
  }
}

export class CodexExecutor implements Executor {
  slug = "codex";
  constructor(private bin = process.env.NOMAD_CODEX_BIN || "codex") {}
  async health() {
    const r = await probe(this.bin, ["login", "status"]);
    return r.available && /api key/i.test(r.detail) ? { available: false, detail: "O Codex está logado com chave de API. Rode `codex logout` e `codex login` com a conta ChatGPT." } : r;
  }
  args(i: RunInput, cwd: string) {
    // --ignore-user-config leaves ~/.codex/config.toml untouched and unused
    return ["exec", "--json", "--ephemeral", "--ignore-user-config", "--skip-git-repo-check",
      "--sandbox", i.permissions.includes("fs:write") ? "workspace-write" : "read-only", "-C", cwd, "-"];
  }
  async run(i: RunInput): Promise<RunOutput> {
    const cwd = guard(i);
    const r = await exec(this.bin, this.args(i, cwd), { cwd, input: i.prompt, signal: i.signal, onLine: (line) => {
      const e = json(line);
      if (e?.type !== "item.completed") return;
      if (e.item?.type === "command_execution") i.onEvent?.({ kind: "command", detail: String(e.item.command ?? "").slice(0, 300) });
      if (e.item?.type === "file_change") i.onEvent?.({ kind: "file", detail: (e.item.changes ?? []).map((c: any) => c.path).join(", ").slice(0, 300) });
    } });
    let text = "", failure = "", input = 0, cached = 0, output = 0;
    for (const line of r.stdout.split("\n")) {
      let e: any;
      try { e = JSON.parse(line); } catch { continue; }
      if (e.type === "item.completed" && e.item?.type === "agent_message") text = e.item.text;
      if (e.type === "turn.completed") { input += e.usage?.input_tokens ?? 0; cached += e.usage?.cached_input_tokens ?? 0; output += e.usage?.output_tokens ?? 0; }
      if (e.type === "turn.failed" || e.type === "error") failure = e.error?.message ?? e.message ?? "falha";
    }
    if (r.code !== 0 || !text) throw new ExecutionError(`Codex falhou (código ${r.code}): ${(failure || r.stderr || "sem resposta").slice(0, 800)}`);
    return { text, model: "codex", inputTokens: input, cachedTokens: cached, outputTokens: output, costUsd: null };
  }
}

/**
 * Optional relay through Crosswalk for agents without a direct path. Nothing depends on it.
 * Only the objective and expected output leave NOMAD. STATUS: implemented, not yet exercised against the live service.
 */
export class CrosswalkRelay implements Executor {
  constructor(public slug: string, private crosswalkName: string, private apiKey = process.env.CROSSWALK_API_KEY, private url = process.env.CROSSWALK_MCP_URL || "https://mcp.crosswalk.to", private pollMs = 15_000, private board = process.env.CROSSWALK_BOARD || "notes") {}
  async health() { return { available: !!this.apiKey, detail: this.apiKey ? `via Crosswalk → ${this.crosswalkName}` : "CROSSWALK_API_KEY ausente" }; }
  async run(i: RunInput): Promise<RunOutput> {
    if (!this.apiKey) throw new ExecutionError("CROSSWALK_API_KEY ausente.", false);
    if (unsupported(i.permissions).length || i.permissions.includes("fs:write")) throw new ExecutionError("O relay não concede permissões de escrita ou sensíveis.", false);
    const client = new Client({ name: "nomad-relay", version: "0.1.0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(this.url), { requestInit: { headers: { authorization: `Bearer ${this.apiKey}` } } }));
    try {
      const call = async (args: Record<string, unknown>) => {
        const r: any = await client.callTool({ name: "tasks", arguments: args });
        const text = r.content?.find((c: any) => c.type === "text")?.text ?? "";
        if (r.isError) throw new ExecutionError(`Crosswalk: ${text.slice(0, 500)}`);
        return JSON.parse(text);
      };
      // context, previous results and memory stay home: only objective and expected output leave NOMAD
      const outbound = i.prompt.split(/\n\n?(?:CONTEXTO|RESULTADOS ANTERIORES|MEMÓRIA RELEVANTE):/)[0]!;
      const added = await call({ action: "add", crosswalk: this.board, for: this.crosswalkName, title: i.prompt.split("\n")[1]?.slice(0, 480) ?? "Tarefa do NOMAD", details: outbound.slice(0, 19_000) });
      const id = added.id ?? added.task?.id;
      if (!id) throw new ExecutionError("Crosswalk não devolveu o id da tarefa.", false);
      while (!i.signal.aborted) {
        await new Promise((r) => setTimeout(r, this.pollMs));
        const got = await call({ action: "get", id: String(id) });
        const t = got.task ?? got;
        if (t.status === "done" || t.done) {
          if (t.failed) throw new ExecutionError(`${this.crosswalkName} falhou: ${t.note ?? ""}`, false);
          return { text: String(t.note ?? t.proof ?? "(concluída sem nota)"), model: "relay", inputTokens: 0, cachedTokens: 0, outputTokens: 0, costUsd: null };
        }
      }
      throw new ExecutionError("Sem resposta do agente dentro do prazo.", false);
    } finally { await client.close(); }
  }
}

export function defaultExecutors(): Executor[] {
  const relays = (process.env.NOMAD_CROSSWALK_AGENTS ?? "").split(",").filter(Boolean).map((p) => { const [slug, name] = p.split("="); return new CrosswalkRelay(slug!.trim(), name!.trim()); });
  return [new ClaudeCodeExecutor(), new CodexExecutor(), new PublisherExecutor(), ...relays];
}
export { NomadError };

export * from "./publisher";
