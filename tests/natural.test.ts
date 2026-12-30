/** He never has to say "computador na nuvem". */
import { describe, expect, it } from "vitest";
import { cloudGoal, cloudOrder, desktopIntent } from "@nomad/shared";
describe("conversa natural", () => {
  it.each([["abre o instagram", "https://www.instagram.com"], ["NOMAD, abre o youtube pfvr", "https://www.youtube.com"], ["abre lystrat.com.br", "https://lystrat.com.br/"], ["entra no site da vercel", "https://vercel.com"], ["abre o mercado livre", "https://www.mercadolivre.com.br"]])("%s", (t, url) => expect(desktopIntent(t)).toMatchObject({ kind: "cloud", order: { op: "open", url } }));
  it.each(["abre o whatsapp", "abre o spotify", "abre o figma", "abre a calculadora"])("continua no Mac: %s", (t) => expect(desktopIntent(t)).toMatchObject({ kind: "mac" }));
  it.each(["abre o claude", "abre o chatgpt", "abre o proposta.pdf", "abre o terminal", "abre a porta"])("não inventa: %s", (t) => expect(desktopIntent(t)).toBeNull());
  it.each(["pesquisa o preço do iphone 17 pro", "procura um hotel em campos do jordão pra sexta", "compara o frete da loggi e da jadlog"])("web: %s", (t) => expect(cloudGoal(t)).toBeTruthy());
  it.each(["procura nos meus arquivos a proposta", "pesquisa na memória o que eu falei do drb", "faz uma pesquisa completa do mercado", "busca no obsidian a nota do nomad", "qual o preço do iphone?", "compara esses dois projetos", "procura"])("não é navegador: %s", (t) => expect(cloudGoal(t)).toBeNull());
  it.each(["abra outro video pfvr", "coloca outro vídeo", "outro vídeo dele", "NOMAD, abre mais um clipe"])("o próximo do mesmo assunto: %s", (t) => expect(cloudOrder(t)).toMatchObject({ op: "video", query: "" }));
});
