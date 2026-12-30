import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { usageRecords, type Db } from "@nomad/database";
import { assertBudget } from "@nomad/security";
import { exec, probe } from "@nomad/connectors";
import type { LLM, StructuredRequest } from "./llm";

/**
 * Everything a brain run must not be able to do: it only reads the prompt and answers in a fixed shape.
 * With no shell and no tools, text smuggled in by an agent cannot make it read files or reach the network.
 */
const OFF = ["shell_tool", "unified_exec", "view_image", "apps", "plugins", "browser_use", "computer_use", "image_generation", "multi_agent"];

/** GPT through Codex signed in with the owner's ChatGPT account (official non-interactive mode). No API key. */
export class CodexBrain implements LLM {
  constructor(private db: Db, private bin = process.env.NOMAD_CODEX_BIN || "codex", private model = process.env.NOMAD_BRAIN_MODEL || "", private timeoutMs = 120_000, private effort = process.env.NOMAD_BRAIN_EFFORT || "low") {}

  async health() {
    const r = await probe(this.bin, ["login", "status"]);
    // an API-key login would bill per use, which the owner ruled out
    if (r.available && /api key/i.test(r.detail)) return { available: false, detail: "O Codex está logado com chave de API. Rode `codex logout` e `codex login` com a conta ChatGPT." };
    return r;
  }

  // calls want speed over depth: "minimal" reasoning when the model accepts it, remembered off if it does not
  private voiceEffort = process.env.NOMAD_VOICE_EFFORT ?? "minimal";
  private voiceModel = process.env.NOMAD_VOICE_MODEL || "";

  private deepEffort = process.env.NOMAD_DEEP_EFFORT ?? "medium";
  args(dir: string, images: string[], voice = false, deep = false) {
    const effort = voice && this.voiceEffort ? this.voiceEffort : deep && this.deepEffort ? this.deepEffort : this.effort;
    const model = voice && this.voiceModel ? this.voiceModel : this.model;
    return ["exec", "--json", "--ephemeral", "--ignore-user-config", "--ignore-rules", "--skip-git-repo-check", "--sandbox", "read-only",
      ...OFF.flatMap((f) => ["--disable", f]), "--output-schema", join(dir, "schema.json"), ...(model ? ["-m", model] : []), ...(effort ? ["-c", `model_reasoning_effort="${effort}"`] : []),
      ...images.flatMap((i) => ["-i", i]), "-C", dir, "-"];
  }

  async structured<T>(r: StructuredRequest<T>): Promise<T> {
    await assertBudget(this.db, r.purpose ?? "conversation");
    const dir = mkdtempSync(join(tmpdir(), "nomad-brain-"));
    try {
      const { $schema: _, ...schema } = z.toJSONSchema(r.schema) as Record<string, unknown>;
      writeFileSync(join(dir, "schema.json"), JSON.stringify(schema));
      const images = (r.images ?? []).map((url, n) => {
        const m = url.match(/^data:image\/(png|jpeg|webp|gif);base64,(.+)$/s);
        if (!m) throw new Error("Imagem em formato não suportado.");
        const path = join(dir, `imagem-${n}.${m[1]}`);
        writeFileSync(path, Buffer.from(m[2]!, "base64"));
        return path;
      });
      // one call, with the depth the request needs: small talk and calls think less, strategy thinks more
      const voice = r.purpose === "voice" || r.depth === "quick";
      let run = await exec(this.bin, this.args(dir, images, voice, r.depth === "deep"), { cwd: dir, input: `${r.instructions}\n\n${r.input}`, signal: AbortSignal.timeout(this.timeoutMs) });
      // the account's model refused the fast settings: drop them for good and answer with the normal ones
      if (voice && run.code !== 0 && (this.voiceEffort || this.voiceModel) && /reasoning|effort|model|unsupported|not supported|invalid/i.test(run.stdout + run.stderr)) {
        console.error("[cérebro] ajustes rápidos de voz recusados; usando os normais:", (run.stderr || run.stdout).slice(-300));
        this.voiceEffort = ""; this.voiceModel = "";
        run = await exec(this.bin, this.args(dir, images, false), { cwd: dir, input: `${r.instructions}\n\n${r.input}`, signal: AbortSignal.timeout(this.timeoutMs) });
      }
      let text = "", failure = "", input = 0, cached = 0, output = 0;
      for (const line of run.stdout.split("\n")) {
        let e: any;
        try { e = JSON.parse(line); } catch { continue; }
        if (e.type === "item.completed" && e.item?.type === "agent_message") text = e.item.text;
        if (e.type === "turn.completed") { input += e.usage?.input_tokens ?? 0; cached += e.usage?.cached_input_tokens ?? 0; output += e.usage?.output_tokens ?? 0; }
        if (e.type === "turn.failed" || e.type === "error") failure = e.error?.message ?? e.message ?? "falha";
      }
      await this.db.insert(usageRecords).values({ category: "llm", provider: "openai", model: this.model || "codex (padrão da conta)", agent: "nomad-core", projectId: r.projectId ?? null, inputTokens: input, cachedTokens: cached, outputTokens: output, purpose: r.purpose ?? "conversation" });
      if (run.code !== 0 || !text) throw new Error(`O GPT (Codex) não respondeu: ${(failure || run.stderr || "sem saída").slice(0, 500)}`);
      return r.schema.parse(JSON.parse(text));
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
}
