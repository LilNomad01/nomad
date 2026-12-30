/**
 * The permanent 3D library: every model's file, parts, sourced facts and presentation are consistent, and the
 * kinematics are exact for what they claim (V8 firing order, rods on their pins, gearbox ratios, escapement beat).
 */
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { LIBRARY, LIBRARY_PARTS, searchLibrary, type LibraryModelId } from "@nomad/shared";
import { parsePresentation } from "@nomad/orchestrator";
import { Rig, lobeLift, sliderS } from "../apps/web/app/lab/mechanism";

const IDS = Object.keys(LIBRARY_PARTS) as LibraryModelId[];
const glbJson = (file: string) => {
  const b = gunzipSync(readFileSync(`apps/web/public/models/library/${file}`));
  expect(b.toString("latin1", 0, 4)).toBe("glTF");
  const len = b.readUInt32LE(12);
  return JSON.parse(b.toString("utf8", 20, 20 + len)) as { nodes: { name?: string; extras?: Record<string, unknown> }[]; extensionsRequired?: string[] };
};
/** The motion nodes of a model, as three.js objects (what GLTFLoader gives the viewer), keyed by name. */
function rigOf(id: string) {
  const j = glbJson(`${id}.glb.gz`), root = new THREE.Group(), by = new Map<string, THREE.Object3D>();
  for (const n of j.nodes) {
    const o = new THREE.Object3D(); o.name = n.name ?? ""; Object.assign(o.userData, n.extras ?? {});
    if (n.extras?.nomadPart || n.extras?.nomadMotion) { root.add(o); by.set(o.name, o); }
  }
  // motion nodes belong to their part (the viewer finds the part by walking up)
  for (const o of [...by.values()]) if (o.userData.nomadMotion) { const part = by.get(String(j.nodes.find((n) => n.extras?.nomadId === o.name.split("~")[0])?.name)); if (part) part.add(o); }
  return { rig: new Rig(root), by };
}
const at = (o: THREE.Object3D, p: THREE.Vector3) => p.clone().applyMatrix4(o.matrix);

