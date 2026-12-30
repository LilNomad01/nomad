/**
 * Plain Portuguese → lab command, on the spot ("explode", "isola o bezel", "deixa a carcaça com 15%").
 * Anything this does not understand, or a part it cannot find, goes to the brain (GPT) with the real scene.
 */
import type { SpatialCommand } from "@nomad/shared";
import type { LabEngine } from "./engine";

const n = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[.!?,;]/g, "").replace(/\s+/g, " ").trim();
/** "NOMAD, isola…", "ei nomad isola…": the name said before a command is not part of it. */
const unwake = (t: string) => t
  .replace(/^((ei|oi|ok|ola|e ai) )?(nomad|nomade|no made)( por favor)? /, "")
  // "Espera, isola a outra engrenagem": the interjection that interrupts is not part of the command
  .replace(/^((espera|pera|perai|calma|olha|ah|hum|tipo|entao|e|agora|so|ok)( ai)? )+(?=\S+ )/, "")
  .replace(/^(por favor) /, "").replace(/ por favor$/, "");
const PCT = /(\d{1,3}(?:[.,]\d+)?) ?(%|por ?cento)/;
const pct = (m: string) => Math.min(100, Math.max(0, Number(m.replace(",", ".")))) / 100;
/** "essa peça", "isso", "ela": the part in focus (selected, or the last one talked about), resolved by the lab. */
export const CURRENT = "__atual__";
const THIS = "(essa|esta|essa peca|esta peca|isso|isto|ela|ele|essa ai|esse componente|este componente)";
const RULES: [RegExp, (m: RegExpMatchArray) => SpatialCommand][] = [
  // pointing words: "isole essa peça", "deixe o restante transparente", "exploda esse objeto", "remonte o objeto"
  [new RegExp(`^(isola|isole|isolar|mostra so|deixa so|deixe so) ${THIS}$`), () => ({ action: "isolate", part: CURRENT })],
  [new RegExp(`^(esconde|esconda|oculta|oculte|tira|tire) ${THIS}$`), () => ({ action: "hide", part: CURRENT })],
  [new RegExp(`^(seleciona|selecione|destaca|destaque) ${THIS}$`), () => ({ action: "select", part: CURRENT })],
  [new RegExp(`^(deixa|deixe|coloca|coloque|poe|ponha) (o )?(resto|restante|resto todo|restante todo|o resto|o restante)( (transparente|transparentes)|( (com|em|a|para|pra) ${PCT.source}( de opacidade)?))$`), (m) => ({ action: "opacity", all: true, except: [CURRENT], value: m[8] ? pct(m[8]) : 0.18 })],
  [/^(explod[ea]|exploda|explodam|abre|abra|separa|separe)( (esse|este|o) (objeto|modelo|motor|conjunto)| ele| isso)$/, () => ({ action: "explode", value: 1 })],
  [/^(remonte|remonta|monte|monta|junte|junta)( (esse|este|o) (objeto|modelo|motor|conjunto)| ele| isso| tudo)$/, () => ({ action: "restore" })],
  // relative: "explode um pouco mais", "separa mais", "junta um pouco"
  [/^(explod[ea]|explodir|separa|separar|abre|abrir|afasta)( as pecas)? (um pouco |bem |ainda )?mais( as pecas)?$|^mais explodid[oa]$/, () => ({ action: "explode", delta: 0.3 })],
  [/^(explod[ea]|separa|abre) (um pouco )?menos$|^(junta|aproxima) (um pouco|mais)( as pecas)?$/, () => ({ action: "explode", delta: -0.3 })],
  [/^(explod[ea]|explodir|abre|abrir|separa|separar|vista explodida)( (tudo|o modelo|as pecas))?$/, () => ({ action: "explode", value: 1 })],
  // "remonta tudo": together, visible and solid again
  [/^(remonta|remontar|reconstroi|volta a montar)( tudo| de novo| o modelo| tudo de novo)?$|^monta tudo( de novo)?$/, () => ({ action: "restore" })],
  [/^(junta|juntar|monta|montar|fecha|fechar|une|unir|volta(r)? ao normal)( (tudo|o modelo|as pecas))?$/, () => ({ action: "assemble" })],
  [/^(explod[ea]|abre) (pela )?metade$/, () => ({ action: "explode", value: 0.5 })],
  // opacity with a number: "deixa a carcaça com 15% de opacidade", "carcaça a 15 por cento", "opacidade da tampa em 30%"
  [new RegExp(`^(opacidade|transparencia) (de |do |da |dos |das )?(.+?) (em |a |para |pra )?${PCT.source}$`), (m) => ({ action: "opacity", part: m[3], value: pct(m[5]!) })],
  [new RegExp(`^(deixa |deixar |coloca |poe |bota )?(o |a |os |as )?(.+?) (com|em|a|para|pra) ${PCT.source}( de opacidade)?$`), (m) => ({ action: "opacity", part: m[3], value: pct(m[5]!) })],
  [/^(isola|isolar|so|mostra so|mostrar so|deixa so|deixa somente|mostra somente) (o |a |os |as )?(.+?)( visivel| visiveis)?$/, (m) => ({ action: "isolate", part: m[3] })],
  [/^(mostra|mostrar|exibe) tudo$|^mostrar todas as pecas$/, () => ({ action: "show_all" })],
  [/^(liga|ligar|roda|rodar|mostra|aciona|acionar) o mecanismo( funcionando| girando)?$|^(mostra|mostrar) (ele |o motor )?funcionando$/, () => ({ action: "mechanism", value: 1 })],
  [/^(para|parar|desliga|desligar) o mecanismo$|^para de girar$/, () => ({ action: "mechanism", value: 0 })],
  [/^(esconde|esconder|oculta|ocultar|tira|tirar) (o |a |os |as )?(.+)$/, (m) => ({ action: "hide", part: m[3] })],
  [/^(mostra|mostrar|exibe|volta) (o |a |os |as )?(.+)$/, (m) => ({ action: "show", part: m[3] })],
  [/^(deixa |deixar )?(o |a |os |as )?(.+?) (transparente|transparentes)$|^transparente (o |a )?(.+)$/, (m) => ({ action: "transparent", part: m[3] ?? m[6], value: 0.18 })],
  [/^(deixa |deixar )?(o |a |os |as )?(.+?) (opaco|opaca|opacos|opacas|solido|solida|solidos|solidas)$/, (m) => ({ action: "opaque", part: m[3] })],
  [/^(seleciona|selecionar|marca|destaca) (o |a )?(.+)$/, (m) => ({ action: "select", part: m[3] })],
  [/^(foca|focar|aproxima|zoom) (no |na |em )(.+)$/, (m) => ({ action: "focus", part: m[3] })],
  [/^(mede|medir|medidas|medida|tamanho|dimensoes)( (d[oa]s? |de |o |a )?(.+))?$/, (m) => ({ action: "measure", part: m[4] && !/^(modelo|tudo|todo|inteiro|isso)$/.test(m[4]) ? m[4] : undefined })],
  [/^(gira|girar|roda|rodar)( (para a )?(direita|esquerda))?( (\d+) ?(graus)?)?$/, (m) => ({ action: "rotate", value: (m[4] === "esquerda" ? -1 : 1) * Number(m[6] ?? 45) })],
  [/^(aproxima|aproximar|mais perto|zoom in)$/, () => ({ action: "zoom", value: 1.5 })],
  [/^(afasta|afastar|mais longe|zoom out)$/, () => ({ action: "zoom", value: 0.67 })],
  [/^(reseta|resetar|reinicia|recomeca|volta tudo)$/, () => ({ action: "reset" })],
  [/^(me )?(explica|explicar|fala sobre|conta sobre|o que e)(?: (?:o|a|os|as|isso|isto|esse|essa|este|esta|esses|essas))?(?: (.+))?$/, (m) => ({ action: "explain", part: m[3] })],
];
export function parseLocal(text: string): SpatialCommand | null {
  const t = unwake(n(text));
  for (const [re, make] of RULES) { const m = t.match(re); if (m) return make(m); }
  return null;
}

