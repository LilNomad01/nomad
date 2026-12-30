import { z } from "zod";

/** NOMAD Cloud Computer: what an agent can do in a virtual computer. Coordinates are screen pixels of that computer. */
const xy = { x: z.number().int().min(0).max(8000), y: z.number().int().min(0).max(8000) };
export const computerAction = z.discriminatedUnion("do", [
  z.object({ do: z.literal("screenshot") }),
  // by name (target: what the button or link says) or by position
  z.object({ do: z.literal("click"), x: xy.x.optional(), y: xy.y.optional(), target: z.string().trim().min(1).max(120).optional(), button: z.enum(["left", "right", "middle"]).default("left"), double: z.boolean().default(false) }).refine((a) => !!a.target || (a.x !== undefined && a.y !== undefined), "Diga target (o nome do botão) ou x e y."),
  z.object({ do: z.literal("back") }),
  z.object({ do: z.literal("move"), ...xy }),
  z.object({ do: z.literal("type"), text: z.string().min(1).max(4000), target: z.string().trim().min(1).max(120).optional(), clear: z.boolean().default(false), submit: z.boolean().default(false) }),
  z.object({ do: z.literal("press"), keys: z.union([z.string().min(1).max(40), z.array(z.string().min(1).max(40)).min(1).max(5)]) }),
  z.object({ do: z.literal("scroll"), direction: z.enum(["up", "down"]), amount: z.number().int().min(1).max(30).default(3) }),
  z.object({ do: z.literal("launch"), app: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,60}$/i), uri: z.string().max(2000).optional() }),
  z.object({ do: z.literal("open"), url: z.url({ protocol: /^https?$/ }) }),
  z.object({ do: z.literal("run"), cmd: z.string().min(1).max(4000), timeout_s: z.number().int().min(1).max(120).default(60) }),
  z.object({ do: z.literal("wait"), ms: z.number().int().min(50).max(10_000) }),
  z.object({ do: z.literal("window") }),
  z.object({ do: z.literal("video"), query: z.string().trim().min(1).max(200) }), // YouTube: the first videos of a search
  z.object({ do: z.literal("read") }), // the visible text of the page
]);
export type ComputerAction = z.infer<typeof computerAction>;

export const COMPUTER = {
  maxActive: 2, // the Hobby plan allows more, but every running minute is spent credit
  defaultMinutes: 20,
  maxMinutes: 55, // E2B Hobby sessions last at most 1 h
  idleMinutes: 10, // no action and nobody watching: shut down
  viewerStaleMs: 90_000, // nobody watching for this long: stop sending frames (the computer keeps working)
  actionsPerCall: 10,
} as const;

/**
 * Actions that can reach other people or outside systems from the virtual computer ask the owner's yes each time.
 * The computer has none of the owner's sessions or credentials, so ordinary browsing, typing and coding stay free.
 */
const RISKY_RUN = /\b(vercel\b[^\n]*(--prod|\bdeploy\b|\bpromote\b)|git\s+push|npm\s+publish|pnpm\s+publish|yarn\s+npm\s+publish|gh\s+(release|pr\s+merge|repo\s+delete)|docker\s+push|twine\s+upload|ssh\s|scp\s|rsync\s[^\n]*:|curl\b[^\n]*-X\s*(POST|PUT|PATCH|DELETE)|wget\b[^\n]*--post)/i;
const RISKY_CLICK = /\b(pagar|pay|comprar agora|buy now|finalizar (compra|pedido)|place order|confirmar (compra|pagamento|pedido)|checkout|assinar|subscribe now|excluir|deletar|apagar|delete|publicar|publish|postar|transferir|enviar (mensagem|email|e-mail|pix)|send (message|email))\b/i;
export function computerRisk(a: ComputerAction): string | null {
  if (a.do === "click" && a.target && RISKY_CLICK.test(a.target.normalize("NFD").replace(/[\u0300-\u036f]/g, ""))) return "pode pagar, enviar, publicar ou apagar algo de verdade";
  if (a.do === "run" && RISKY_RUN.test(a.cmd)) return "publica, envia ou altera algo fora do computador virtual";
  return null;
}

export function describeComputerAction(a: ComputerAction): string {
  switch (a.do) {
    case "screenshot": return "olhou a tela";
    case "click": return `${a.double ? "clique duplo" : a.button === "right" ? "clique direito" : "clique"} em ${a.target ? `“${a.target}”` : `${a.x},${a.y}`}`;
    case "back": return "voltou a página";
    case "move": return `cursor em ${a.x},${a.y}`;
    case "type": return `digitou ${a.text.length} caracteres`;
    case "press": return `tecla ${Array.isArray(a.keys) ? a.keys.join("+") : a.keys}`;
    case "scroll": return `rolou para ${a.direction === "up" ? "cima" : "baixo"}`;
    case "launch": return `abriu ${a.app}`;
    case "open": { try { return `abriu ${new URL(a.url).host}`; } catch { return "abriu um endereço"; } }
    case "run": return `terminal: ${a.cmd.split("\n")[0]!.slice(0, 60)}`;
    case "wait": return `esperou ${a.ms} ms`;
    case "window": return "leu a janela atual";
    case "video": return `procurou “${a.query}” no YouTube`;
    case "read": return "leu a página";
  }
}

