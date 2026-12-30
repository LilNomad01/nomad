#!/usr/bin/env node
// TEST DOUBLE for the `codex` binary: records how it was called and answers in the --output-schema shape. No model.
import { readFileSync, writeFileSync } from "node:fs";
const argv = process.argv.slice(2);
if (argv[0] === "login") { console.log(process.env.HOME?.includes("apikey") ? "Logged in using an API key" : "Logged in using ChatGPT"); process.exit(0); }
let prompt = "";
for await (const c of process.stdin) prompt += c;
const schema = JSON.parse(readFileSync(argv[argv.indexOf("--output-schema") + 1], "utf8"));
writeFileSync(new URL("./.fake-codex-last.json", import.meta.url), JSON.stringify({ argv, schema, prompt, env: Object.keys(process.env) }));
console.log(JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: '{"ok":true}' } }));
console.log(JSON.stringify({ type: "turn.completed", usage: { input_tokens: 50, output_tokens: 5 } }));
