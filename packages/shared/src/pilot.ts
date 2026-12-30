import { z } from "zod";
/**
 * NOMAD Pilot: what the GPT may ask the Mac to do INSIDE an app, as a short list of steps run and checked one by
 * one on the Mac (apps/desktop/desktop-pilot.mjs). One approval opens a session for one app, a goal and a few
 * minutes; inside it the steps need no more approvals, except sending, deleting, publishing or paying, which ask
 * every time. The same limits are enforced on the server (here) and on the Mac.
 */
export const PILOT_STEP_KINDS = ["open", "click", "type", "set_value", "press", "scroll", "menu", "read", "wait"] as const;
export const PILOT = { stepsPerCall: 12, stepsPerSession: 80, sessionMinutes: 15, maxSessionMinutes: 60, repeatLimit: 2 } as const;

export const pilotStep = z.object({
  do: z.enum(PILOT_STEP_KINDS).describe("open (abre o app), click, type (foca o campo e digita), set_value (escreve direto no campo), press (tecla ou atalho), scroll, menu, read (lê de novo; com expect confere um texto), wait"),
  target: z.string().trim().max(200).optional().describe("o elemento: id exato da última observação (ex.: elem_12), identificador AX, 'papel:rótulo' (button:Igual) ou o nome visível"),
  text: z.string().max(2000).optional().describe("type/set_value: o texto (sem quebra de linha; quebra de linha pede confirmação)"),
  clear: z.boolean().optional().describe("type: apaga o campo antes"),
  keys: z.string().trim().max(40).optional().describe("press: ex. return, escape, tab, cmd+a, down"),
  direction: z.enum(["up", "down", "left", "right"]).optional(),
  amount: z.number().int().min(1).max(20).optional(),
  menu_path: z.string().trim().max(300).optional().describe("menu: ex. Arquivo > Novo"),
  ms: z.number().int().min(100).max(5000).optional().describe("wait: milissegundos"),
  expect: z.string().trim().max(200).optional().describe("texto que deve aparecer depois do passo; se não aparecer, o Pilot para e diz"),
  double: z.boolean().optional(),
});
export type PilotStep = z.infer<typeof pilotStep>;
export const pilotInput = z.object({
  app: z.string().trim().min(1).max(120).describe("o app como aparece no Dock (Calculator, Safari, Discord, Spotify…)"),
  goal: z.string().trim().min(3).max(300).describe("o objetivo do dono, em uma frase (aparece na aprovação da sessão)"),
  steps: z.array(pilotStep).min(1).max(PILOT.stepsPerCall),
  session_id: z.uuid().optional().describe("a sessão devolvida pela chamada anterior; sem ela, o NOMAD usa a sessão aberta desse app ou pede uma nova"),
  observe: z.enum(["elements", "screenshot"]).optional().describe("screenshot: devolve também uma imagem da janela do app (file_id para view_image)"),
  mode: z.enum(["background", "visible", "guide"]).optional().describe("background (padrão: o dono continua usando o Mac), visible (foco e mouse de verdade, para apps que não aceitam fundo) ou guide (orientação: o cursor do NOMAD só mostra onde clicar/digitar, sem agir)"),
  minutes: z.number().int().min(5).max(PILOT.maxSessionMinutes).optional().describe("duração pedida para a sessão (padrão 15 min)"),
  confirm: z.boolean().optional().describe("true quando o dono pediu explicitamente um passo de envio/publicação/exclusão/pagamento: vira uma aprovação dele para ESTA chamada"),
});
export type PilotInput = z.infer<typeof pilotInput>;

const RISKY = /\b(enviar|envie|send|submit|publicar|publish|postar|post|excluir|delete|apagar|remover|deletar|pagar|pay|pagamento|comprar|buy|checkout|assinar|transferir|transfer|pix)\b/i;
const SEND_KEYS = /^(cmd\+)?(return|enter)$|^cmd\+shift\+d$/i;
/**
 * The server's part of the gate, from the steps' words alone (the Mac checks again with the real elements):
 * steps here always ask the owner, for this exact call. Return is judged on the Mac, where the field is known.
 */
export function pilotRisks(steps: PilotStep[]): { step: number; why: string }[] {
  const out: { step: number; why: string }[] = [];
  steps.forEach((s, i) => {
    if ((s.do === "type" || s.do === "set_value") && /[\r\n]|\\[nr]/.test(s.text ?? "")) out.push({ step: i, why: "texto com quebra de linha" });
    if (s.do === "click" && RISKY.test(s.target ?? "")) out.push({ step: i, why: `clicar em “${s.target}”` });
    if (s.do === "menu" && RISKY.test(s.menu_path ?? "")) out.push({ step: i, why: `menu “${s.menu_path}”` });
    if (s.do === "press" && /^cmd\+(return|enter)$|^cmd\+shift\+d$/i.test(s.keys ?? "")) out.push({ step: i, why: `atalho ${s.keys}` });
  });
  return out;
}
export const pressesReturn = (s: PilotStep) => s.do === "press" && SEND_KEYS.test(s.keys ?? "");
/** One line for the owner: what the step does, never the text typed in full. */
export function describeStep(s: PilotStep) {
  switch (s.do) {
    case "open": return "abrir o app";
    case "click": return `clicar em “${s.target}”`;
    case "type": return `digitar ${(s.text ?? "").length} caracteres${s.target ? ` em “${s.target}”` : ""}`;
    case "set_value": return `preencher “${s.target}”`;
    case "press": return `apertar ${s.keys}`;
    case "scroll": return `rolar ${s.direction ?? "down"}`;
    case "menu": return `menu “${s.menu_path}”`;
    case "read": return s.expect ? `conferir “${s.expect}”` : "ler a tela";
    case "wait": return "esperar";
  }
}