/** Sites said by name ("abre o youtube no computador na nuvem"). Anything else must come as an address. */
const SITES: Record<string, string> = { youtube: "https://www.youtube.com", google: "https://www.google.com", gmail: "https://mail.google.com", instagram: "https://www.instagram.com", facebook: "https://www.facebook.com", tiktok: "https://www.tiktok.com",
  github: "https://github.com", vercel: "https://vercel.com", neon: "https://neon.tech", wikipedia: "https://pt.wikipedia.org", twitter: "https://x.com", x: "https://x.com", reddit: "https://www.reddit.com", linkedin: "https://www.linkedin.com",
  netflix: "https://www.netflix.com", spotify: "https://open.spotify.com", amazon: "https://www.amazon.com.br", "mercado livre": "https://www.mercadolivre.com.br", chatgpt: "https://chatgpt.com", claude: "https://claude.ai", canva: "https://www.canva.com", figma: "https://www.figma.com" };
const SEARCH: Record<string, string> = { google: "https://www.google.com/search?q=", youtube: "https://www.youtube.com/results?search_query=", github: "https://github.com/search?q=", wikipedia: "https://pt.wikipedia.org/w/index.php?search=", amazon: "https://www.amazon.com.br/s?k=" };
/** A site name or an address → a full http(s) address, or null. */
export function siteUrl(said: string): string | null {
  const t = said.trim().toLowerCase().replace(/^(o |a |site |do |da )+/, "").replace(/^site (do |da |de )?/, "").trim();
  if (Object.hasOwn(SITES, t)) return SITES[t]!;
  const raw = /^https?:\/\//.test(t) ? said.trim() : /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}(\/\S*)?$/.test(t) ? `https://${said.trim().replace(/^(o |a )/i, "")}` : null;
  if (!raw) return null;
  try { const u = new URL(raw); return /^https?:$/.test(u.protocol) ? u.toString() : null; } catch { return null; }
}
export type CloudOrder = { op: "open"; url: string; label: string } | { op: "video"; query: string; label: string } | { op: "stop" };
/** "Abra um vídeo do Drake no YouTube", "toca uma música do Drake": a video to play. The Mac's own players keep their orders. */
function videoOrder(flat: string): CloudOrder | null {
  const t = ` ${flat}`.replace(/\s+/g, " ").trim().replace(/^((ei|ok|oi|agora|entao) )*(nomad,? )?/i, "").replace(/,? (por favor|pfvr|pfv|pra mim|para mim|agora|ai)$/i, "").trim();
  if (/\b(spotify|apple music|no mac|meu mac|macbook|netflix|instagram|tiktok|whatsapp|laboratorio|3d)\b/i.test(t) || t.length > 160 || t.includes("?")) return null;
  if (/ (e|depois|entao) (me |depois |entao )?(clica|abre|manda|resum|conta|fala|diz|diga|pausa|procura|pesquisa|salva|baixa|envia)/i.test(t)) return null; // more than playing: a goal
  const VERB = "(?:abre|abra|abrir|abri|toca|toque|tocar|coloca|coloque|colocar|bota|bote|poe|ponha|assiste|assistir|mostra|mostre|quero ver|quero ouvir|quero assistir|da play n?[oa]|play)";
  const ART = "(?:um |uma |o |a |algum |alguma |uns |umas )?", tube = / (?:no|do|pelo|n[oa] site do) (?:you ?tube|yt)\b/i;
  if (new RegExp(`^(?:${VERB} |quero )?(?:um |o )?(?:outro|proximo|mais um) (?:video ?clipe|videoclipe|clipe|video)(?: del[ea]s?)?$`, "i").test(t.replace(tube, ""))) return { op: "video", query: "", label: "outro vídeo" }; // of what was playing
  let m = t.replace(tube, "").match(new RegExp(`^${VERB} (?:n[oa] )?${ART}(video ?clipe|videoclipe|clipe|video|trailer|musica|som|show|live|podcast)s? (?:oficial )?(?:(?:d[oae]s?|sobre|chamad[oa]|com|que fala (?:de|sobre)) )?(?:o |a |os |as )?(.+)$`, "i"));
  if (m && !/^(?:n[oa]|para|pra)\b/i.test(m[2]!)) { const kind = m[1]!.toLowerCase(), who = m[2]!.trim(); return { op: "video", query: `${who}${/musica|som/.test(kind) ? " música" : /clipe/.test(kind) ? " clipe oficial" : /trailer/.test(kind) ? " trailer" : /show|live|podcast/.test(kind) ? ` ${kind}` : ""}`, label: who }; }
  // the site is named and something to play: "toca lofi no youtube"
  if (tube.test(` ${t}`)) { m = t.replace(tube, "").match(/^(?:toca|toque|tocar|coloca|coloque|bota|bote|poe|assiste|play|quero ver|quero ouvir) (?:o |a |um |uma )?(.+)$/i); if (m) return { op: "video", query: m[1]!.trim(), label: m[1]!.trim() }; }
  return null;
}
/** A plain order that NAMES the cloud computer: done at once, without waiting for the brain. Anything longer → null. */
export function cloudOrder(text: string): CloudOrder | null {
  const flat = text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[!?;]/g, "").replace(/\s+/g, " ").trim().replace(/[.,]$/, "");
  // voice drops the small words ("no computador nuvem", "computador em nuvem"): both ways are understood
  const PC = "(?:n[oa]|d[oa]|pel[oa]|em) (?:seu |teu |meu )?(?:computador|pc|navegador|maquina|desktop|cloud computer)(?: (?:virtual|remoto))?(?: (?:(?:d[ao]|n[ao]|em) )?(?:nomad na nuvem|nuvem do nomad|nuvem|nomad cloud|cloud|nomad))+";
  const re = new RegExp(` ?,? ?${PC}(?=[ ,]|$)`, "i");
  if (/^(desliga|desligue|encerra|encerre|fecha|feche|para|pare) (o )?(computador|pc|maquina) ((da|na|em) )?nuvem$/i.test(flat.replace(/ do nomad$/i, ""))) return { op: "stop" };
  const video = videoOrder(flat.replace(re, "")); if (video) return video;
  if (!re.test(` ${flat}`)) return null;
  const t = ` ${flat}`.replace(re, " ").replace(/\s+/g, " ").trim().replace(/^((ei|ok|oi) )?nomad,? /i, "").replace(/,? (por favor|pfvr|pfv|pra mim|para mim|agora|ai)$/i, "").trim();
  const bare = Object.hasOwn(SITES, t.toLowerCase()) ? siteUrl(t) : null; // only the site's name: "YouTube no computador nuvem"
  if (bare) return { op: "open", url: bare, label: t };
  let m = t.match(/^(?:abre|abra|abrir|abri|abriu|bota|coloca|entra|entre|acessa|acesse|vai|va)(?: (?:n[oa]|em|para|pr[oa]|ao))? (?:o |a )?(.+)$/i);
  if (m) { const url = siteUrl(m[1]!); return url ? { op: "open", url, label: m[1]!.trim() } : null; }
  m = t.match(/^(?:pesquisa|pesquise|procura|procure|busca|busque) (?:por )?(.+?)(?: n[oa] (google|youtube|github|wikipedia|amazon))?$/i);
  if (m && m[1]!.length <= 120 && !/ e (me|depois|entao|clica|abre|manda|resume)/i.test(m[1]!)) { const where = (m[2] ?? "google").toLowerCase(); return { op: "open", url: SEARCH[where]! + encodeURIComponent(m[1]!), label: `${m[1]} no ${where}` }; }
  return null;
}

