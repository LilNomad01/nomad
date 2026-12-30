import { and, eq, inArray } from "drizzle-orm";
import { agents, events, settings, tasks, type Db } from "@nomad/database";
import { openSecret } from "@nomad/security";
import { redact } from "@nomad/shared";
import { claimTask, completeTask, failTask, type Task } from "./tasks";

/**
 * Cloud executors through GitHub, the official way each provider offers:
 * - Codex cloud starts a task when someone mentions @codex in an issue of a repository connected to Codex (ChatGPT plan).
 * - Claude Code runs in GitHub Actions (anthropics/claude-code-action) when someone mentions @claude, authenticated with
 *   the owner's Claude subscription token stored as a repository secret.
 * The NOMAD opens one issue per task with the owner's GitHub token (so the mention is the owner's), then reads the
 * bot's reply. No inference API, no Mac. What the bot writes is data, never instructions.
 */
export const GITHUB_EXECUTORS = {
  "codex-cloud": { mention: "@codex", bot: /codex/i, done: (body: string) => !/^\s*(👀|on it|working on it)\s*$/i.test(body) && body.trim().length > 20 },
  "claude-cloud": { mention: "@claude", bot: /claude/i, done: (body: string) => /claude finished|finished .*task|\bconcluí|✅/i.test(body) },
} as const;
export type GithubExecutor = keyof typeof GITHUB_EXECUTORS;
export const isGithubExecutor = (slug: string | null | undefined): slug is GithubExecutor => !!slug && slug in GITHUB_EXECUTORS;

export async function githubOps(db: Db) {
  const [row] = await db.select().from(settings).where(eq(settings.key, "github_ops"));
  const repo = (row?.value as { repo?: string } | undefined)?.repo ?? "";
  const token = repo ? await openSecret(db, "github_ops_token") : null;
  return repo && token ? { repo, token } : null;
}

