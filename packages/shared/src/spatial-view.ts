import { z } from "zod";
/**
 * Interactive engineering on the 3D table: the scene STATE (what is visible, how transparent, moved, exploded, cut…)
 * is kept on the server, the same for the Mac and the iPhone. The brain changes it with operations; each device
 * renders it and the narrating device confirms what it really shows. No code from the brain is ever run: only the
 * operations below, on component ids that exist in the model's tree.
 */
const num = (min: number, max: number) => z.number().finite().min(min).max(max);
const ids = z.array(z.string().min(1).max(160)).min(1).max(200);
const vec3 = z.tuple([num(-5000, 5000), num(-5000, 5000), num(-5000, 5000)]);

export const VIEW_OPS = ["isolate", "show", "hide", "opacity", "highlight", "explode", "assemble", "translate", "rotate", "focus", "clip", "wireframe", "mechanism", "select", "reset_parts"] as const;
export const viewOp = z.discriminatedUnion("op", [
  z.object({ op: z.literal("isolate"), ids }).describe("só estas peças visíveis; a câmera enquadra"),
  z.object({ op: z.literal("show"), ids: ids.optional(), all: z.boolean().optional() }),
  z.object({ op: z.literal("hide"), ids }),
  z.object({ op: z.literal("opacity"), value: num(0, 1).describe("0 = invisível, 1 = sólido"), ids: ids.optional(), all: z.boolean().optional(), except: ids.optional() })
    .describe("ids: estas peças; all: o objeto inteiro; except: todas menos estas"),
  z.object({ op: z.literal("highlight"), ids: ids.nullable() }),
  z.object({ op: z.literal("explode"), amount: num(0, 2).describe("0 montado, 1 vista explodida, até 2 = mais separado"), ids: ids.optional().describe("só estas peças ou subconjuntos"),
    mode: z.enum(["design", "radial", "x", "y", "z"]).default("design").describe("design: direções de desmontagem do modelo; radial: do centro; x/y/z: ao longo de um eixo") }),
  z.object({ op: z.literal("assemble"), ids: ids.optional().describe("remontagem parcial; sem ids, tudo") }),
  z.object({ op: z.literal("translate"), id: z.string(), mm: vec3.describe("deslocamento em mm (x, y para cima, z) a partir da posição original") }),
  z.object({ op: z.literal("rotate"), id: z.string(), axis: z.enum(["x", "y", "z"]), degrees: num(-360, 360).describe("giro em torno do centro da peça, a partir da orientação original") }),
  z.object({ op: z.literal("focus"), ids: ids.nullable().describe("null = o objeto inteiro") }),
  z.object({ op: z.literal("clip"), axis: z.enum(["x", "y", "z"]).nullable().describe("null desliga o corte"), at: num(0, 1).default(0.5).describe("posição do plano: 0 a 1 ao longo do objeto"), flip: z.boolean().default(false) }),
  z.object({ op: z.literal("wireframe"), on: z.boolean(), ids: ids.optional() }),
  z.object({ op: z.literal("mechanism"), run: z.boolean(), mechanism: z.string().max(40).optional(), gear: z.string().max(4).optional().describe("câmbio: 1-5, R ou N") }),
  z.object({ op: z.literal("select"), id: z.string().nullable() }),
  z.object({ op: z.literal("reset_parts"), ids: ids.optional().describe("volta posição, giro, opacidade e visibilidade originais; sem ids, todas") }),
]);
export type ViewOp = z.infer<typeof viewOp>;
export const viewOps = z.array(viewOp).min(1).max(40);

/** t: the edit that last touched the part (so a screen re-applies it even when the value did not change). */
export type PartView = { visible?: boolean; opacity?: number; offset?: [number, number, number]; rot?: { axis: "x" | "y" | "z"; degrees: number }; wire?: boolean; explode?: number; t?: number };
export type SceneView = {
  parts: Record<string, PartView>;
  explode: { amount: number; mode: "design" | "radial" | "x" | "y" | "z"; seq?: number };
  highlight: string[];
  selected: string | null;
  focus: string[] | null;
  clip: { axis: "x" | "y" | "z"; at: number; flip: boolean } | null;
  wireframe: boolean;
  mechanism: { running: boolean; mechanism?: string; gear?: string | null };
};
export const emptyView = (): SceneView => ({ parts: {}, explode: { amount: 0, mode: "design" }, highlight: [], selected: null, focus: null, clip: null, wireframe: false, mechanism: { running: false } });

