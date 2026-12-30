import { z } from "zod";
import { LIBRARY_PARTS, type LibraryModelId } from "./spatial-library-parts";
/**
 * Spatial Director: the language the brain (GPT) uses to direct a 3D presentation. Declarative and validated:
 * a scene (what is on the table) and a script (what is said, and what the table does while it is said).
 * No code is ever executed from it. Units are millimetres, Y up, X = width, Z = depth.
 *
 * Honesty rules carried by the format:
 *  - representation says what the model is: an exact CAD, a compatible model, or an illustration.
 *  - an illustration is shown as one (badge on screen); its shapes and positions are approximate.
 *  - facts point to sources; a part without sourced facts shows only its name.
 */
const num = (min: number, max: number) => z.number().finite().min(min).max(max);
const vec3 = (min: number, max: number) => z.tuple([num(min, max), num(min, max), num(min, max)]);
const ID = /^[a-z0-9][a-z0-9_-]{0,39}$/;
const strip = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

export const SCENE_SHAPES = ["box", "rounded_box", "plate", "cylinder", "capsule", "sphere", "torus", "cone", "extrude"] as const;
export const SCENE_MATERIALS = ["plastic_matte", "plastic_gloss", "rubber", "metal", "aluminum", "copper", "pcb", "battery", "glass", "emissive"] as const;
export const REPRESENTATIONS = ["exact_cad", "engineering_reconstruction", "compatible_model", "illustrative"] as const;
export const REPRESENTATION_LABEL: Record<(typeof REPRESENTATIONS)[number], string> = {
  exact_cad: "Modelo CAD", engineering_reconstruction: "Reconstrução de engenharia: medidas documentadas, formas reconstruídas (não é o CAD do fabricante)",
  compatible_model: "Modelo compatível (não exato)", illustrative: "Representação ilustrativa: formas e posições aproximadas",
};
const LIB_IDS = Object.keys(LIBRARY_PARTS) as [LibraryModelId, ...LibraryModelId[]];

export const scenePart = z.object({
  id: z.string().regex(ID, "id: letras minúsculas, números, _ ou -"),
  name: z.string().min(1).max(80),
  shape: z.enum(SCENE_SHAPES),
  size: vec3(0.1, 5000).describe("mm: largura (x), altura (y), profundidade (z)"),
  at: vec3(-5000, 5000).describe("mm: centro da peça em relação ao centro do objeto"),
  rot: vec3(-360, 360).optional().describe("graus em x, y, z"),
  material: z.enum(SCENE_MATERIALS),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  radius: num(0.1, 500).optional().describe("rounded_box: raio do canto; torus: espessura do tubo"),
  outline: z.array(z.tuple([num(-5000, 5000), num(-5000, 5000)])).min(3).max(64).optional().describe("extrude: contorno visto de cima, pontos [x, z] em mm"),
  copies: z.array(vec3(-5000, 5000)).max(12).optional().describe("mais cópias da mesma forma nesta peça (ex.: 4 botões), deslocamentos em mm"),
  layer: z.enum(["exterior", "internal", "control"]).default("internal"),
  explode: vec3(-5000, 5000).optional().describe("mm: para onde a peça vai na vista explodida"),
  pivot: vec3(-5000, 5000).optional().describe("mm, relativo ao centro da peça: eixo de giro em demonstrações"),
  facts: z.array(z.string().min(1).max(220)).max(6).optional(),
  sources: z.array(z.number().int().min(0).max(30)).max(6).optional().describe("índices em scene.sources"),
});
export type ScenePart = z.infer<typeof scenePart>;

export const spatialScene = z.object({
  title: z.string().min(1).max(120),
  object: z.object({ name: z.string().min(1).max(120), manufacturer: z.string().max(80).optional(), model: z.string().max(80).optional(), recognized_from: z.enum(["camera", "text", "file"]).optional() }),
  representation: z.enum(REPRESENTATIONS),
  model: z.object({
    library: z.enum(LIB_IDS).optional().describe("modelo da biblioteca permanente do NOMAD (spatial_library): dispensa url, licença e crédito"),
    url: z.url().refine((u) => u.startsWith("https://"), "só https").optional(),
    format: z.enum(["glb", "gltf", "obj", "stl", "step"]).optional(),
    license: z.string().min(2).max(120).optional(), credit: z.string().min(2).max(200).optional(),
    part_map: z.array(z.object({ id: z.string().regex(ID), match: z.string().min(1).max(120), name: z.string().max(80).optional(),
      facts: z.array(z.string().min(1).max(220)).max(6).optional(), sources: z.array(z.number().int().min(0).max(30)).max(6).optional() })).max(120).optional(),
  }).refine((m) => !!m.library || (!!m.url && !!m.license && !!m.credit), "model: library, ou url + license + credit").optional(),
  parts: z.array(scenePart).max(120).optional(),
  sources: z.array(z.object({ title: z.string().min(1).max(160), url: z.url() })).min(1).max(30),
  notes: z.string().max(400).optional(),
  mode: z.enum(["presentation", "interactive"]).default("presentation").describe("interactive: o objeto fica na mesa para inspeção e manipulação (spatial_edit) até spatial_direct end"),
});
export type SpatialScene = z.infer<typeof spatialScene>;

