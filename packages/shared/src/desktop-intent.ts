/**
 * Plain orders for the Mac and the app itself ("abre a calculadora", "aumenta o volume", "coloca uma música",
 * "abre meu projeto nomad", "mostra minha agenda", "abre o laboratório 3D", "para tudo"), done at once without
 * waiting for the brain. The same parser serves the voice and the typed box (in the app) and the server's
 * /api/chat (any screen), so a sentence does the same thing whichever way it arrives.
 * Inspired by OpenUltron's quick local intents (Apache-2.0) and Freefall's instant commands (MIT): a small grammar
 * matched before any model call; anything longer or vaguer ("abre o safari e procura…", "analise minha tela")
 * returns null and goes to the GPT. Every Mac rule (categories, pause, pairing, approvals) still applies on the server.
 */
import type { DesktopInput } from "./desktop";
import type { PilotInput } from "./pilot";
import { cloudOrder, plainOpen, type CloudOrder } from "./computer";

export type Intent =
  | { kind: "view"; view: string; say: string }
  | { kind: "mac"; input: DesktopInput; say: string }
  | { kind: "stop"; say: string }
  | { kind: "cloud"; order: CloudOrder; say: string }
  | { kind: "pilot"; input: PilotInput; say: string };

const n = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[.!?,;]/g, "").replace(/\s+/g, " ").trim();
// how apps are called out loud → how macOS names them (open -a uses the bundle name, the same in any language)
const APPS: [RegExp, string, string][] = [
  [/^spotify$/, "Spotify", "Spotify"], [/^(o )?(app )?(musica|music|apple music)$/, "Music", "Música"], [/^(calendario|agenda|calendar)$/, "Calendar", "Calendário"],
  [/^(calculadora|calculator)$/, "Calculator", "Calculadora"], [/^safari$/, "Safari", "Safari"], [/^(google )?chrome$/, "Google Chrome", "Chrome"],
  [/^(vs ?code|visual studio code|vscode)$/, "Visual Studio Code", "VS Code"], [/^cursor$/, "Cursor", "Cursor"], [/^finder$/, "Finder", "Finder"],
  [/^(notas|notes)$/, "Notes", "Notas"], [/^(mail|email|e-mail|correio)$/, "Mail", "Mail"], [/^whatsapp$/, "WhatsApp", "WhatsApp"],
  [/^(mensagens|messages|imessage)$/, "Messages", "Mensagens"], [/^(lembretes|reminders)$/, "Reminders", "Lembretes"], [/^(fotos|photos)$/, "Photos", "Fotos"],
  [/^xcode$/, "Xcode", "Xcode"], [/^figma$/, "Figma", "Figma"], [/^slack$/, "Slack", "Slack"], [/^notion$/, "Notion", "Notion"],
  [/^(ajustes|configuracoes|preferencias)( do sistema)?$|^system settings$/, "System Settings", "Ajustes do Sistema"],
];
const appOf = (said: string) => APPS.find(([re]) => re.test(said));
const NUM: Record<string, number> = { zero: 0, dez: 10, vinte: 20, trinta: 30, quarenta: 40, cinquenta: 50, sessenta: 60, setenta: 70, oitenta: 80, noventa: 90, cem: 100, metade: 50 };
const num = (w: string) => (/^\d{1,3}$/.test(w) ? Math.min(100, Number(w)) : NUM[w]);