/** Sites where he has his own account open elsewhere: in the cloud computer they would only show a sign-in page. */
const OWN = new Set(["spotify", "claude", "chatgpt", "gmail", "figma"]);
/** "Abre o instagram", "abre exemplo.com": nobody has to say where. Tried only after the Mac's own apps did not match. */
export function plainOpen(text: string): CloudOrder | null {
  const t = text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[!?;]/g, "").replace(/\s+/g, " ").trim().replace(/[.,]$/, "").replace(/^((ei|ok|oi) )?nomad,? /i, "").replace(/,? (por favor|pfvr|pfv|pra mim|para mim|agora|ai)$/i, "").trim();
  const m = t.match(/^(?:abre|abra|abrir|abri|entra|entre|acessa|acesse)(?: n[oa]| em)? (?:o |a )?(?:site (?:d[oae] )?)?(\S+|mercado livre)$/i);
  if (!m || OWN.has(m[1]!.toLowerCase()) || /\.(pdf|docx?|xlsx?|csv|txt|md|png|jpe?g|zip|html?|js|ts|json|mp[34]|mov|app)$/i.test(m[1]!)) return null;
  const url = siteUrl(m[1]!);
  return url ? { op: "open", url, label: m[1]! } : null;
}
/** "Pesquisa o preço do iPhone 17", "compara os fretes de X e Y": out on the web, unless it is about his own things. */
const LOOKUP = /^(por favor,? |pfvr,? |pode |consegue |quero que (voce |vc )?)*(pesquis[ae]r?|procur[ae]r?|busca|busque|buscar|compar[ae]r?) \S+( \S+)+/;
const INSIDE = /\b(meu|meus|minha|minhas|nosso|nossa|memoria|memorias|obsidian|arquivos?|pastas?|projetos?|codigo|repositorio|github|agentes?|tarefas?|rotinas?|conversas?|mensagens?|historico|mac|macbook|muse|codex|claude|duet|dot|chatgpt|gpt|spotify|whatsapp|instagram|calculadora|finder|safari|laboratorio|landing|clientes?|relatorio|estudo|profund[ao]|complet[ao])\b/;