const part = z.string().min(1).max(120);
const at_text = z.string().min(1).max(60).optional().describe("palavra da fala em que o efeito acontece (sincronizado com a voz)");
const motion = z.object({
  type: z.enum(["rotate", "translate", "spin", "vibrate"]),
  axis: z.enum(["x", "y", "z"]).default("x"),
  amount: num(-720, 720).optional().describe("rotate: graus; translate: mm; spin: voltas; vibrate: mm"),
  cycles: z.number().int().min(1).max(6).default(2),
  ms: z.number().int().min(300).max(6000).default(1200),
});
export const sceneCue = z.discriminatedUnion("action", [
  z.object({ action: z.literal("intro"), at_text }),
  z.object({ action: z.literal("frame"), at_text }),
  z.object({ action: z.literal("rotate"), degrees: num(-360, 360), at_text }),
  z.object({ action: z.literal("orbit"), yaw: num(-180, 180), pitch: num(-80, 80), at_text }),
  z.object({ action: z.literal("explode"), amount: num(0, 1).default(1), at_text }),
  z.object({ action: z.literal("assemble"), at_text }),
  z.object({ action: z.literal("present"), part, at_text }),
  z.object({ action: z.literal("highlight"), part, at_text }),
  z.object({ action: z.literal("isolate"), part, at_text }),
  z.object({ action: z.literal("show_all"), at_text }),
  z.object({ action: z.literal("dim_others"), part, opacity: num(0.03, 1).default(0.16), at_text }),
  z.object({ action: z.literal("focus"), part, at_text }),
  z.object({ action: z.literal("labels"), mode: z.enum(["all", "none"]), at_text }),
  z.object({ action: z.literal("info"), part, text: z.string().max(220).optional(), at_text }),
  z.object({ action: z.literal("demonstrate"), part, motion, with: z.array(z.object({ part, motion })).max(4).optional(), at_text }),
  // library models: their own kinematics, the shell see-through, parts off the table, more space between parts
  z.object({ action: z.literal("mechanism"), run: z.boolean().default(true), mechanism: z.string().max(40).optional().describe("id em spatial_library; sem isso, o primeiro"),
    gear: z.string().max(12).optional().describe("câmbio: 1..5, R ou N"), seconds: num(1, 60).optional(), at_text }),
  z.object({ action: z.literal("transparent"), part: part.describe('peça, ou "carcaça" para todas as peças externas'), opacity: num(0.03, 1).default(0.15), at_text }),
  z.object({ action: z.literal("remove"), part, at_text }),
  z.object({ action: z.literal("restore"), part: part.optional(), at_text }),
  z.object({ action: z.literal("spread"), factor: num(0.5, 2.2).default(1.5), at_text }),
  z.object({ action: z.literal("compare"), library: z.enum(LIB_IDS), at_text }),
]);
export type SceneCue = z.infer<typeof sceneCue>;
export const sceneStep = z.object({
  title: z.string().max(60).optional(),
  say: z.string().min(1).max(500).describe("o que o NOMAD fala nesta etapa (1 a 2 frases)"),
  cues: z.array(sceneCue).max(8).default([]),
});
export type SceneStep = z.infer<typeof sceneStep>;
export const spatialScript = z.array(sceneStep).min(1).max(40);

/** Checks what zod cannot: parts that exist, words that are really in the speech, honest sources. */
export function checkPresentation(scene: SpatialScene, script: z.infer<typeof spatialScript>) {
  const errors: string[] = [], warnings: string[] = [];
  if (scene.representation === "illustrative" && !scene.parts?.length) errors.push("Uma representação ilustrativa precisa de parts.");
  if (scene.representation !== "illustrative" && !scene.model) errors.push("Modelo CAD ou compatível precisa de model.url, licença e crédito.");
  const ids = new Set<string>();
  const lib = scene.model?.library ? LIBRARY_PARTS[scene.model.library] : null;
  if (lib) for (const p of lib.parts) ids.add(p.id);
  for (const p of scene.parts ?? []) {
    if (ids.has(p.id)) errors.push(`Peça repetida: ${p.id}.`);
    ids.add(p.id);
    if (p.shape === "extrude" && !p.outline) errors.push(`${p.id}: extrude precisa de outline.`);
    for (const s of p.sources ?? []) if (!scene.sources[s]) errors.push(`${p.id}: fonte ${s} não existe em sources.`);
    if (p.facts?.length && !p.sources?.length) warnings.push(`${p.id}: fatos sem fonte aparecem marcados como não verificados.`);
  }
  for (const m of scene.model?.part_map ?? []) ids.add(m.id);
  // a model file's own mesh names are only known when it loads: then the screen reports parts it did not find
  const known = (q: string) => (lib ? ids.has(q) || q === "carcaça" || q === "carcaca" : !scene.parts || ids.has(q) || scene.representation !== "illustrative");
  script.forEach((st, i) => {
    for (const c of st.cues) {
      const refs = "part" in c && c.part ? [c.part, ...("with" in c && c.with ? c.with.map((w) => w.part) : [])] : [];
      if (c.action === "mechanism" && !lib) errors.push(`Etapa ${i + 1}: mechanism só existe em modelos da biblioteca.`);
      for (const r of refs) if (!known(r)) errors.push(`Etapa ${i + 1}: peça "${r}" não está na cena.`);
      if (c.at_text && !strip(st.say).includes(strip(c.at_text))) warnings.push(`Etapa ${i + 1}: "${c.at_text}" não aparece na fala; o efeito acontece no início dela.`);
    }
  });
  return { errors, warnings };
}
