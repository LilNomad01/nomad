import { z } from "zod";
/**
 * NOMAD Desktop: what the brain may ask the owner's Mac to do, the same list on the server (MCP), in the panel and in
 * the executor that runs on the Mac (apps/desktop/executor.mjs repeats the local rules: keys, shortcuts, projects).
 * Every action belongs to one category; the owner turns categories on and off. Reading or touching the screen
 * (ui, capture) is never on by default and asks the owner each time unless he leaves it open for a few minutes.
 */
export const DESKTOP_CATEGORIES = ["apps", "windows", "system", "projects", "pilot", "ui", "capture"] as const;
export type DesktopCategory = (typeof DESKTOP_CATEGORIES)[number];
export const CATEGORY_LABEL: Record<DesktopCategory, string> = {
  apps: "Abrir, alternar e fechar apps",
  windows: "Janelas: listar, focar, mover, redimensionar, minimizar",
  system: "Volume, monitores e modo foco (atalhos do app Atalhos que começam com “NOMAD”)",
  projects: "Abrir projetos das pastas liberadas no editor",
  pilot: "NOMAD Pilot: operar dentro de um app (ler, clicar, digitar) numa sessão que você aprova uma vez",
  ui: "Mexer na interface: clicar, digitar, teclas liberadas e menus",
  capture: "Ver a tela: captura e leitura dos elementos da interface",
};
/** Off until the owner turns them on, and even then each use asks (or a short standing authorization). */
export const ASKS_EACH_TIME: DesktopCategory[] = ["ui", "capture"];
export const DEFAULT_DESKTOP_PERMISSIONS: Record<DesktopCategory, boolean> = { apps: true, windows: true, system: true, projects: true, pilot: true, ui: false, capture: false };

export const DESKTOP_ACTIONS = {
  app_list: "apps", app_open: "apps", app_switch: "apps", app_quit: "apps",
  window_list: "windows", window_focus: "windows", window_move: "windows", window_minimize: "windows", window_maximize: "windows", window_close: "windows",
  volume_get: "system", volume_set: "system", displays: "system", focus_mode: "system", media: "system",
  project_open: "projects",
  ui_click: "ui", ui_type: "ui", ui_press: "ui", ui_menu: "ui",
  ui_elements: "capture", screen_capture: "capture",
} as const satisfies Record<string, DesktopCategory>;
export type DesktopAction = keyof typeof DESKTOP_ACTIONS;
const ACTION_NAMES = Object.keys(DESKTOP_ACTIONS) as [DesktopAction, ...DesktopAction[]];

/** Key combinations that may be pressed. Not here: quitting, deleting, locking, screenshots (those would skip "capture"). */
export const SAFE_KEYS = ["cmd+c", "cmd+v", "cmd+x", "cmd+z", "cmd+shift+z", "cmd+a", "cmd+f", "cmd+s", "cmd+t", "cmd+n", "cmd+w", "cmd+l", "cmd+tab",
  "escape", "tab", "shift+tab", "return", "space", "up", "down", "left", "right", "pageup", "pagedown", "home", "end"] as const;
export const EDITORS = ["Visual Studio Code", "Cursor", "Xcode", "Zed", "Finder"] as const;
/** Only shortcuts the owner made for this (app Atalhos), so a voice command never runs an arbitrary one. */
export const SHORTCUT_PREFIX = /^nomad\b/i;
const PROJECT = /^[\p{L}\p{N}_][\p{L}\p{N} _.-]{0,119}$/u;

const app = z.string().trim().min(1).max(120);
export const desktopInput = z.object({
  action: z.enum(ACTION_NAMES),
  app: app.optional().describe("nome do app como aparece no Dock (ex.: Safari, Visual Studio Code)"),
  window_title: z.string().max(200).optional(),
  x: z.number().int().min(-10000).max(20000).optional(), y: z.number().int().min(-10000).max(20000).optional(),
  width: z.number().int().min(80).max(20000).optional(), height: z.number().int().min(80).max(20000).optional(),
  level: z.number().int().min(0).max(100).optional().describe("volume_set: 0-100"),
  change: z.number().int().min(-100).max(100).optional().describe("volume_set: mudança relativa em pontos (ex.: +10 para aumentar, -10 para abaixar)"),
  mute: z.boolean().optional(),
  shortcut: z.string().trim().max(80).optional().describe("focus_mode: nome de um atalho do app Atalhos que começa com NOMAD"),
  project: z.string().trim().max(120).optional().describe("project_open: nome da pasta do projeto, dentro das pastas liberadas no Mac"),
  editor: z.enum(EDITORS).optional(),
  target: z.string().trim().max(200).optional().describe("ui_click: texto/rótulo do botão ou id do elemento vindo de ui_elements"),
  text: z.string().max(2000).optional().describe("ui_type: texto a digitar"),
  keys: z.string().trim().toLowerCase().max(40).optional().describe(`ui_press: uma de ${SAFE_KEYS.join(", ")}`),
  menu_path: z.string().trim().max(300).optional().describe("ui_menu: caminho do menu, ex.: Arquivo > Novo"),
  screen: z.number().int().min(0).max(8).optional(),
  player: z.enum(["Spotify", "Music"]).optional().describe("media: o player (Spotify ou o app Música da Apple)"),
  media: z.enum(["play", "pause", "playpause", "next", "previous", "status"]).optional().describe("media: tocar, pausar, alternar, próxima, anterior, status (o que está tocando)"),
});
export type DesktopInput = z.infer<typeof desktopInput>;
export type DesktopArgs = Partial<Omit<DesktopInput, "action">>;

