import { events, type Db } from "@nomad/database";
import type { LLM, StructuredRequest } from "./llm";

type Brain = LLM & { health(): Promise<{ available: boolean; detail: string }> };

/** "try again at 8:35 AM" → that moment (today or tomorrow, local time). */
export function retryAt(message: string, now = new Date()) {
  const m = message.match(/try again (?:at|after)\s+(\d{1,2}):(\d{2})\s*(AM|PM)?/i) ?? message.match(/tente novamente (?:às|as)\s+(\d{1,2}):(\d{2})/i);
  if (!m) return null;
  let h = +m[1]!;
  if (m[3]) h = (h % 12) + (/pm/i.test(m[3]) ? 12 : 0);
  const at = new Date(now); at.setHours(h, +m[2]!, 0, 0);
  if (at <= now) at.setDate(at.getDate() + 1);
  return at;
}
const isLimit = (m: string) => /usage limit|rate limit|quota|too many requests|limite de uso|429/i.test(m);

/**
 * GPT stays the main brain. When it fails (usage limit, logged out, timeout) the same request goes to the backup,
 * and the reply says so: the switch is never silent. After a usage limit GPT is skipped until it resets.
 */
export class FallbackBrain implements LLM {
  private pausedUntil = 0;
  private note = "";
  constructor(private db: Db, private primary: Brain, private backup: Brain, private names = ["GPT", "Claude"]) {}

  takeNote() { const n = this.note; this.note = ""; return n; }
  status() { return this.pausedUntil > Date.now() ? `${this.names[0]} pausado até ${new Date(this.pausedUntil).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}; usando ${this.names[1]}` : ""; }

  async health() {
    const [a, b] = await Promise.all([this.primary.health(), this.backup.health()]);
    if (a.available && !this.status()) return { available: true, detail: b.available ? `${this.names[0]} pronto; ${this.names[1]} de reserva` : a.detail };
    if (b.available) return { available: true, detail: this.status() || `${this.names[0]} indisponível (${a.detail.slice(0, 120)}); usando ${this.names[1]}` };
    return { available: false, detail: `${this.names[0]}: ${a.detail}; ${this.names[1]}: ${b.detail}` };
  }

  async structured<T>(r: StructuredRequest<T>): Promise<T> {
    let why = this.status();
    if (!why) {
      try { return await this.primary.structured(r); }
      catch (e) {
        const msg = (e as Error).message;
        if ((e as Error).name === "ZodError" || e instanceof SyntaxError) why = `${this.names[0]} respondeu fora do formato`;
        else if (isLimit(msg)) {
          this.pausedUntil = (retryAt(msg)?.getTime() ?? Date.now() + 30 * 60_000);
          why = `${this.names[0]} atingiu o limite de uso da assinatura`;
        } else why = `${this.names[0]} falhou (${msg.slice(0, 160)})`;
      }
    }
    await this.db.insert(events).values({ type: "brain.fallback", actor: "nomad-core", payload: { reason: why, to: this.names[1] } }).catch(() => {});
    const value = await this.backup.structured(r);
    this.note = `Respondido pelo ${this.names[1]}: ${why}.`;
    return value;
  }
}