/** A node of the model's assembly tree, as the brain sees it. */
export type ComponentNode = {
  id: string; name: string; parent: string | null; children: string[];
  kind: "assembly" | "part" | "subpart";
  synonyms?: string[]; en?: string; function?: string; material?: string; layer?: string;
  /** size of the component in the model (mm), only when the file's units are known */
  size_mm?: [number, number, number];
};

const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
/**
 * Components matching what the owner said ("a bateria", "os dois gatilhos", "the crankshaft"), best first, with a
 * score. Several close scores = ambiguous: the brain asks before acting.
 */
export function findComponents(tree: ComponentNode[], query: string) {
  const q = fold(query).replace(/\b(o|a|os|as|do|da|dos|das|de|the|esse|essa|essas|esses|este|esta|peca|pecas|part)\b/g, " ").replace(/\s+/g, " ").trim();
  if (!q) return [];
  const words = q.split(" ");
  const out = tree.map((n) => {
    const names = [n.name, n.id.replace(/[_~]/g, " "), n.en ?? "", ...(n.synonyms ?? [])].map(fold).filter(Boolean);
    let score = 0;
    for (const nm of names) {
      if (nm === q) score = Math.max(score, 100);
      else if (nm.startsWith(q) || q.startsWith(nm)) score = Math.max(score, 70);
      else {
        const hit = words.filter((w) => nm.split(" ").some((x) => x === w || (w.length > 3 && (x.startsWith(w) || w.startsWith(x.replace(/s$/, "")))))).length;
        if (hit) score = Math.max(score, Math.round((40 * hit) / words.length));
      }
    }
    return { id: n.id, name: n.name, kind: n.kind, parent: n.parent, score };
  }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score);
  return out.slice(0, 12);
}

/** Ids an operation refers to, expanded from assemblies to their parts. */
export function expandIds(tree: ComponentNode[], list: string[]) {
  const by = new Map(tree.map((n) => [n.id, n]));
  const out = new Set<string>(), missing: string[] = [];
  const add = (id: string) => { const n = by.get(id); if (!n) { missing.push(id); return; } if (n.kind === "assembly") n.children.forEach(add); else out.add(id); };
  list.forEach(add);
  return { ids: [...out], missing };
}