/** Checks what each action needs and keeps only those fields. Errors are written for the brain to fix the call. */
export function desktopArgs(i: DesktopInput): { ok: true; action: DesktopAction; category: DesktopCategory; args: DesktopArgs } | { ok: false; error: string } {
  const need = (...k: (keyof DesktopInput)[]) => k.filter((f) => i[f] === undefined || i[f] === "");
  const pick = (...k: (keyof DesktopArgs)[]) => Object.fromEntries(k.filter((f) => i[f] !== undefined).map((f) => [f, i[f]])) as DesktopArgs;
  const ok = (args: DesktopArgs) => ({ ok: true as const, action: i.action, category: DESKTOP_ACTIONS[i.action], args });
  const missing = (k: string[]) => ({ ok: false as const, error: `${i.action} precisa de: ${k.join(", ")}.` });
  switch (i.action) {
    case "app_list": case "volume_get": case "displays": return ok({});
    case "app_open": case "app_switch": case "app_quit": case "window_minimize": case "window_maximize": case "window_close":
      return need("app").length ? missing(["app"]) : ok(pick("app", "window_title"));
    case "window_list": return ok(pick("app"));
    case "window_focus": return need("app").length ? missing(["app"]) : ok(pick("app", "window_title"));
    case "window_move":
      if (need("app").length) return missing(["app"]);
      if (i.x === undefined && i.y === undefined && i.width === undefined && i.height === undefined) return missing(["x/y ou width/height"]);
      return ok(pick("app", "window_title", "x", "y", "width", "height"));
    case "volume_set": return i.level === undefined && i.mute === undefined && i.change === undefined ? missing(["level, change ou mute"]) : ok(pick(i.level !== undefined ? "level" : "change", "mute"));
    case "focus_mode":
      if (!i.shortcut) return missing(["shortcut"]);
      return SHORTCUT_PREFIX.test(i.shortcut) ? ok(pick("shortcut")) : { ok: false, error: "Só atalhos do app Atalhos cujo nome começa com “NOMAD” (o dono cria, por exemplo, “NOMAD Foco Trabalho”)." };
    case "project_open":
      if (!i.project) return missing(["project"]);
      return PROJECT.test(i.project) && !i.project.includes("..") ? ok(pick("project", "editor")) : { ok: false, error: "Nome de projeto inválido: só o nome da pasta, sem caminho." };
    case "ui_click": return need("app", "target").length ? missing(need("app", "target")) : ok(pick("app", "target", "window_title"));
    case "ui_type": return need("app", "text").length ? missing(need("app", "text")) : ok(pick("app", "text", "window_title"));
    case "ui_press":
      if (need("app", "keys").length) return missing(need("app", "keys"));
      return (SAFE_KEYS as readonly string[]).includes(i.keys!) ? ok(pick("app", "keys")) : { ok: false, error: `Tecla não liberada. Liberadas: ${SAFE_KEYS.join(", ")}.` };
    case "ui_menu": return need("app", "menu_path").length ? missing(need("app", "menu_path")) : ok(pick("app", "menu_path"));
    case "ui_elements": return ok(pick("app", "window_title"));
    case "screen_capture": return ok(pick("app", "screen"));
    case "media": return i.media ? ok({ player: i.player ?? "Spotify", media: i.media }) : missing(["media"]);
  }
}

/** One line the owner reads in the approval card ("Clicar em “Enviar” no Mail"). */
export function describeDesktop(action: DesktopAction, a: DesktopArgs): string {
  const q = (s?: string) => `“${s ?? ""}”`;
  switch (action) {
    case "app_list": return "Listar os apps abertos";
    case "app_open": return `Abrir o app ${a.app}`;
    case "app_switch": return `Trazer o ${a.app} para a frente`;
    case "app_quit": return `Fechar o app ${a.app}`;
    case "window_list": return a.app ? `Listar as janelas do ${a.app}` : "Listar as janelas";
    case "window_focus": return `Focar a janela ${a.window_title ? q(a.window_title) + " " : ""}do ${a.app}`;
    case "window_move": return `Mover/redimensionar a janela do ${a.app}`;
    case "window_minimize": return `Minimizar a janela do ${a.app}`;
    case "window_maximize": return `Maximizar a janela do ${a.app}`;
    case "window_close": return `Fechar a janela do ${a.app}`;
    case "volume_get": return "Ler o volume";
    case "volume_set": return a.level !== undefined ? `Volume em ${a.level}%` : a.change !== undefined ? `${a.change > 0 ? "Aumentar" : "Abaixar"} o volume em ${Math.abs(a.change)} pontos` : a.mute ? "Silenciar o som" : "Tirar do mudo";
    case "displays": return "Listar os monitores";
    case "focus_mode": return `Rodar o atalho ${q(a.shortcut)}`;
    case "project_open": return `Abrir o projeto ${q(a.project)}${a.editor ? ` no ${a.editor}` : ""}`;
    case "ui_click": return `Clicar em ${q(a.target)} no ${a.app}`;
    case "ui_type": return `Digitar no ${a.app}: ${q((a.text ?? "").slice(0, 120))}${(a.text ?? "").length > 120 ? "…" : ""}`;
    case "ui_press": return `Apertar ${a.keys} no ${a.app}`;
    case "ui_menu": return `Menu ${q(a.menu_path)} no ${a.app}`;
    case "ui_elements": return `Ler os elementos da tela${a.app ? ` do ${a.app}` : ""}`;
    case "screen_capture": return `Capturar a tela${a.app ? ` do ${a.app}` : ""}`;
    case "media": return `${{ play: "Tocar", pause: "Pausar", playpause: "Tocar/pausar", next: "Próxima faixa", previous: "Faixa anterior", status: "Ver o que está tocando" }[a.media ?? "play"]} no ${a.player === "Music" ? "Música" : "Spotify"}`;
  }
}