/**
 * A goal for the computer in the cloud that is more than opening one page: it names that computer, or it plainly goes on
 * with what is on its screen ("clica no primeiro vídeo", "agora pesquisa por X") while it is on. Questions are not goals.
 */
export function cloudGoal(text: string, o: { active?: boolean } = {}): string | null {
  const flat = text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim().replace(/^((ei|ok|oi|e|agora|entao|depois),? )*(nomad,? )?((ei|agora|entao|depois),? )*/, "");
  if (cloudOrder(text) || flat.length > 1500) return null;
  const DO = /^(por favor,? |pfvr,? |pode |consegue |quero que (voce |vc )?|preciso que (voce |vc )?)*(abr[aei]|abrir|entr[ae]r?|acess[ae]r?|va\b|vai\b|ir\b|clica|clique|clicar|pesquis[ae]r?|procur[ae]r?|busc[aeq]\w*|ach[ae]r?|encontr[ae]r?|toc[ae]r?|toque|coloc[ae]r?|coloque|bot[ae]r?|da play|de play|pausa|pause|rol[ae]r?|desc[ae]r?|desce|sob[ae]r?|volt[ae]r?|preench[ae]r?|digit[ae]r?|escrev[ae]r?|assist[ae]r?|le[ir]?a?\b|ler\b|ver\b|veja|ve\b|compar[ae]r?|baix[ae]r?|mostr[ae]r?|cri[ae]r?|faz|faca|fazer|fech[ae]r?|feche|escolh[ae]r?|selecion[ae]r?|us[ae]r?|mex[ae]r?|navegu?[ae]r?)\b/;
  if (!DO.test(flat)) return null;
  const named = /\b(computador|pc|navegador|maquina|desktop)( (virtual|remoto))?( (da|na|em|do|no))?( nomad)?( (da|na|em))? ?(nuvem|cloud)\b|\bcloud computer\b|\bcomputador (virtual|remoto)\b/.test(flat);
  if (named) return text.trim();
  if (LOOKUP.test(flat) && !INSIDE.test(flat)) return text.trim();
  // plainly about a site: there is no other place where this could be done now
  if (!/\b(mac|macbook|spotify|whatsapp|instagram|calculadora|safari|muse|codex|claude|duet|dot|projeto|tarefa|rotina|laboratorio|site d[aeo] (minha|meu|cliente)|landing)\b/.test(flat)
    && /^(por favor,? |pfvr,? |quero que (voce |vc )?)*(abr|entr|acess|pesquis|procur|busc|ach|encontr|coloc|assist|toc|compar|vai|va)/.test(flat) && /\b(youtube|google|mercado livre|amazon|wikipedia|(no|na|do|da|em) (site|internet|web)|https?:\/\/\S+|[a-z0-9-]+\.(com|com\.br|org|net|io|br))\b/.test(flat)) return text.trim();
  if (!o.active || /\b(mac|macbook|aqui no|meu computador|whatsapp|calculadora|finder|terminal|volume|laboratorio|lembrete|tarefa|rotina|muse|codex|claude|duet|dot|projeto|memoria)\b/.test(flat)) return null;
  // goes on with the screen that is on: something you do on a page
  return /^(por favor,? |pfvr,? |pode )*(clica|clique|clicar|pesquis|procur|busc|toc|toque|da play|de play|pausa|pause|rol|desc|sob|volt|preench|digit|assist|entr|acess|escolh|selecion|fech|coloc|bot|abr)/.test(flat) && /\b(video|videos|pagina|site|link|botao|aba|canal|resultado|resultados|musica|clipe|trailer|primeir[oa]|segund[oa]|terceir[oa]|ultim[oa]|youtube|google|play|tela|campo|menu|baixo|cima|busca|\w+\.(com|br|net|org|io))\b/.test(flat) ? text.trim() : null;
}