export function desktopIntent(text: string): Intent | null {
  // it names the computer in the cloud: never the Mac, whatever the rest says
  const cloud = cloudOrder(text);
  if (cloud) return { kind: "cloud", order: cloud, say: cloud.op === "stop" ? "Computador na nuvem desligado." : cloud.op === "video" ? `Abri ${cloud.label} no painel.` : `Abri ${cloud.label} no computador na nuvem.` };
  const t = n(text).replace(/^((ei|ok|oi) )?(nomad|nomade)( por favor)? /, "").replace(/ (por favor|pra mim|para mim|agora)$/, "");
  // stop what is running on the Mac (Freefall's Esc-Esc, said out loud): only clear phrases, never a bare "para"
  if (/^(para|pare|parar|cancela|cancele|cancelar|interrompe|interrompa|interromper|aborta|aborte)( (tudo|isso|ai|a operacao|essa operacao|o que (voce )?(esta|ta) fazendo|o comando|a acao))$|^(stop|chega|para para)$/.test(t))
    return { kind: "stop", say: "Interrompido." };
  // a sum in the Calculator, done INSIDE the app by the Pilot and read back from its display
  let c = t.match(/^(calcula|calcule|faz|faca|quanto e|quanto da|conta)( a conta| ai)?( de)? (\d{1,6}) (x|vezes|\*|mais|\+|menos|-|dividido por|\/) (\d{1,6})( na calculadora| pela calculadora)?$/);
  if (c) {
    const a = Number(c[4]), b = Number(c[6]), op = /x|vezes|\*/.test(c[5]!) ? "*" : /mais|\+/.test(c[5]!) ? "+" : /menos|-/.test(c[5]!) ? "-" : "/";
    const r = op === "*" ? a * b : op === "+" ? a + b : op === "-" ? a - b : b ? a / b : NaN;
    if (Number.isFinite(r) && Number.isInteger(r)) return { kind: "pilot", say: `${a} ${op === "*" ? "×" : op} ${b} = ${r}, feito na Calculadora.`,
      input: { app: "Calculator", goal: `calcular ${a} ${op} ${b} na Calculadora`, steps: [{ do: "open" }, { do: "press", keys: "escape" }, { do: "type", text: `${a}${op}${b}=` }, { do: "read", expect: String(r) }] } };
  }
  if (/^(abre|abra|abrir|mostra|mostre|vai para|vai pro|ir para) (o |a )?(laboratorio|lab)( 3d)?$/.test(t)) return { kind: "view", view: "Laboratório 3D", say: "Laboratório 3D aberto." };
  if (/^(mostra|mostre|abre|abra|ver) (a )?(minha )?agenda$/.test(t)) return { kind: "mac", input: { action: "app_open", app: "Calendar" }, say: "Abri sua agenda no Mac." };
  let m = t.match(/^(abre|abra|abrir) (o |a )?(meu |minha )?projeto (.+)$/);
  if (m) return { kind: "mac", input: { action: "project_open", project: m[4]!.trim() }, say: `Abrindo o projeto ${m[4]}.` };
  // volume: set, up, down, mute
  m = t.match(/^(coloca|coloque|poe|bota|deixa|ajusta|ajuste|muda|mude)? ?(o )?volume (em|no|para|pra|a|ao)? ?(\d{1,3}|zero|dez|vinte|trinta|quarenta|cinquenta|sessenta|setenta|oitenta|noventa|cem|metade)( por cento|%)?$/);
  if (m) { const level = num(m[4]!); if (level !== undefined) return { kind: "mac", input: { action: "volume_set", level }, say: `Volume em ${level}%.` }; }
  if (/^(aumenta|aumente|sobe|suba|mais)( o)? (volume|som)( um pouco)?$|^volume (mais alto|pra cima)$/.test(t)) return { kind: "mac", input: { action: "volume_set", change: 10 }, say: "Volume aumentado." };
  if (/^(abaixa|abaixe|diminui|diminua|baixa|menos)( o)? (volume|som)( um pouco)?$|^volume (mais baixo|pra baixo)$/.test(t)) return { kind: "mac", input: { action: "volume_set", change: -10 }, say: "Volume abaixado." };
  if (/^(muta|mute|silencia|silencie|tira)( o)? (som|volume|audio)$|^(modo )?mudo$/.test(t)) return { kind: "mac", input: { action: "volume_set", mute: true }, say: "Som no mudo." };
  if (/^(desmuta|desmute|volta|liga|devolve)( o)? (som|audio)$|^tira do mudo$/.test(t)) return { kind: "mac", input: { action: "volume_set", mute: false }, say: "Som ligado." };
  // music: play / pause / next / previous on Spotify (or Apple's Music when named)
  const player = /\b(apple music|app musica)\b/.test(t) ? "Music" as const : "Spotify" as const;
  if (/^(coloca|coloque|toca|toque|bota|poe|play)( uma| um| a)? (musica|som|playlist)( (no|na) (spotify|apple music))?$|^(toca|play|continua) (o )?spotify$|^(volta a tocar|despausa)( a musica)?$/.test(t)) return { kind: "mac", input: { action: "media", player, media: "play" }, say: "Tocando." };
  if (/^(pausa|pause|para|pare)( a)? (musica|spotify)$/.test(t)) return { kind: "mac", input: { action: "media", player, media: "pause" }, say: "Pausado." };
  if (/^(proxima|pula|passa)( a)?( musica| faixa)?$|^proxima musica$/.test(t)) return { kind: "mac", input: { action: "media", player, media: "next" }, say: "Próxima." };
  if (/^(volta|anterior)( a)?( musica| faixa)( anterior)?$|^musica anterior$/.test(t)) return { kind: "mac", input: { action: "media", player, media: "previous" }, say: "Anterior." };
  m = t.match(/^(abre|abra|abrir|inicia|inicie|liga|ligue|executa|execute) (o |a )?(app |aplicativo )?(.+)$/);
  if (m) { const a = appOf(m[4]!); if (a) return { kind: "mac", input: { action: "app_open", app: a[1] }, say: `${a[2]} aberto.` }; }
  const site = plainOpen(text);
  if (site && site.op === "open") return { kind: "cloud", order: site, say: `Abri ${site.label}.` };
  return null;
}