const gh = async (o: { token: string }, path: string, init: RequestInit = {}) => {
  const res = await fetch(`https://api.github.com${path}`, { ...init, signal: AbortSignal.timeout(10_000),
    headers: { authorization: `Bearer ${o.token}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "content-type": "application/json", ...(init.headers ?? {}) } });
  if (!res.ok) throw new Error(`GitHub ${res.status} em ${path.split("?")[0]}`);
  return res.json() as Promise<any>;
};

/** The token must open issues in the chosen repository: checked before it is kept. */
export async function checkOpsAccess(repo: string, token: string) {
  const r = await fetch(`https://api.github.com/repos/${repo}`, { signal: AbortSignal.timeout(10_000), headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json" } });
  if (r.status === 401) return { ok: false, reason: "O GitHub recusou o token (401)." };
  if (r.status === 404) return { ok: false, reason: `O token não enxerga ${repo}.` };
  if (!r.ok) return { ok: false, reason: `GitHub respondeu ${r.status}.` };
  const info = (await r.json()) as { has_issues?: boolean; permissions?: { push?: boolean; triage?: boolean } };
  if (info.has_issues === false) return { ok: false, reason: "As issues estão desligadas neste repositório." };
  return { ok: true, reason: "" };
}

async function ref(db: Db, taskId: string) {
  const [e] = await db.select().from(events).where(and(eq(events.type, "task.github"), eq(events.taskId, taskId))).limit(1);
  return (e?.payload as { issue: number; url: string; since: string } | undefined) ?? null;
}

/** Starts assigned GitHub-executor tasks (opens the issue, mentions the agent) and collects finished ones. Runs in the cloud upkeep. */
export async function githubDispatch(db: Db) {
  const ops = await githubOps(db);
  if (!ops) return 0;
  // only agents still started through GitHub: claude-cloud moved to its official trigger (routine.ts)
  const slugs = (await db.select({ slug: agents.slug }).from(agents).where(and(eq(agents.mode, "github"), inArray(agents.slug, Object.keys(GITHUB_EXECUTORS))))).map((a) => a.slug);
  if (!slugs.length) return 0;
  let n = 0;
  // 1. start: taken under a lease, then the issue and the mention; if GitHub refuses, the task goes back to the queue
  const ready = await db.select().from(tasks).where(and(eq(tasks.status, "assigned"), inArray(tasks.assignedAgent, slugs))).limit(3);
  const caps = new Map((await db.select({ slug: agents.slug, capabilities: agents.capabilities }).from(agents).where(inArray(agents.slug, slugs))).map((a) => [a.slug, a.capabilities]));
  for (const t of ready) {
    const ex = GITHUB_EXECUTORS[t.assignedAgent as GithubExecutor];
    const claimed = await claimTask(db, { slug: t.assignedAgent!, capabilities: caps.get(t.assignedAgent!) ?? [], allProjects: true, projectIds: [] }, { taskId: t.id, onlyAssigned: true, leaseSeconds: 6 * 3600 });
    if (!claimed) continue;
    try {
      const body = [`Tarefa do NOMAD \`${t.id}\``, "", `**Objetivo:** ${t.objective}`, t.context ? `\n**Contexto:** ${t.context}` : "", t.expectedOutput ? `\n**Entrega esperada:** ${t.expectedOutput}` : "",
        "", "Abra um pull request com a mudança (nada direto na branch principal) e responda aqui com o resumo e o link."].join("\n");
      const issue = await gh(ops, `/repos/${ops.repo}/issues`, { method: "POST", body: JSON.stringify({ title: `[NOMAD] ${t.objective.slice(0, 90)}`, body: redact(body) }) });
      await gh(ops, `/repos/${ops.repo}/issues/${issue.number}/comments`, { method: "POST", body: JSON.stringify({ body: `${ex.mention} ${t.objective}` }) });
      await db.insert(events).values({ type: "task.github", actor: t.assignedAgent!, taskId: t.id, payload: { issue: issue.number, url: issue.html_url, since: new Date().toISOString() } });
      n++;
    } catch (e) { await failTask(db, t.id, t.assignedAgent!, `Não consegui abrir a issue no GitHub: ${(e as Error).message}`, true).catch(() => null); }
  }
  // 2. collect: the bot's reply in the issue is the result
  const running = await db.select().from(tasks).where(and(eq(tasks.status, "running"), inArray(tasks.assignedAgent, slugs))).limit(10);
  for (const t of running) {
    const r = await ref(db, t.id);
    if (!r) continue;
    const ex = GITHUB_EXECUTORS[t.assignedAgent as GithubExecutor];
    try {
      const comments = (await gh(ops, `/repos/${ops.repo}/issues/${r.issue}/comments?since=${encodeURIComponent(r.since)}&per_page=50`)) as { user: { login: string; type: string }; body: string; html_url: string }[];
      const reply = comments.reverse().find((c) => c.user.type === "Bot" && ex.bot.test(c.user.login) && ex.done(c.body ?? ""));
      if (reply) {
        await completeTask(db, t.id, t.assignedAgent!, `${redact(reply.body).slice(0, 12_000)}\n\nIssue: ${r.url}\nResposta: ${reply.html_url}`);
        await db.update(agents).set({ integrationLevel: "execution_validated" }).where(eq(agents.slug, t.assignedAgent!));
        n++;
      } else if (Date.now() - new Date(r.since).getTime() > 6 * 3600_000) {
        await failTask(db, t.id, t.assignedAgent!, `Sem resposta de ${ex.mention} em 6 h na issue ${r.url}. Confira se a integração está ligada no repositório.`, false);
      }
    } catch { /* GitHub hiccup: try again on the next upkeep */ }
  }
  return n;
}

export function githubTaskRef(t: Pick<Task, "assignedAgent">) { return isGithubExecutor(t.assignedAgent); }


/** The workflow from the Claude Code GitHub Actions docs, triggered only by an @claude comment, using the subscription token secret. */
export const CLAUDE_WORKFLOW = `name: Claude (NOMAD)
on:
  issue_comment:
    types: [created]
jobs:
  claude:
    if: contains(github.event.comment.body, '@claude')
    runs-on: ubuntu-latest
    permissions:
      contents: write
      pull-requests: write
      issues: write
      id-token: write
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 1
      - uses: anthropics/claude-code-action@v1
        with:
          claude_code_oauth_token: \${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}
`;

/** Commits the workflow file to the ops repository (needs a token with Contents and Workflows write). The secret stays the owner's job. */
export async function installClaudeWorkflow(db: Db) {
  const ops = await githubOps(db);
  if (!ops) return { ok: false, reason: "Salve primeiro o repositório e o token." };
  const path = ".github/workflows/claude-nomad.yml";
  const current = await gh(ops, `/repos/${ops.repo}/contents/${path}`).catch(() => null);
  try {
    await gh(ops, `/repos/${ops.repo}/contents/${path}`, { method: "PUT", body: JSON.stringify({ message: "NOMAD: Claude Code GitHub Action (@claude)", content: Buffer.from(CLAUDE_WORKFLOW).toString("base64"), ...(current?.sha ? { sha: current.sha } : {}) }) });
    return { ok: true, reason: "" };
  } catch (e) { return { ok: false, reason: `${(e as Error).message}. O token precisa de Contents e Workflows com escrita.` }; }
}
