/**
 * Packs a raw CadQuery GLB into a library model for the NOMAD Spatial viewer.
 *   node tools/cad/pack.mjs <raw.glb> <parts.json> <out.glb>
 *
 * - regroups the items into parts (what is exploded and named) and motion nodes (what a mechanism moves);
 * - the model's own frame is CAD (mm, Z up); the root turns it to glTF (m, Y up);
 * - assigns physically based materials (metal, cast, polished, glass, ruby...) by name;
 * - smooths faceted gear and blade flanks (creased normals, 32°);
 * - deduplicates identical meshes (8 pistons are one mesh drawn 8 times), quantizes and compresses (meshopt).
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS, KHRMaterialsClearcoat, KHRMaterialsIOR, KHRMaterialsTransmission, KHRMaterialsVolume, KHRMaterialsSpecular } from "@gltf-transform/extensions";
import { dedup, prune, weld, meshopt, mergeDocuments, unpartition, join } from "@gltf-transform/functions";
import { MeshoptEncoder } from "meshoptimizer";

const [raw, partsPath, out] = process.argv.slice(2);
const raw2 = raw.replace(".raw.glb", ".raw2.glb");
const meta = JSON.parse(readFileSync(partsPath, "utf8"));

// color (sRGB hex), metalness, roughness, and optional clearcoat / transmission
const MATERIALS = {
  aluminum_cast: { c: "#a4a8ac", m: 1, r: 0.52 },
  aluminum_machined: { c: "#cdd1d5", m: 1, r: 0.24 },
  aluminum_dark: { c: "#6c7075", m: 1, r: 0.45 },
  iron_cast: { c: "#4d5054", m: 1, r: 0.66 },
  iron_ni_resist: { c: "#5b5752", m: 1, r: 0.6 },
  steel_forged: { c: "#7c8086", m: 1, r: 0.36 },
  steel_machined: { c: "#a9aeb4", m: 1, r: 0.22 },
  steel_polished: { c: "#d6dadf", m: 1, r: 0.08 },
  steel_dark: { c: "#2e3033", m: 0.85, r: 0.42 },
  chrome: { c: "#eef0f2", m: 1, r: 0.04 },
  zinc_plated: { c: "#b4b8b2", m: 1, r: 0.3 },
  titanium: { c: "#8c9097", m: 1, r: 0.32 },
  inconel: { c: "#6f6a63", m: 1, r: 0.4 },
  inconel_hot: { c: "#7a5f4d", m: 1, r: 0.44 },
  copper: { c: "#c07a45", m: 1, r: 0.3 },
  brass: { c: "#c9a45c", m: 1, r: 0.26 },
  gold: { c: "#e0b860", m: 1, r: 0.16 },
  rhodium: { c: "#d4d8dc", m: 1, r: 0.14 },
  blued_steel: { c: "#22357e", m: 1, r: 0.18, cc: 0.6 },
  ruby: { c: "#b0102a", m: 0, r: 0.04, tr: 0.55, ior: 1.76, att: "#7a0012", spec: 1 },
  sapphire: { c: "#ffffff", m: 0, r: 0.01, tr: 1, ior: 1.77, thick: 0.4 },
  composite_black: { c: "#1d1e20", m: 0, r: 0.5, cc: 0.15 },
  plastic_black: { c: "#151617", m: 0, r: 0.42 },
  plastic_gray: { c: "#5a5d61", m: 0, r: 0.5 },
  rubber: { c: "#111111", m: 0, r: 0.86 },
  ceramic: { c: "#efebe3", m: 0, r: 0.22, cc: 0.7 },
  moly_coating: { c: "#3b3c3f", m: 0.2, r: 0.62 },
  paint_black: { c: "#1b1c1e", m: 0.1, r: 0.48, cc: 0.35 },
  paint_white: { c: "#e9e7e2", m: 0, r: 0.4, cc: 0.5 },
  enamel_white: { c: "#f4f2ec", m: 0, r: 0.3, cc: 0.9 },
  dial_black: { c: "#0f1012", m: 0.1, r: 0.35, cc: 0.6 },
  lume: { c: "#e8ead8", m: 0, r: 0.5 },
  heat_blue: { c: "#4a5a86", m: 1, r: 0.3 },
  carbon: { c: "#1a1a1c", m: 0.2, r: 0.35, cc: 0.8 },
  copper_winding: { c: "#b5652e", m: 1, r: 0.28, cc: 0.4 },
  lamination: { c: "#5f6469", m: 1, r: 0.4 },
  magnet: { c: "#8a8f96", m: 1, r: 0.25 },
  fr4_green: { c: "#1f4d2e", m: 0, r: 0.45, cc: 0.3 },
};
const srgb = (h) => [1, 3, 5].map((i) => { const v = parseInt(h.slice(i, i + 2), 16) / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });

await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.encoder": MeshoptEncoder });
const doc = await io.read(raw);
if (existsSync(raw2)) { mergeDocuments(doc, await io.read(raw2)); await doc.transform(unpartition()); } // the coarse items (springs, cables), tessellated looser
const root = doc.getRoot();
const scenes = root.listScenes(), scene = scenes[0];
for (const extra of scenes.slice(1)) { for (const c of extra.listChildren()) { extra.removeChild(c); scene.addChild(c); } extra.dispose(); }

// --- materials ---
const cc = doc.createExtension(KHRMaterialsClearcoat), tx = doc.createExtension(KHRMaterialsTransmission), iorX = doc.createExtension(KHRMaterialsIOR), vol = doc.createExtension(KHRMaterialsVolume), specX = doc.createExtension(KHRMaterialsSpecular);
const mats = new Map();
function material(key) {
  if (mats.has(key)) return mats.get(key);
  const d = MATERIALS[key]; if (!d) throw new Error(`material desconhecido: ${key}`);
  const m = doc.createMaterial(key).setBaseColorFactor([...srgb(d.c), 1]).setMetallicFactor(d.m).setRoughnessFactor(d.r);
  if (d.cc) m.setExtension("KHR_materials_clearcoat", cc.createClearcoat().setClearcoatFactor(d.cc).setClearcoatRoughnessFactor(0.08));
  if (d.tr) {
    m.setExtension("KHR_materials_transmission", tx.createTransmission().setTransmissionFactor(d.tr));
    m.setExtension("KHR_materials_ior", iorX.createIOR().setIOR(d.ior ?? 1.5));
    const v = vol.createVolume().setThicknessFactor(d.thick ?? 1);
    if (d.att) v.setAttenuationColor(srgb(d.att)).setAttenuationDistance(1.5);
    m.setExtension("KHR_materials_volume", v);
    m.setDoubleSided(false);
  }
  if (d.spec) m.setExtension("KHR_materials_specular", specX.createSpecular().setSpecularFactor(d.spec));
  mats.set(key, m); return m;
}

// --- regroup: root (CAD → glTF) / part / motion / item ---
const oldRoots = scene.listChildren();
const items = [];
function walk(node, parentM) {
  const m = mul(parentM, node.getMatrix());
  const hit = /^(.+?)\|(.+?)\|(\d+)$/.exec(node.getName());
  if (hit && node.getMesh()) items.push({ node, part: hit[1], motion: hit[2], key: node.getName(), m });
  for (const c of node.listChildren()) walk(c, m);
}
// the assembly root carries the Z-up → Y-up turn; its children are in CAD space
for (const r of oldRoots) for (const c of r.listChildren()) walk(c, ident());

const model = doc.createNode(meta.id).setRotation([-Math.SQRT1_2, 0, 0, Math.SQRT1_2]).setScale([0.001, 0.001, 0.001]);
model.setExtras({ nomadModel: meta.id });
const partNodes = new Map(), motionNodes = new Map();
for (const p of meta.parts) {
  const n = doc.createNode(p.name).setExtras({ nomadPart: true, nomadId: p.id, nomadExplode: p.explode, nomadStage: p.stage, nomadLayer: p.layer, nomadMinor: p.minor });
  model.addChild(n); partNodes.set(p.id, n);
}
let smoothed = 0;
for (const it of items) {
  const pn = partNodes.get(it.part); if (!pn) throw new Error(`peça sem definição: ${it.part}`);
  const mk = `${it.part}~${it.motion}`;
  let mn = motionNodes.get(mk);
  if (!mn) { mn = doc.createNode(mk).setExtras({ nomadMotion: it.motion, ...(meta.motions[mk] ?? {}) }); pn.addChild(mn); motionNodes.set(mk, mn); }
  const info = meta.items[it.key];
  const node = doc.createNode(it.key).setMatrix(it.m).setMesh(it.node.getMesh());
  const mat = material(info.material);
  for (const prim of it.node.getMesh().listPrimitives()) prim.setMaterial(mat);
  if (info.smooth) { it.node.getMesh().setExtras({ smooth: true }); smoothed++; }
  mn.addChild(node);
}
// size of each part in the model (mm, CAD frame), from its vertices: what the viewer may state as the model's size
const sizes = {};
for (const it of items) {
  const pos = it.node.getMesh().listPrimitives()[0]?.getAttribute("POSITION"); if (!pos) continue;
  const mn = pos.getMin([]), mx = pos.getMax([]);
  const s = (sizes[it.part] ??= { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity], material: meta.items[it.key].material });
  for (const prim of it.node.getMesh().listPrimitives()) {
    const a = prim.getAttribute("POSITION"); const lo = a.getMin([]), hi = a.getMax([]);
    for (let k = 0; k < 8; k++) {
      const c = [k & 1 ? hi[0] : lo[0], k & 2 ? hi[1] : lo[1], k & 4 ? hi[2] : lo[2]], m = it.m;
      const w = [0, 1, 2].map((r) => m[r] * c[0] + m[4 + r] * c[1] + m[8 + r] * c[2] + m[12 + r]);
      for (let r = 0; r < 3; r++) { s.min[r] = Math.min(s.min[r], w[r]); s.max[r] = Math.max(s.max[r], w[r]); }
    }
  }
  void mn; void mx;
}
writeFileSync(out.replace(/\.glb$/, ".sizes.json"), JSON.stringify(Object.fromEntries(Object.entries(sizes).map(([k, s]) => [k, { size_mm: s.max.map((v, i) => +(v - s.min[i]).toFixed(1)), material: s.material }]))));
for (const r of oldRoots) { scene.removeChild(r); r.dispose(); }
scene.addChild(model);
for (const mesh of root.listMeshes()) if (mesh.getExtras().smooth) for (const prim of mesh.listPrimitives()) creased(prim, 32);

// one draw call per material in each moving group (the 128 chain plates become one mesh), shared meshes deduplicated
await doc.transform(prune(), dedup(), join({ keepMeshes: false, keepNamed: false }), weld(), dedup(), prune());
await MeshoptEncoder.ready;
await doc.transform(meshopt({ encoder: MeshoptEncoder, level: "medium" }));
await io.write(out, doc);
const tris = root.listMeshes().reduce((n, m) => n + m.listPrimitives().reduce((k, p) => k + (p.getIndices()?.getCount() ?? p.getAttribute("POSITION").getCount()) / 3, 0), 0);
console.log(`${out}: ${meta.parts.length} peças, ${items.length} itens, ${root.listMeshes().length} malhas únicas, ${Math.round(tris)} triângulos únicos, ${smoothed} suavizadas`);

// ---------- helpers ----------
function ident() { return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; }
function mul(a, b) { // column-major 4x4
  const o = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return o;
}
/** Per-corner normals averaged over the faces around a point within the crease angle (flat facets become smooth flanks). */
function creased(prim, deg) {
  const P = prim.getAttribute("POSITION").getArray(), idx = prim.getIndices()?.getArray();
  const n = idx ? idx.length : P.length / 3, cos = Math.cos((deg * Math.PI) / 180);
  const at = (k) => (idx ? idx[k] : k);
  const pos = new Float32Array(n * 3), fn = new Float32Array((n / 3) * 3);
  for (let t = 0; t < n / 3; t++) {
    const a = at(3 * t) * 3, b = at(3 * t + 1) * 3, c = at(3 * t + 2) * 3;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    let x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx; const l = Math.hypot(x, y, z) || 1;
    fn[3 * t] = x / l; fn[3 * t + 1] = y / l; fn[3 * t + 2] = z / l;
    for (const [j, s] of [[0, a], [1, b], [2, c]]) { pos[(3 * t + j) * 3] = P[s]; pos[(3 * t + j) * 3 + 1] = P[s + 1]; pos[(3 * t + j) * 3 + 2] = P[s + 2]; }
  }
  const key = (k) => `${Math.round(pos[3 * k] * 1e3)},${Math.round(pos[3 * k + 1] * 1e3)},${Math.round(pos[3 * k + 2] * 1e3)}`;
  const groups = new Map();
  for (let k = 0; k < n; k++) { const kk = key(k); let g = groups.get(kk); if (!g) groups.set(kk, (g = [])); g.push(k); }
  const nor = new Float32Array(n * 3);
  for (let k = 0; k < n; k++) {
    const t = Math.floor(k / 3); let x = 0, y = 0, z = 0;
    for (const j of groups.get(key(k))) { const u = Math.floor(j / 3); const d = fn[3 * t] * fn[3 * u] + fn[3 * t + 1] * fn[3 * u + 1] + fn[3 * t + 2] * fn[3 * u + 2]; if (d >= cos) { x += fn[3 * u]; y += fn[3 * u + 1]; z += fn[3 * u + 2]; } }
    const l = Math.hypot(x, y, z) || 1; nor[3 * k] = x / l; nor[3 * k + 1] = y / l; nor[3 * k + 2] = z / l;
  }
  // new accessors: the exporter shares one vertex buffer between the faces of a mesh (never write into it)
  const buffer = doc.getRoot().listBuffers()[0];
  prim.setAttribute("POSITION", doc.createAccessor().setType("VEC3").setArray(pos).setBuffer(buffer));
  prim.setAttribute("NORMAL", doc.createAccessor().setType("VEC3").setArray(nor).setBuffer(buffer));
  if (idx) prim.setIndices(null);
}
