#!/usr/bin/env node
// TEST DOUBLE for `claude -p --json-schema`: checks the flags that keep the backup brain tool-less, answers in the schema shape.
const argv = process.argv.slice(2);
if (argv[0] === "auth") { console.log('{"loggedIn":true,"authMethod":"claude.ai"}'); process.exit(0); }
let prompt = ""; for await (const c of process.stdin) prompt += c;
const tools = argv[argv.indexOf("--tools") + 1];
const ok = argv.includes("--json-schema") && argv.includes("--restricted") && argv.includes("--strict-mcp-config") && tools === "";
console.log(JSON.stringify({ type: "result", is_error: !ok, result: ok ? "" : "flags", structured_output: { reply: `reserva:${prompt.includes("oi") ? "ok" : "?"}` }, usage: { input_tokens: 10, output_tokens: 2 }, modelUsage: { "claude-sonnet": {} } }));
