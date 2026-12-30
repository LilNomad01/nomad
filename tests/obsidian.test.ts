import { describe, expect, it } from "vitest";
import { parseNote } from "@nomad/memory";

describe("notas do Obsidian", () => {
  it("lê título, [[links]] com alias e cabeçalho, #tags e frontmatter", () => {
    const n = parseNote("Projetos/Loja.md", "---\ntitle: Loja boxeshop\ntags: [cliente, ecommerce]\n---\nLigada a [[BRAIN]] e [[Projetos/Clientes|clientes]] e [[Decisões#frete]]. #prioridade #03m\n");
    expect(n.title).toBe("Loja boxeshop");
    expect(n.links).toEqual(["BRAIN", "Clientes", "Decisões"]);
    expect(n.tags.sort()).toEqual(["03m", "cliente", "ecommerce", "prioridade"]);
    expect(n.content.startsWith("Ligada")).toBe(true);
  });
  it("sem frontmatter usa o nome do arquivo", () => {
    expect(parseNote("A FAZERES.md", "- [ ] item").title).toBe("A FAZERES");
  });
});
