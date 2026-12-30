/**
 * The owner approving or refusing in plain words, the same everywhere (chat, call, WhatsApp).
 * The decision itself is always recorded by the server for the owner, never by an agent.
 * - One clear target (the only pending one, "a segunda", or its code) + a clear yes: decided at once.
 * - Several pending and no target: asks which one. "Todas": read back and waits for "confirmo".
 * - Questions and long sentences are never commands; soft phrases ("pode enviar") only count when short.
 */
export type Pending = { id: string; summary: string; createdAt: string | Date };
export type Held = { ids: string[]; at: number } | null;
export type Outcome =
  | { kind: "none" } // not a decision: goes to the brain as a normal message
  | { kind: "say"; text: string; hold?: Held }
  | { kind: "decide"; ids: string[]; approve: boolean; text: string };

const norm = (t: string) => t.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[.!,;:]+/g, " ").replace(/\s+/g, " ").trim();
const STRONG_YES = /\b(aprova|aprovar|aprovo|aprove|aprovado|aprovada|autoriza|autorizar|autorizo|autorizado|libera|liberar|libero|liberado)\b/;
const SOFT_YES = /^(sim )?(pode|podes) (executar|enviar|mandar|publicar|fazer|seguir|prosseguir|continuar|subir|rodar)\b|^(ta|esta) (aprovado|liberado|autorizado)\b|^sim pode\b|^(manda|envia|publica) (ai|bala|ver)\b/;
const NO = /\b(recusa|recusar|recuso|recuse|rejeita|rejeitar|rejeito|nega|negar|nego|reprova|reprovar)\b|\bnao (aprova|aprove|aprovo|autoriza|autorizo|libera|pode|envia|manda|publica|executa|faz)\b|^cancela( isso| essa| esse| tudo)?$/;
const CONFIRM = /^(sim )?(confirmo|confirma|confirmado|pode confirmar|confirmar)\b/;
const ORD: [RegExp, number][] = [[/\b(primeira|primeiro|1)\b/, 0], [/\b(segunda|segundo|2)\b/, 1], [/\b(terceira|terceiro|3)\b/, 2], [/\b(quarta|quarto|4)\b/, 3]];
const short = (t: string, n = 110) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);
export const HOLD_MS = 45_000;
/** A short code per approval, shown with it ("aprovo 7F3A"), so a reply points at exactly one operation. */
export const approvalCode = (id: string) => id.replace(/-/g, "").slice(0, 4).toUpperCase();

export function approvalIntent(raw: string, pending: Pending[], held: Held, now = Date.now()): Outcome {
  const t = norm(raw);
  const words = t ? t.split(" ").length : 0;
  if (!t || raw.includes("?") || words > 14) return { kind: "none" };
  const list = [...pending].sort((a, b) => +new Date(a.createdAt) - +new Date(b.createdAt));
  const live = held && now - held.at < HOLD_MS ? held : null;
  const coded = list.filter((p) => new RegExp(`\\b${approvalCode(p.id).toLowerCase()}\\b`).test(t));

  if (live) {
    if (CONFIRM.test(t)) {
      const ids = live.ids.filter((id) => list.some((p) => p.id === id));
      if (!ids.length) return { kind: "say", text: "Essa aprovação não está mais pendente.", hold: null };
      return { kind: "decide", ids, approve: true, text: ids.length === 1 ? "Aprovado." : `Aprovei as ${ids.length}.` };
    }
    if (!STRONG_YES.test(t) && !SOFT_YES.test(t) && !NO.test(t)) return { kind: "say", text: "Certo, não aprovei nada.", hold: null };
  } else if (CONFIRM.test(t) && !coded.length) {
    return { kind: "none" };
  }

  const no = NO.test(t);
  const strong = !no && STRONG_YES.test(t);
  // "pode enviar" is a decision only as a short reply, or with the code; "pode fazer um site pra loja" is a request
  const soft = !no && !strong && (SOFT_YES.test(t) || (CONFIRM.test(t) && coded.length > 0)) && (words <= 5 || coded.length > 0);
  if (!no && !strong && !soft) return { kind: "none" };
  if (!list.length) return strong || no ? { kind: "say", text: "Não tem nada esperando aprovação agora.", hold: null } : { kind: "none" };

  const all = /\b(todas|todos|tudo)\b/.test(t) && !/^cancela/.test(t);
  const ord = ORD.find(([r]) => r.test(t))?.[1] ?? (/\bultim[ao]\b/.test(t) ? list.length - 1 : undefined);
  let chosen: Pending[];
  if (coded.length) chosen = coded;
  else if (all) chosen = list;
  else if (ord !== undefined) { const p = list[ord]; if (!p) return { kind: "say", text: `Só tem ${list.length} ${list.length === 1 ? "aprovação" : "aprovações"} pendentes.`, hold: null }; chosen = [p]; }
  else if (list.length === 1) chosen = list;
  else {
    const read = list.slice(0, 3).map((p, i) => `${i + 1} (${approvalCode(p.id)}): ${short(p.summary, 80)}`).join(". ");
    return { kind: "say", text: `Tem ${list.length} aprovações pendentes. ${read}. Diga qual, por exemplo "${no ? "recusa" : "aprova"} a primeira" ou o código.`, hold: null };
  }
  const ids = chosen.map((p) => p.id);
  if (no) return { kind: "decide", ids, approve: false, text: chosen.length === 1 ? `Recusado: ${short(chosen[0]!.summary)}.` : `Recusei as ${chosen.length}.` };
  // many at once is the one case read back first
  if (all && chosen.length > 1) return { kind: "say", text: `Vou aprovar as ${chosen.length} aprovações pendentes. Para confirmar, diga "confirmo".`, hold: { ids, at: now } };
  return { kind: "decide", ids, approve: true, text: chosen.length === 1 ? `Aprovado: ${short(chosen[0]!.summary)}.` : `Aprovei as ${chosen.length}.` };
}