describe("biblioteca 3D", () => {
  it("tem os cinco modelos, com arquivo completo e leve, e as mesmas peças do catálogo", () => {
    expect(IDS.sort()).toEqual(["gearbox", "turbo", "turbofan", "v8", "watch"]);
    for (const id of IDS) {
      for (const f of [`${id}.glb.gz`, `${id}.lite.glb.gz`]) {
        const j = glbJson(f);
        expect(j.extensionsRequired).toContain("EXT_meshopt_compression");
        const parts = j.nodes.filter((n) => n.extras?.nomadPart).map((n) => n.extras!.nomadId).sort();
        expect(parts).toEqual(LIBRARY_PARTS[id].parts.map((p) => p.id).sort());
      }
      expect(LIBRARY[id], id).toBeTruthy();
    }
  });

  it("cada fato aponta para uma peça real e para fontes que existem; cada apresentação é válida", () => {
    for (const id of IDS) {
      const e = LIBRARY[id]!, ids = new Set<string>(LIBRARY_PARTS[id].parts.map((p) => p.id));
      for (const [part, f] of Object.entries(e.facts)) {
        expect(ids.has(part), `${id}: ${part}`).toBe(true);
        expect(f.sources.length, `${id}: ${part} sem fonte`).toBeGreaterThan(0);
        for (const s of f.sources) expect(e.sources[s], `${id}: fonte ${s}`).toBeTruthy();
      }
      for (const s of e.sources) expect(s.url).toMatch(/^https:\/\//);
      const scene = { title: e.title, object: e.object, representation: "engineering_reconstruction", model: { library: id }, sources: e.sources.slice(0, 1) };
      const p = parsePresentation({ scene }); // no script: the model's own
      expect(p.script.length).toBe(e.script.length);
      expect(p.warnings, `${id}: ${p.warnings.join(" | ")}`).toEqual([]);
      expect(p.script[0]!.cues[0]!.action).toBe("intro");
      expect(p.script.at(-1)!.cues.some((c) => c.action === "assemble")).toBe(true);
    }
  });

  it("recusa peças que o modelo não tem e mecanismo fora da biblioteca", () => {
    const scene = { title: "V8", object: { name: "V8" }, representation: "engineering_reconstruction", model: { library: "v8" }, sources: [{ title: "x", url: "https://example.com" }] };
    expect(() => parsePresentation({ scene, script: [{ say: "Olha o turbo.", cues: [{ action: "present", part: "rotor_turbina" }] }] })).toThrow(/rotor_turbina/);
    const ill = { title: "X", object: { name: "X" }, representation: "illustrative", parts: [{ id: "a", name: "A", shape: "box", size: [1, 1, 1], at: [0, 0, 0], material: "metal" }], sources: [{ title: "x", url: "https://example.com" }] };
    expect(() => parsePresentation({ scene: ill, script: [{ say: "Gira.", cues: [{ action: "mechanism", run: true }] }] })).toThrow(/biblioteca/);
  });

  it("encontra o modelo pelo que a câmera ou o dono disse", () => {
    expect(searchLibrary("motor V8 da GM")[0]?.id).toBe("v8");
    expect(searchLibrary("turbina de avião")[0]?.id).toBe("turbofan");
    expect(searchLibrary("turbo garrett")[0]?.id).toBe("turbo");
    expect(searchLibrary("caixa de câmbio manual")[0]?.id).toBe("gearbox");
    expect(searchLibrary("relógio mecânico")[0]?.id).toBe("watch");
    expect(searchLibrary("geladeira")).toEqual([]);
  });

  it("V8: a geometria do virabrequim e dos ressaltos reproduz a ordem de ignição 1-8-7-2-6-5-4-3", () => {
    const { rig, by } = rigOf("v8");
    const pistons = [...by.values()].filter((o) => /^pistao_\d~m$/.test(o.name));
    expect(pistons).toHaveLength(8);
    // compression TDC = piston at the top with both of its valves closed; collect them over two turns
    const fired: { n: number; a: number }[] = [];
    for (let a = 0; a < 720; a += 1) {
      for (const o of pistons) {
        const m = o.userData, n = Number(o.name.match(/\d/)![0]);
        const s = (x: number) => sliderS(m.phi0 + x, m.r, m.l);
        if (s(a) >= s(a - 1) && s(a) > s(a + 1)) { // top dead centre
          const valves = [...by.values()].filter((v) => v.name.startsWith("tuchos~" + n)).map((v) => lobeLift(a, v.userData.peak, v.userData.lift, v.userData.dur));
          if (valves.length === 2 && valves.every((l) => l < 0.01)) fired.push({ n, a });
        }
      }
    }
    expect(fired.map((f) => f.n)).toEqual([1, 8, 7, 2, 6, 5, 4, 3]);
    // every 90° of crank
    expect(fired.map((f) => f.a)).toEqual([0, 90, 180, 270, 360, 450, 540, 630]);
    // each rod's small end stays on its piston pin as the crank turns
    for (const deg of [0, 37, 133, 270, 451]) {
      rig.drivers.set("crank", deg); rig.apply();
      for (let n = 1; n <= 8; n++) {
        const pis = by.get(`pistao_${n}~m`)!, rod = by.get(`biela_${n}~m`)!, m = pis.userData;
        const pin0 = new THREE.Vector3(...(m.axis as [number, number, number])).multiplyScalar(sliderS(m.phi0, m.r, m.l)).add(new THREE.Vector3(rod.userData.x, 0, 0));
        expect(at(rod, pin0).distanceTo(at(pis, pin0))).toBeLessThan(1e-6);
      }
    }
  });

  it("câmbio: a árvore de saída gira nas relações documentadas em cada marcha (e para em neutro)", () => {
    const { rig, by } = rigOf("gearbox");
    const out = by.get("arvore_saida~m")!, p = new THREE.Vector3(0, 0, 10);
    const documented: Record<string, number> = { "1": 3.35, "2": 1.99, "3": 1.33, "4": 1.0, "5": 0.68, R: -3.15 };
    for (const [g, ratio] of Object.entries(documented)) {
      rig.engage(g); rig.step(1); rig.drivers.set("entrada", 0.36); rig.apply(); // input turned 0.36°
      const q = at(out, p), ang = Math.atan2(q.z, q.y) - Math.atan2(p.z, p.y);
      expect(0.36 / THREE.MathUtils.radToDeg(ang)).toBeCloseTo(ratio, 1);
    }
    rig.engage(null); rig.step(1); rig.drivers.set("entrada", 90); rig.apply();
    expect(at(out, p).distanceTo(p)).toBeLessThan(1e-9);
  });

  it("relógio: o balanço bate 5 vezes por segundo, a roda de escape avança meio dente por batida, os segundos 6° por segundo", () => {
    const { rig, by } = rigOf("watch");
    const esc = by.get("roda_escape~m")!, sec = by.get("ponteiros~segundo")!;
    const c = new THREE.Vector3(...(esc.userData.point as [number, number, number]));
    const tip = c.clone().add(new THREE.Vector3(2, 0, 0));
    const angle = (o: THREE.Object3D, center: THREE.Vector3, ref: THREE.Vector3) => { const q = at(o, ref).sub(center); const r = ref.clone().sub(center); return THREE.MathUtils.radToDeg(Math.atan2(q.y, q.x) - Math.atan2(r.y, r.x)); };
    rig.drivers.set("tempo", 360 * 1.0); rig.apply(); // 1 s: 5 beats → 5 × 12° = 60°
    expect(Math.abs(angle(esc, c, tip))).toBeCloseTo(60, 0);
    const sc = new THREE.Vector3(...(sec.userData.point as [number, number, number]));
    expect(angle(sec, sc, sc.clone().add(new THREE.Vector3(0, 3, 0)))).toBeCloseTo(-6, 1); // clockwise seen from the dial
  });
});
