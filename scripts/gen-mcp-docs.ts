import { writeFileSync } from "node:fs";
import { z } from "zod";
import { TOOL_CATALOG } from "../apps/mcp-server/src/tools";
const rows = TOOL_CATALOG.map((t) => {
  const s = z.toJSONSchema(t.input, { io: "input", unrepresentable: "any" }) as { properties?: Record<string, unknown>; required?: string[] };
  const params = Object.keys(s.properties ?? {}).map((k) => (s.required?.includes(k) ? `\`${k}\`` : `\`${k}?\``)).join(", ") || "nenhum";
  return `| \`${t.name}\` | \`${t.scope}\` | ${t.description} | ${params} |`;
});
writeFileSync("docs/FERRAMENTAS-MCP.md", `# Ferramentas do NOMAD MCP Server (${rows.length})\n\nGerado por \`pnpm tsx scripts/gen-mcp-docs.ts\`. Identidade vem sempre do token; \`?\` marca parâmetro opcional.\nErros voltam com \`isError\` e \`{error, message}\`: forbidden, not_found, conflict, invalid, rate_limited, budget_exceeded, internal. Erros de tarefa trazem também \`reason\`: task_not_found, wrong_identity, already_claimed, already_completed, cancelled, lease_expired, not_ready; repasse errado do dono traz use_create_request.\n\n| Ferramenta | Escopo | Função | Parâmetros |\n|---|---|---|---|\n${rows.join("\n")}\n`);
