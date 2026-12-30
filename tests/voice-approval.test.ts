import { describe, expect, it } from "vitest";
import { HOLD_MS, approvalCode, approvalIntent as voiceApproval } from "@nomad/shared";

const p = (id: string, summary: string, min: number) => ({ id, summary, createdAt: new Date(Date.UTC(2026, 11, 12, 20, min)) });
const one = [p("a1b2c3d4-0000-0000-0000-000000000000", "Publicar o preview do site da loja na Vercel", 0)];
const three = [p("aaaa0000-0000", "Publicar o site", 0), p("bbbb0000-0000", "Enviar mensagem ao cliente", 1), p("cccc0000-0000", "Apagar arquivos antigos", 2)];

describe("aprovar falando naturalmente (chat, ligação, WhatsApp)", () => {
  it("com uma só pendente, um sim claro decide na hora", () => {
    for (const s of ["Aprova", "pode enviar", "pode publicar", "está aprovado", "Autorizo", "sim, pode fazer", "pode executar"])
      expect(voiceApproval(s, one, null), s).toMatchObject({ kind: "decide", ids: [one[0]!.id], approve: true });
  });
  it("recusar e cancelar são imediatos", () => {
    for (const s of ["não autorizo", "cancela isso", "recusa", "não pode"])
      expect(voiceApproval(s, one, null), s).toMatchObject({ kind: "decide", approve: false });
    expect(voiceApproval("recusa a segunda", three, null)).toMatchObject({ kind: "decide", ids: ["bbbb0000-0000"], approve: false });
  });
  it("com várias e sem alvo, pergunta qual; ordinal ou código escolhem", () => {
    expect((voiceApproval("pode enviar", three, null) as any).text).toMatch(/Tem 3 aprovações pendentes/);
    expect(voiceApproval("aprova a terceira", three, null)).toMatchObject({ kind: "decide", ids: ["cccc0000-0000"] });
    expect(voiceApproval(`aprovo ${approvalCode("bbbb0000-0000")}`, three, null)).toMatchObject({ kind: "decide", ids: ["bbbb0000-0000"], approve: true });
  });
  it("todas de uma vez lê de volta e espera confirmo", () => {
    const r = voiceApproval("aprova todas", three, null, 1000);
    expect(r).toMatchObject({ kind: "say", hold: { ids: ["aaaa0000-0000", "bbbb0000-0000", "cccc0000-0000"] } });
    expect(voiceApproval("confirmo", three, (r as any).hold, 2000)).toMatchObject({ kind: "decide", approve: true });
    expect(voiceApproval("confirmo", three, (r as any).hold, HOLD_MS + 2000)).toEqual({ kind: "none" });
  });
  it("pedido, pergunta ou frase longa não é decisão", () => {
    expect(voiceApproval("pode fazer um site novo pra loja do meu primo", one, null)).toEqual({ kind: "none" });
    expect(voiceApproval("como aprovar uma campanha no Meta?", one, null)).toEqual({ kind: "none" });
    expect(voiceApproval("bom dia", one, null)).toEqual({ kind: "none" });
    expect(voiceApproval("pode enviar", [], null)).toEqual({ kind: "none" }); // nothing pending: just a message
  });
  it("sem nada pendente, um 'aprova' explícito avisa", () => {
    expect(voiceApproval("aprova", [], null)).toMatchObject({ kind: "say", text: expect.stringMatching(/Não tem nada/) });
  });
});
