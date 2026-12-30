import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { usageRecords, type Db } from "@nomad/database";
import { assertBudget } from "@nomad/security";
import { exec, probe } from "@nomad/connectors";
import type { LLM, StructuredRequest } from "./llm";

/** Backup brain: Claude Code signed in with the owner's Claude subscription. No API key, no tools, no MCP. */
export class ClaudeBrain implements LLM {
  constructor(private db: Db, private bin = process.env.NOMAD_CLAUDE_BIN || "claude", private model = process.env.NOMAD_FALLBACK_MODEL || "sonnet", private timeoutMs = 180_000) {}

  async health() {
    const r = await probe(this.bin, ["auth", "status"]);
    return r.available && /"authMethod"\s*:\s*"(api_?key|console)/i.test(r.detail) ? { available: false, detail: "Claude Code logado com chave de API." } : r;
  }

  args(schema: string, images: boolean, deep = false) {
    const tools = images ? "Read" : "";
    return ["-p", "--output-format", "json", "--json-schema", schema, "--restricted", "--strict-mcp-config", "--tools", tools, "--allowedTools", tools,
      "--permission-mode", "dontAsk", "--no-session-persistence", "--model", this.model, "--effort", deep ? "medium" : "low"];
  }

  async structured<T>(r: StructuredRequest<T>): Promise<T> {
    await assertBudget(this.db, r.purpose ?? "conversation");
    const dir = mkdtempSync(join(tmpdir(), "nomad-brain-"));
    try {
      const { $schema: _, ...schema } = z.toJSONSchema(r.schema) as Record<string, unknown>;
      const images = (r.images ?? []).map((url, n) => {
        const m = url.match(/^data:image\/(png|jpeg|webp|gif);base64,(.+)$/s);
        if (!m) throw new Error("Imagem em formato não suportado.");
        const name = `imagem-${n}.${m[1]}`;
        writeFileSync(join(dir, name), Buffer.from(m[2]!, "base64"));
        return name;
      });
      const extra = images.length ? `\n\nImagens anexadas nesta pasta: ${images.join(", ")}` : "";
      const run = await exec(this.bin, this.args(JSON.stringify(schema), images.length > 0, r.depth === "deep"), { cwd: dir, input: `${r.instructions}\n\n${r.input}${extra}`, signal: AbortSignal.timeout(this.timeoutMs) });
      let out: any = null;
      for (const line of run.stdout.trim().split("\n").reverse()) { try { out = JSON.parse(line); break; } catch {} }
      if (!out || out.is_error || run.code !== 0) throw new Error(`O Claude (reserva) não respondeu: ${String(out?.result ?? run.stderr ?? "sem saída").slice(0, 400)}`);
      await this.db.insert(usageRecords).values({ category: "llm", provider: "anthropic", model: Object.keys(out.modelUsage ?? {})[0] ?? this.model, agent: "nomad-core", projectId: r.projectId ?? null,
        inputTokens: out.usage?.input_tokens ?? 0, cachedTokens: out.usage?.cache_read_input_tokens ?? 0, outputTokens: out.usage?.output_tokens ?? 0, purpose: r.purpose ?? "conversation" });
      const value = out.structured_output ?? JSON.parse(String(out.result).replace(/^```(?:json)?\s*|\s*```$/g, ""));
      return r.schema.parse(value);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
}