/** Runs one command on the lab. Says plainly when a part does not exist in the file (nothing is invented). */
export function runCommand(e: LabEngine, c: SpatialCommand, ctx: { speeds?: Record<string, number> } = {}): { ok: boolean; text: string } {
  if (!e.hasModel) return { ok: false, text: "Nenhum modelo aberto no laboratório." };
  const miss = (q?: string) => ({ ok: false, text: `Não há peça "${q ?? ""}" neste modelo. Peças: ${e.partList.slice(0, 12).map((p) => p.name).join(", ")}${e.partList.length > 12 ? "…" : ""}.` });
  const need = (q?: string) => (q ? e.find(q)?.name : undefined);
  // one name, several names, a shared word or a layer ("carcaça", "mecanismo interno")
  const many = (): string[] => [...new Set([...(c.parts ?? []).flatMap((x) => e.findAll(x)), ...e.findAll(c.part)])];
  const list = (xs: string[]) => (xs.length > 3 ? `${xs.length} peças` : xs.join(", "));
  switch (c.action) {
    case "explode": {
      if (e.partList.length < 2) return { ok: false, text: "Este modelo tem uma peça só: não há o que separar." };
      if (c.delta != null) {
        // past fully exploded, "more" spreads the parts further apart (up to 2.2x); "less" brings them back first
        if (c.delta > 0 && e.explodeTarget > 0.98) { const f = e.spreadTo(e.spreadFactor + c.delta * 1.2); return { ok: true, text: `Separei mais (${f.toFixed(1)}x).` }; }
        if (c.delta < 0 && e.spreadFactor > 1.01) { const f = e.spreadTo(Math.max(1, e.spreadFactor + c.delta * 1.2)); return { ok: true, text: `Aproximei as peças (${f.toFixed(1)}x).` }; }
        const to = Math.round(Math.min(1, Math.max(0, e.explodeTarget + c.delta)) * 100) / 100; e.explode(to);
        return { ok: true, text: to < 0.01 ? "Montado de novo." : `Vista explodida a ${Math.round(to * 100)}%.` };
      }
      e.explode(c.value ?? 1); return { ok: true, text: c.value != null && c.value < 1 ? `Vista explodida a ${Math.round(c.value * 100)}%.` : "Vista explodida." };
    }
    case "assemble": e.explode(0); return { ok: true, text: "Montado de novo." };
    case "restore": e.restoreAll(); return { ok: true, text: "Remontei tudo: todas as peças no lugar, visíveis e sólidas." };
    case "isolate": { const xs = many(); if (!xs.length) return miss(c.part ?? c.parts?.join(", ")); if (xs.length === 1) e.isolate(xs[0]!); else e.isolateMany(xs); return { ok: true, text: `Isolado: ${list(xs)}.` }; }
    case "show_all": e.showAll(); return { ok: true, text: "Todas as peças visíveis." };
    case "hide": { const xs = many(); if (!xs.length) return miss(c.part); for (const x of xs) e.hide(x, true); return { ok: true, text: `Escondido: ${list(xs)}.` }; }
    case "show": { const xs = many(); if (!xs.length) return miss(c.part); for (const x of xs) e.hide(x, false); return { ok: true, text: `Visível: ${list(xs)}.` }; }
    case "transparent": case "opacity": {
      const v = Math.min(1, Math.max(0.03, c.value ?? 0.18));
      const except = new Set((c.except ?? []).flatMap((x) => e.findAll(x)));
      const xs = c.all ? e.partList.map((p) => p.name).filter((x) => !except.has(x)) : many();
      if (!xs.length) return miss(c.part);
      for (const x of xs) e.transparent(x, v);
      return { ok: true, text: `Opacidade ${Math.round(v * 100)}% em ${c.all ? `todas${except.size ? ` menos ${list([...except])}` : ""}` : list(xs)}.` };
    }
    case "shell": { const xs = e.findAll("carcaça"); if (!xs.length) return { ok: false, text: "Este arquivo não marca qual é a carcaça. Diga o nome da peça." }; for (const x of xs) e.transparent(x, Math.min(1, Math.max(0.03, c.value ?? 0.15))); return { ok: true, text: `Carcaça a ${Math.round((c.value ?? 0.15) * 100)}%.` }; }
    case "opaque": { const xs = many(); if (!xs.length) return miss(c.part); for (const x of xs) e.transparent(x, 1); return { ok: true, text: `Sólido de novo: ${list(xs)}.` }; }
    case "mechanism": { if (!e.mechanismInfo) return { ok: false, text: "Este modelo não tem um mecanismo marcado para mover." }; e.mechanism((c.value ?? 1) > 0, ctx.speeds); return { ok: true, text: (c.value ?? 1) > 0 ? "Mecanismo em movimento (simulação cinemática ilustrativa)." : "Mecanismo parado." }; }
    case "select": { const p = need(c.part ?? c.parts?.[0]); if (!p) return miss(c.part); e.select(p); return { ok: true, text: `Selecionado: ${p}.` }; }
    case "focus": { if (c.part && !need(c.part)) return miss(c.part); const p = e.focus(c.part ? need(c.part) : null); return { ok: true, text: `Foco em ${p}.` }; }
    case "measure": { if (c.part && !need(c.part)) return miss(c.part); const m = e.measureOf(c.part ? need(c.part) : null); return m ? { ok: true, text: `${m.name}: ${m.text} (caixa envolvente da geometria real${e.units.label === "m" ? "; o glTF mede em metros, mas a escala real depende de quem modelou" : e.units.toMm == null ? "; o arquivo não informa a unidade" : ""}).` } : { ok: false, text: "Sem geometria para medir." }; }
    case "rotate": e.rotate(c.value ?? 45); return { ok: true, text: `Girei ${Math.abs(c.value ?? 45)}°.` };
    case "zoom": e.zoom(c.value ?? 1.5); return { ok: true, text: (c.value ?? 1.5) >= 1 ? "Aproximei." : "Afastei." };
    case "reset": e.reset(); return { ok: true, text: "Voltei ao estado do arquivo." };
    case "move": { const p = need(c.part); if (!p) return miss(c.part); e.nudge(p, c.value ?? 20); return { ok: true, text: `Movi ${p}.` }; }
    case "annotate": case "explain": return { ok: true, text: "" }; // handled by the lab view (needs the server or the voice)
  }
  return { ok: false, text: "Comando desconhecido." };
}
