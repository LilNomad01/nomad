#!/usr/bin/env node
// TEST DOUBLE for the `claude` binary. It really runs as a subprocess and reads the real workspace,
// but there is no model behind it. It proves the plumbing, not Claude Code.
import { readFileSync } from "node:fs";
const argv = process.argv.slice(2);
if (argv[0] === "auth") { console.log('{"loggedIn":true}'); process.exit(0); }
let prompt = "";
for await (const c of process.stdin) prompt += c;
if (prompt.includes("FALHAR")) { console.log(JSON.stringify({ is_error: true, result: "falha simulada" })); process.exit(1); }
if (prompt.includes("DEMORAR")) await new Promise((r) => setTimeout(r, 60_000));
const file = readFileSync("dados.txt", "utf8").trim();
console.log(JSON.stringify({ is_error: false, result: `Conteúdo lido: ${file}. Env vazou: ${Boolean(process.env.DATABASE_URL || process.env.OPENAI_API_KEY)}`,
  total_cost_usd: 0.01, usage: { input_tokens: 100, output_tokens: 20 }, modelUsage: { "modelo-falso": {} } }));
