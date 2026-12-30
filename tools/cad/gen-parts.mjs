// Writes packages/shared/src/spatial-library-parts.ts from tools/cad/parts/*.json (the parts each library model really has).
import { readdirSync, readFileSync, writeFileSync, statSync } from "node:fs";
const dir = new URL("./parts/", import.meta.url), lib = new URL("../../apps/web/public/models/library/", import.meta.url);
const out = {};
for (const f of readdirSync(dir).filter((f) => f.endsWith(".json") && !f.endsWith(".sizes.json")).sort()) {
  const m = JSON.parse(readFileSync(new URL(f, dir), "utf8"));
  let sizes = {}; try { sizes = JSON.parse(readFileSync(new URL(f.replace(".json", ".sizes.json"), dir), "utf8")); } catch { /* built before sizes existed */ }
  const kb = (n) => { try { return Math.round(statSync(new URL(n, lib)).size / 1024); } catch { return 0; } };
  out[m.id] = {
    title: m.title,
    parts: m.parts.map((p) => ({ id: p.id, name: p.name, layer: p.layer, stage: p.stage, ...(p.minor ? { minor: true } : {}), ...(sizes[p.id] ? { size_mm: sizes[p.id].size_mm, material: sizes[p.id].material } : {}) })),
    drivers: Object.keys(m.extra?.drivers ?? {}),
    gears: m.extra?.gears ?? [],
    kb: { full: kb(`${m.id}.glb.gz`), lite: kb(`${m.id}.lite.glb.gz`) },
  };
}
const ts0 = `// Gerado por tools/cad/gen-parts.mjs a partir dos modelos construídos. Não editar à mão.\n/** As peças que cada modelo da biblioteca realmente tem (ids e nomes dos nós do arquivo). */\nexport const LIBRARY_PARTS = __BODY__ as const;\nexport type LibraryModelId = keyof typeof LIBRARY_PARTS;\n`;
// one part per line: readable diffs
const body = JSON.stringify(out, null, 1).replace(/\{\n\s+"id"[^}]+\}/g, (m) => m.replace(/\n\s*/g, " "));
writeFileSync(new URL("../../packages/shared/src/spatial-library-parts.ts", import.meta.url), ts0.replace("__BODY__", body));
console.log("spatial-library-parts.ts:", Object.keys(out).join(", "));