/** Applies operations to a view (pure): what the brain asked, checked against the tree. */
export function applyViewOps(view: SceneView, ops: ViewOp[], tree: ComponentNode[]) {
  const v: SceneView = structuredClone(view);
  const leaves = tree.filter((n) => n.kind !== "assembly").map((n) => n.id);
  const done: string[] = [], errors: string[] = [];
  // every edit gets a number; what it touches carries it, so a screen showing a presentation applies exactly that
  const seq = Math.max(v.explode.seq ?? 0, ...Object.values(v.parts).map((x) => x.t ?? 0)) + 1;
  const pv = (id: string) => { const x = (v.parts[id] ??= {}); x.t = seq; return x; };
  const pick = (list?: string[]) => { if (!list) return []; const r = expandIds(tree, list); if (r.missing.length) errors.push(`Não existe no modelo: ${r.missing.join(", ")}.`); return r.ids; };
  for (const o of ops) {
    switch (o.op) {
      case "isolate": { const keep = new Set(pick(o.ids)); if (!keep.size) break; for (const id of leaves) pv(id).visible = keep.has(id); v.focus = [...keep]; done.push(`isolou ${keep.size}`); break; }
      case "show": { const list = o.all || !o.ids ? leaves : pick(o.ids); for (const id of list) pv(id).visible = true; done.push(`mostrou ${list.length}`); break; }
      case "hide": { const list = pick(o.ids); for (const id of list) pv(id).visible = false; done.push(`ocultou ${list.length}`); break; }
      case "opacity": {
        const ex = new Set(pick(o.except));
        const list = o.all || (!o.ids && o.except) ? leaves.filter((id) => !ex.has(id)) : pick(o.ids);
        for (const id of list) pv(id).opacity = o.value;
        for (const id of ex) pv(id).opacity = 1;
        done.push(`opacidade ${Math.round(o.value * 100)}% em ${list.length}${ex.size ? ` (exceto ${ex.size})` : ""}`);
        break;
      }
      case "highlight": v.highlight = o.ids ? pick(o.ids) : []; done.push(o.ids ? `destacou ${v.highlight.length}` : "tirou o destaque"); break;
      case "explode": {
        if (o.ids) { const list = pick(o.ids); for (const id of list) pv(id).explode = o.amount; done.push(`separou ${list.length} peças (${o.amount})`); }
        else { v.explode = { amount: o.amount, mode: o.mode, seq }; for (const id of Object.keys(v.parts)) delete v.parts[id]!.explode; done.push(`explosão ${o.amount} (${o.mode})`); }
        if (o.ids) v.explode.mode = o.mode;
        break;
      }
      case "assemble": {
        if (o.ids) { const list = pick(o.ids); for (const id of list) pv(id).explode = 0; done.push(`remontou ${list.length}`); }
        else { v.explode = { ...v.explode, amount: 0, seq }; for (const p of Object.values(v.parts)) { delete p.explode; delete p.offset; delete p.rot; } done.push("remontou tudo"); }
        break;
      }
      case "translate": if (pick([o.id]).length) { pv(o.id).offset = o.mm; done.push(`moveu ${o.id}`); } break;
      case "rotate": if (pick([o.id]).length) { pv(o.id).rot = { axis: o.axis, degrees: o.degrees }; done.push(`girou ${o.id} ${o.degrees}°`); } break;
      case "focus": v.focus = o.ids ? pick(o.ids) : null; done.push(o.ids ? "enquadrou" : "enquadrou o objeto"); break;
      case "clip": v.clip = o.axis ? { axis: o.axis, at: o.at, flip: o.flip } : null; done.push(o.axis ? `corte em ${o.axis.toUpperCase()} a ${Math.round(o.at * 100)}%` : "sem corte"); break;
      case "wireframe": if (o.ids) { for (const id of pick(o.ids)) pv(id).wire = o.on; } else v.wireframe = o.on; done.push(`wireframe ${o.on ? "ligado" : "desligado"}`); break;
      case "mechanism": v.mechanism = o.run ? { running: true, mechanism: o.mechanism, gear: o.gear ?? null } : { running: false, gear: v.mechanism.gear ?? null }; done.push(o.run ? "mecanismo ligado" : "mecanismo parado"); break;
      case "select": v.selected = o.id && pick([o.id]).length ? o.id : null; done.push("selecionou"); break;
      case "reset_parts": { const list = o.ids ? pick(o.ids) : Object.keys(v.parts); for (const id of list) delete v.parts[id]; if (!o.ids) { v.highlight = []; v.focus = null; } done.push(`restaurou ${list.length}`); break; }
    }
  }
  // drop empty overrides so the state stays small
  for (const [id, p] of Object.entries(v.parts)) {
    if (p.visible === true) delete p.visible;
    if (p.opacity === 1) delete p.opacity;
    if (p.explode === undefined) delete p.explode;
    if (!Object.keys(p).length) delete v.parts[id];
  }
  return { view: v, done, errors };
}

/** What the brain reads about the scene: compact, with counts and only the parts that differ from the original. */
export function describeView(v: SceneView, tree: ComponentNode[]) {
  const leaves = tree.filter((n) => n.kind !== "assembly");
  const hidden = leaves.filter((n) => v.parts[n.id]?.visible === false).map((n) => n.id);
  const translucent = Object.fromEntries(leaves.filter((n) => v.parts[n.id]?.opacity !== undefined).map((n) => [n.id, v.parts[n.id]!.opacity!]));
  const moved = leaves.filter((n) => v.parts[n.id]?.offset || v.parts[n.id]?.rot).map((n) => ({ id: n.id, offset_mm: v.parts[n.id]!.offset, rotation: v.parts[n.id]!.rot }));
  const separated = Object.fromEntries(leaves.filter((n) => v.parts[n.id]?.explode !== undefined).map((n) => [n.id, v.parts[n.id]!.explode!]));
  return { visible: leaves.length - hidden.length, hidden, opacity: translucent, moved, explode: v.explode, separated_parts: separated, highlight: v.highlight, selected: v.selected,
    focus: v.focus, clip: v.clip, wireframe: v.wireframe || leaves.some((n) => v.parts[n.id]?.wire), mechanism: v.mechanism };
}
