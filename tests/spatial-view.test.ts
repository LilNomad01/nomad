/**
 * Interactive engineering on the 3D table: operations change the scene state for real (checked against the model's
 * tree), as one undoable step each, and the brain finds parts by what the owner said.
 */
import { describe, expect, it } from "vitest";
import { applyViewOps, describeView, emptyView, findComponents, libraryTree, viewOps, type SceneView } from "@nomad/shared";

const tree = libraryTree("v8");
const run = (v: SceneView, ops: unknown[]) => applyViewOps(v, viewOps.parse(ops), tree);

describe("estado da mesa 3D", () => {
  it("a árvore do V8 tem subconjuntos, peças com pai, função, sinônimos, material e tamanho", () => {
    const crank = tree.find((n) => n.id === "virabrequim")!;
    expect(crank.parent).toBe("g_rotativo");
    expect(crank.en).toBe("crankshaft");
    expect(crank.material).toBe("ferro fundido");
    expect(crank.size_mm![0]).toBeGreaterThan(500);
    const all = tree.filter((n) => n.kind === "part").map((n) => n.id).sort();
    const grouped = tree.filter((n) => n.kind === "assembly").flatMap((n) => n.children).sort();
    expect(grouped).toEqual(all); // every part in exactly one subassembly
    for (const id of ["turbo", "turbofan", "gearbox", "watch"] as const) {
      const t = libraryTree(id), parts = t.filter((n) => n.kind === "part");
      expect(parts.every((n) => n.parent && n.function), id).toBe(true);
    }
  });

  it("acha peças pelo que o dono disse, em português ou inglês, e aponta ambiguidade", () => {
    expect(findComponents(tree, "o virabrequim")[0]!.id).toBe("virabrequim");
    expect(findComponents(tree, "crankshaft")[0]!.id).toBe("virabrequim");
    expect(findComponents(tree, "comando de válvulas")[0]!.id).toBe("comando");
    const heads = findComponents(tree, "cabeçote").filter((h) => h.score >= 70 && h.kind === "part").map((h) => h.id).sort();
    expect(heads).toEqual(["cabecote_d", "cabecote_e"]); // two alike: the brain asks which
  });

  it("isolar, opacidade de uma peça, do conjunto inteiro e seletiva, esconder várias, explodir parte, corte e remontagem", () => {
    let v = emptyView();
    v = run(v, [{ op: "isolate", ids: ["virabrequim"] }]).view;
    expect(describeView(v, tree).visible).toBe(1);
    expect(v.focus).toEqual(["virabrequim"]);
    v = run(v, [{ op: "show", all: true }, { op: "opacity", value: 0.3, ids: ["cabecote_e"] }]).view;
    expect(describeView(v, tree).opacity).toEqual({ cabecote_e: 0.3 });
    v = run(v, [{ op: "opacity", value: 0.15, all: true, except: ["g_rotativo"] }]).view;
    const op = describeView(v, tree).opacity;
    expect(op.virabrequim).toBeUndefined(); expect(op.pistao_1).toBeUndefined(); expect(op.bloco).toBe(0.15);
    v = run(v, [{ op: "opacity", value: 1, all: true }, { op: "hide", ids: ["carter", "coletor_admissao", "tampa_valvulas_e"] }]).view;
    expect(describeView(v, tree).hidden.sort()).toEqual(["carter", "coletor_admissao", "tampa_valvulas_e"]);
    v = run(v, [{ op: "explode", amount: 0.6, ids: ["g_cabecotes"] }]).view;
    expect(Object.keys(describeView(v, tree).separated_parts)).toContain("comando");
    expect(describeView(v, tree).explode.amount).toBe(0);
    v = run(v, [{ op: "clip", axis: "x", at: 0.4 }]).view;
    expect(v.clip).toEqual({ axis: "x", at: 0.4, flip: false });
    v = run(v, [{ op: "assemble" }, { op: "clip", axis: null }]).view;
    expect(describeView(v, tree).separated_parts).toEqual({});
  });

  it("recusa peças que não existem, sem mudar nada", () => {
    const r = run(emptyView(), [{ op: "hide", ids: ["bateria"] }]);
    expect(r.errors[0]).toMatch(/bateria/);
    expect(r.view.parts).toEqual({});
  });
});
