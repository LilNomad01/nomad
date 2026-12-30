"use client";
/**
 * NOMAD Spatial engine: plain three.js (the same engine react-three-fiber wraps), imperative so commands and timed
 * animations stay precise. Everything shown comes from the file: part names, materials and sizes are read from the
 * real geometry. A model without inner geometry shows no inner parts: nothing is invented.
 * Renders on demand (only when something moved) to keep the GPU quiet.
 */
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { TransformControls } from "three/examples/jsm/controls/TransformControls.js";
import { CSS2DObject, CSS2DRenderer } from "three/examples/jsm/renderers/CSS2DRenderer.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { OBJLoader } from "three/examples/jsm/loaders/OBJLoader.js";
import { STLLoader } from "three/examples/jsm/loaders/STLLoader.js";
import { Rig } from "./mechanism";

export type Format = "glb" | "gltf" | "obj" | "stl" | "step";
export type PartInfo = { name: string; size: [number, number, number]; material?: string; meshes: number; triangles: number };
export type Note = { id: string; part: string; point: [number, number, number]; text: string };
export type Units = { label: string; toMm: number | null }; // null = the file does not say

const MAX_NAMES = 24;
const CYAN = 0x6fe3ff;
/** cubic-bezier(x1, y1, x2, y2) as a function of time 0..1 (Newton-Raphson on x, then y). */
export function bezier(x1: number, y1: number, x2: number, y2: number) {
  const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx, cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
  const X = (t: number) => ((ax * t + bx) * t + cx) * t, Y = (t: number) => ((ay * t + by) * t + cy) * t, dX = (t: number) => (3 * ax * t + 2 * bx) * t + cx;
  return (x: number) => {
    if (x <= 0) return 0; if (x >= 1) return 1;
    let t = x;
    for (let i = 0; i < 8; i++) { const e = X(t) - x, d = dX(t); if (Math.abs(e) < 1e-5 || Math.abs(d) < 1e-6) break; t -= e / d; }
    return Y(Math.min(1, Math.max(0, t)));
  };
}
export const EASE_IN = bezier(0.22, 1, 0.36, 1); // entrada / vista explodida (~75% do tempo desacelerando)
export const EASE_MOVE = bezier(0.4, 0, 0.2, 1); // transições e explosão das apresentações
export const EASE_CAMERA = bezier(0.65, 0, 0.35, 1); // câmera dirigida pelo GPT

type Part = {
  id: string; name: string; obj: THREE.Object3D; meshes: THREE.Mesh[]; base: THREE.Vector3; dirLocal: THREE.Vector3;
  label: CSS2DObject; edges: THREE.LineSegments[]; hidden: boolean; opacity: number; info: PartInfo;
  // engineering explode: each part leaves in its own removal order (stage) along its own direction
  ex: number; stage: number; minor: boolean; layer: string;
  // interactive engineering: other explode directions, the owner's own move and turn, wireframe
  dirs: Record<ExplodeMode, THREE.Vector3>; uPos: THREE.Vector3; uQuat: THREE.Quaternion; pivotD: THREE.Vector3; wire: boolean;
  // demonstrations move a part on top of its place: extra offset and turn, always undone at the end
  q0: THREE.Quaternion; mPos: THREE.Vector3; mQuat: THREE.Quaternion; leader: THREE.Line | null; glow: number;
};
export type CameraPose = { yaw: number; pitch: number; dist: number; part: string };
export type ExplodeMode = "design" | "radial" | "x" | "y" | "z";
/** The scene state from the server (see @nomad/shared spatial-view), as the engine applies it. */
export type ViewState = {
  parts: Record<string, { visible?: boolean; opacity?: number; offset?: [number, number, number]; rot?: { axis: "x" | "y" | "z"; degrees: number }; wire?: boolean; explode?: number; t?: number }>;
  explode: { amount: number; mode: ExplodeMode; seq?: number }; highlight: string[]; selected: string | null; focus: string[] | null;
  clip: { axis: "x" | "y" | "z"; at: number; flip: boolean } | null; wireframe: boolean; mechanism: { running: boolean; mechanism?: string; gear?: string | null };
};
/** A failure of the 3D view itself (not of the page): the screen shows it in place and can try again. */
export class SceneError extends Error { constructor(readonly kind: "webgl" | "context" | "load", message: string) { super(message); this.name = "SceneError"; } }
export type SceneState = {
  parts: { id: string; hidden: boolean; opacity: number; ex: number; uPos: [number, number, number]; uQuat: [number, number, number, number]; wire: boolean }[];
  exMode: ExplodeMode; spread: number; explodeP: number; selected: string | null;
  camera: { pos: [number, number, number]; target: [number, number, number] }; applied: ViewState | null; mechanism: boolean;
};
type Tween = { from: number; to: number; start: number; dur: number; ease: (x: number) => number; set: (v: number) => void; done?: () => void; view?: boolean };

export class LabEngine {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(40, 1, 0.01, 10_000);
  private renderer: THREE.WebGLRenderer;
  private labels = new CSS2DRenderer();
  private controls: OrbitControls;
  private gizmo: TransformControls;
  private root: THREE.Group | null = null;
  private parts: Part[] = [];
  private tweens: Tween[] = [];
  private dirty = true;
  private raf = 0;
  private radius = 1;
  private center = new THREE.Vector3();
  private grid: THREE.Group;
  private measure: THREE.Box3Helper | null = null;
  private notePins = new Map<string, CSS2DObject>();
  private explodeP = 0;
  selected: string | null = null;
  units: Units = { label: "unidades", toMm: null };
  onChange: () => void = () => {};
  onPick: (part: string | null, point: THREE.Vector3 | null) => void = () => {};
  mode: "select" | "annotate" | "move" = "select";
  private keyLight!: THREE.DirectionalLight;
  private rimLight!: THREE.DirectionalLight;
  private stage: THREE.Group | null = null;
  private spread = 1;
  private staged = false;
  private exMode: ExplodeMode = "design";
  private clipPlane: THREE.Plane | null = null;
  private clipKey = "";
  private clipLocal: THREE.Plane | null = null;
  /** how much the object rises while it comes apart, so parts that leave downwards stay above the table */
  private lift = 0;
  private enterY = 0;
  private rig: Rig | null = null;
  private lastT = performance.now();
  private slow = { frames: 0, time: 0, steps: 0 };
  /** what is drawn: "high" (shadows, full resolution) or lower steps when this device is slow */
  quality: "high" | "medium" | "low" = "high";

  constructor(private host: HTMLElement) {
    try { this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: "high-performance" }); }
    catch { throw new SceneError("webgl", "O navegador recusou um novo contexto 3D (WebGL) agora: há outras cenas 3D abertas ou a GPU está ocupada."); }
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.setClearColor(0x000000, 1);
    host.appendChild(this.renderer.domElement);
    this.labels.domElement.className = "lab-labels";
    host.appendChild(this.labels.domElement);

    this.buildEnvironment();
    this.scene.environmentIntensity = 1.15;
    const key = new THREE.DirectionalLight(0xfff4e8, 1.9); key.position.set(3, 5, 4); this.scene.add(key); this.scene.add(key.target);
    key.castShadow = true; key.shadow.mapSize.set(2048, 2048); key.shadow.radius = 4; key.shadow.bias = -0.0003; key.shadow.normalBias = 0.02;
    const rim = new THREE.DirectionalLight(0xdbe8ff, 0.9); rim.position.set(-4, 2, -5); this.scene.add(rim); // cool edge light, not neon
    this.keyLight = key; this.rimLight = rim;
    const fill = new THREE.HemisphereLight(0xcfdfff, 0x050608, 0.25); this.scene.add(fill);
    this.renderer.shadowMap.enabled = true; this.renderer.shadowMap.type = THREE.PCFShadowMap; // soft edges from shadow.radius

    this.grid = new THREE.Group();
    const g = new THREE.PolarGridHelper(1, 24, 8, 96, CYAN, CYAN);
    (g.material as THREE.Material).transparent = true; (g.material as THREE.Material & { opacity: number }).opacity = 0.06;
    this.grid.add(g); this.scene.add(this.grid);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true; this.controls.dampingFactor = 0.09;
    this.controls.addEventListener("change", () => (this.dirty = true));
    this.gizmo = new TransformControls(this.camera, this.renderer.domElement);
    this.gizmo.setSize(0.7);
    this.gizmo.addEventListener("dragging-changed", (e) => { this.controls.enabled = !(e as unknown as { value: boolean }).value; });
    this.gizmo.addEventListener("objectChange", () => { this.rebaseMoved(); this.clearMeasure(); this.dirty = true; });
    this.scene.add(this.gizmo.getHelper());

    this.renderer.domElement.addEventListener("pointerdown", this.down);
    this.renderer.domElement.addEventListener("pointerup", this.up);
    this.renderer.domElement.addEventListener("webglcontextlost", this.lost);
    this.renderer.domElement.addEventListener("webglcontextrestored", this.restored);
    this.resize();
    this.ro = new ResizeObserver(() => this.resize()); this.ro.observe(host);
    this.loop();
  }
  private ro: ResizeObserver;
  /** realistic materials without downloading anything: a dark photo studio with soft boxes (reflections on metal) */
  private buildEnvironment() {
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const studio = studioEnvironment();
    const old = this.scene.environment;
    this.scene.environment = pmrem.fromScene(studio, 0.02).texture;
    old?.dispose();
    studio.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); } });
    pmrem.dispose();
  }
  // ---------- the GPU can take the 3D context away (memory, too many 3D views, the app in the background) ----------
  /** "lost": drawing stopped, waiting for the browser to give it back; "restored": back, same scene; "dead": not given back. */
  onContext: (s: "lost" | "restored" | "dead") => void = () => {};
  private lostTimer: ReturnType<typeof setTimeout> | undefined;
  private disposed = false;
  get contextLost() { return this.renderer.getContext().isContextLost(); }
  private lost = () => {
    // three.js already keeps the context restorable (preventDefault); the scene graph stays as it is
    this.onContext("lost");
    clearTimeout(this.lostTimer);
    this.lostTimer = setTimeout(() => { if (!this.disposed && this.contextLost) this.onContext("dead"); }, 3000);
  };
  private restored = () => {
    clearTimeout(this.lostTimer);
    // geometry, textures and shadows are uploaded again by three.js; the studio light was drawn into the GPU: draw it again
    this.buildEnvironment();
    this.dirty = true; this.onContext("restored");
  };
  /** For tests and diagnostics: what the GPU still holds. */
  get gpu() { const i = this.renderer.info; return { geometries: i.memory.geometries, textures: i.memory.textures, programs: i.programs?.length ?? 0, calls: i.render.calls }; }

  // ---------- loading ----------
  async load(data: ArrayBuffer, format: Format, name: string, resourceUrl?: string) {
    this.clear();
    let obj: THREE.Object3D, assoc: Map<THREE.Object3D, { meshes?: number; primitives?: number }> | null = null;
    if (format === "glb" || format === "gltf") {
      const loader = new GLTFLoader();
      const draco = new DRACOLoader(); draco.setDecoderPath("/draco/");
      loader.setDRACOLoader(draco); loader.setMeshoptDecoder(MeshoptDecoder);
      const gltf = await loader.parseAsync(data, resourceUrl ?? "");
      obj = gltf.scene; assoc = gltf.parser.associations as unknown as Map<THREE.Object3D, { meshes?: number; primitives?: number }>;
      this.units = { label: "m", toMm: 1000 }; // glTF is defined in meters
      // library models carry their engineering data on the nodes: explode direction (mm, in the model frame) and order
      obj.traverse((o) => { const e = o.userData.nomadExplode; if (Array.isArray(e)) o.userData.nomadExplode = new THREE.Vector3(e[0], e[1], e[2]); });
    } else if (format === "obj") {
      obj = new OBJLoader().parse(new TextDecoder().decode(data));
      this.units = { label: "unidades do arquivo", toMm: null };
    } else if (format === "stl") {
      const geo = new STLLoader().parse(data); geo.computeVertexNormals();
      obj = new THREE.Group(); const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0xb8c2cc, metalness: 0.55, roughness: 0.35 }));
      m.name = name.replace(/\.stl$/i, ""); obj.add(m);
      this.units = { label: "unidades do arquivo (geralmente mm)", toMm: null };
    } else {
      obj = await loadStep(data);
      this.units = { label: "mm", toMm: 1 };
    }
    this.root = new THREE.Group(); this.root.name = name; this.root.add(obj);
    this.scene.add(this.root);
    this.collectParts(assoc);
    for (const p of this.parts) p.obj.userData.nomadOrig = p.base.clone(); // where each part was in the file
    this.staged = this.parts.some((p) => p.stage > 0);
    this.root.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
    const rig = new Rig(this.root); this.rig = rig.size ? rig : null;
    this.frame(true);
    this.dirty = true; this.onChange();
  }

  /** Several library models side by side, at real scale (comparison): each keeps its parts, named with its title. */
  async loadMany(models: { data: ArrayBuffer; name: string }[]) {
    const loader = new GLTFLoader(); loader.setMeshoptDecoder(MeshoptDecoder);
    const objs: THREE.Object3D[] = [];
    for (const m of models) {
      const g = await loader.parseAsync(m.data, "");
      g.scene.traverse((o) => { const e = o.userData.nomadExplode; if (Array.isArray(e)) o.userData.nomadExplode = new THREE.Vector3(e[0], e[1], e[2]); if (o.userData.nomadPart) { o.userData.nomadId = `${m.name}:${o.userData.nomadId}`; } });
      g.scene.name = m.name; objs.push(g.scene);
    }
    this.clear();
    this.units = { label: "m", toMm: 1000 };
    this.root = new THREE.Group(); this.root.name = models.map((m) => m.name).join(" × ");
    let x = 0;
    for (const o of objs) { // in a row, 15% of the larger one apart, standing on the same floor
      const b = new THREE.Box3().setFromObject(o), s = b.getSize(new THREE.Vector3());
      o.position.x += x - b.min.x; o.position.y -= b.min.y; o.position.z -= (b.min.z + b.max.z) / 2; x += s.x + Math.max(s.x, s.y) * 0.15;
      this.root.add(o);
    }
    this.scene.add(this.root);
    this.collectParts(null);
    for (const p of this.parts) p.obj.userData.nomadOrig = p.base.clone();
    this.staged = this.parts.some((p) => p.stage > 0);
    this.root.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
    const rig = new Rig(this.root); this.rig = rig.size ? rig : null;
    this.frame(true);
    this.dirty = true; this.onChange();
  }

  /** An object already built (an illustrative scene): same parts, explode and labels as a file. */
  loadObject(obj: THREE.Object3D, name: string, units: Units) {
    this.clear();
    this.units = units;
    this.root = new THREE.Group(); this.root.name = name; this.root.add(obj);
    this.scene.add(this.root);
    this.collectParts(null);
    for (const p of this.parts) p.obj.userData.nomadOrig = p.base.clone();
    this.staged = false; this.rig = null;
    this.frame(true);
    this.dirty = true; this.onChange();
  }

  /** A part = one mesh as the file defines it (a glTF mesh with several primitives stays one part). */
  private collectParts(assoc: Map<THREE.Object3D, { meshes?: number; primitives?: number }> | null) {
    const taken = new Set<THREE.Object3D>(); const objs: THREE.Object3D[] = [];
    this.root!.traverse((o) => {
      if (taken.has(o)) return;
      const a = assoc?.get(o);
      // a glTF mesh: one primitive = the Mesh itself; several = a Group of Meshes (taken whole, children skipped)
      const isMeshNode = o.userData.nomadPart ? true : a ? a.meshes !== undefined : (o as THREE.Mesh).isMesh;
      if (isMeshNode) { objs.push(o); o.traverse((c) => taken.add(c)); }
    });
    this.root!.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(this.root!); box.getCenter(this.center);
    this.radius = Math.max(box.getSize(new THREE.Vector3()).length() / 2, 1e-4);
    const used = new Map<string, number>();
    objs.forEach((o, i) => {
      const meshes: THREE.Mesh[] = []; o.traverse((c) => { if ((c as THREE.Mesh).isMesh) meshes.push(c as THREE.Mesh); });
      if (!meshes.length) return;
      // each part gets its own material copy, so transparency on one never changes another
      for (const m of meshes) { m.material = Array.isArray(m.material) ? m.material.map((x) => x.clone()) : m.material.clone(); for (const x of Array.isArray(m.material) ? m.material : [m.material]) x.userData.orig = { side: x.side, wireframe: (x as THREE.MeshStandardMaterial).wireframe }; }
      let nm = (o.name || o.parent?.name || `peça ${i + 1}`).replace(/_/g, " ").trim();
      const k = (used.get(nm) ?? 0) + 1; used.set(nm, k); if (k > 1) nm = `${nm} ${k}`;
      const pb = new THREE.Box3().setFromObject(o); const pc = pb.getCenter(new THREE.Vector3()); const size = pb.getSize(new THREE.Vector3());
      // explode direction: from the model center to this part's center (parts at the center go up, spread by index)
      let dir = pc.clone().sub(this.center);
      if (dir.length() < this.radius * 0.04) dir.set(Math.cos(i * 2.4) * 0.35, 1, Math.sin(i * 2.4) * 0.35);
      dir.normalize().multiplyScalar(this.radius * (0.4 + Math.min(pc.distanceTo(this.center) / this.radius, 1) * 0.5));
      const radial = dir.clone();
      // a scene that says where each part goes when exploded (the brain laid it out) wins over the radial rule
      if (o.userData.nomadExplode) dir = o.parent!.localToWorld((o.userData.nomadExplode as THREE.Vector3).clone().add(o.position)).sub(o.parent!.localToWorld(o.position.clone()));
      const parent = o.parent!; const a0 = parent.worldToLocal(pc.clone()); const a1 = parent.worldToLocal(pc.clone().add(dir));
      const toLocal = (w: THREE.Vector3) => parent.worldToLocal(pc.clone().add(w)).sub(parent.worldToLocal(pc.clone()));
      const rel = pc.clone().sub(this.center), axial = (k: "x" | "y" | "z") => { const v = new THREE.Vector3(); v[k] = rel[k] * 1.4 + Math.sign(rel[k] || 1) * this.radius * 0.08; return toLocal(v); };
      const dirs = { design: a1.clone().sub(a0), radial: toLocal(radial), x: axial("x"), y: axial("y"), z: axial("z") } as Record<ExplodeMode, THREE.Vector3>;
      const div = document.createElement("div"); div.className = "lab-tag"; div.textContent = nm;
      const label = new CSS2DObject(div); label.position.copy(o.worldToLocal(pc.clone())); label.visible = false; o.add(label);
      const tris = meshes.reduce((n, m) => n + ((m.geometry.index?.count ?? m.geometry.attributes.position!.count) / 3), 0);
      const mat = (Array.isArray(meshes[0]!.material) ? meshes[0]!.material[0] : meshes[0]!.material) as THREE.Material;
      this.parts.push({ id: String(o.userData.nomadId ?? nm), name: nm, obj: o, meshes, base: o.position.clone(), dirLocal: a1.sub(a0), label, edges: [], hidden: false, opacity: 1,
        ex: 0, stage: Number(o.userData.nomadStage ?? 0), minor: !!o.userData.nomadMinor, layer: String(o.userData.nomadLayer ?? "internal"),
        dirs, uPos: new THREE.Vector3(), uQuat: new THREE.Quaternion(), pivotD: a0.clone().sub(o.position), wire: false,
        q0: o.quaternion.clone(), mPos: new THREE.Vector3(), mQuat: new THREE.Quaternion(), leader: null, glow: 0,
        info: { name: nm, size: [size.x, size.y, size.z], material: mat?.name || undefined, meshes: meshes.length, triangles: Math.round(tris) } });
    });
    // the lowest point once everything is apart: the whole object rises by what would go under the table
    let low = box.min.y;
    for (const p of this.parts) {
      const par = p.obj.parent!, w0 = par.localToWorld(p.base.clone()), w1 = par.localToWorld(p.base.clone().add(p.dirLocal));
      low = Math.min(low, new THREE.Box3().setFromObject(p.obj).min.y + (w1.y - w0.y));
    }
    this.lift = Math.max(0, box.min.y - low);
  }
  /** The object's height on the table: its entrance and the rise that keeps an exploded view above the table. */
  private placeRoot() {
    if (!this.root) return;
    const y = this.enterY + this.lift * this.explodeP * this.spread, dy = y - this.root.position.y;
    if (Math.abs(dy) < 1e-9) return;
    this.root.position.y = y; this.controls.target.y += dy; this.camera.position.y += dy;
  }

  private clear() {
    this.clipKey = ""; this.clipPlane = null; this.clipLocal = null; this.applied = null; this.exMode = "design";
    this.tweens = []; this.explodeP = 0; this.exTarget = 0; this.selected = null; this.gizmo.detach(); this.spread = 1; this.rig = null; this.lift = 0; this.enterY = 0;
    if (this.measure) { this.scene.remove(this.measure); this.measure = null; }
    this.notePins.clear();
    if (this.root) {
      this.root.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh || (o as THREE.Line).isLine) { m.geometry.dispose(); (Array.isArray(m.material) ? m.material : [m.material]).forEach((x) => x.dispose()); } });
      this.root.traverse((o) => { if (o instanceof CSS2DObject) o.element.remove(); });
      this.scene.remove(this.root);
    }
    this.root = null; this.parts = [];
    for (const t of this.labelTimers.splice(0)) clearTimeout(t);
    if (this.keyLight) { this.keyLight.intensity = 1.9; this.rimLight.intensity = 0.9; }
  }

  // ---------- reading ----------
  get partList(): PartInfo[] { return this.parts.map((p) => p.info); }
  get exploded() { return this.explodeP; }
  /** Where the explosion is going (a relative "more"/"less" counts from there, not from the middle of the motion). */
  get explodeTarget() { return this.exTarget; }
  private exTarget = 0;
  get hasModel() { return !!this.root; }
  hiddenParts() { return this.parts.filter((p) => p.hidden).map((p) => p.name); }
  opacityOf(name: string) { return this.find(name)?.opacity ?? 1; }
  /** Size in the file's units, written for people (mm/cm when the file says its units). */
  sizeText(size: [number, number, number]) {
    if (this.units.toMm == null) return `${size.map((v) => +v.toPrecision(3)).join(" × ")} ${this.units.label}`;
    const mm = size.map((v) => v * this.units.toMm!); const big = Math.max(...mm);
    return big >= 1000 ? `${mm.map((v) => (v / 1000).toFixed(2)).join(" × ")} m` : big >= 100 ? `${mm.map((v) => (v / 10).toFixed(1)).join(" × ")} cm` : `${mm.map((v) => v.toFixed(1)).join(" × ")} mm`;
  }
  /** "botão" finds "Button Metal" only if written so; matching is by the file's own names, accent- and case-insensitive. */
  find(q: string | null | undefined): Part | undefined {
    if (!q) return undefined;
    const n = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").trim();
    const t = n(q);
    return this.parts.find((p) => p.id === q) ?? this.parts.find((p) => n(p.name) === t) ?? this.parts.find((p) => n(p.name).startsWith(t)) ?? this.parts.find((p) => n(p.name).includes(t))
      ?? this.parts.find((p) => t.split(/\s+/).every((w) => n(p.name).includes(w)));
  }

  /**
   * Every part a phrase points to: one part by its name, several by a word they share ("engrenagens"), or a layer
   * the model marks ("carcaça" = the outer shell, "mecanismo interno" = everything inside it). Empty = nothing matches.
   */
  findAll(q: string | null | undefined): string[] {
    if (!q) return [];
    const n = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[.,!?]/g, "").trim();
    const t = n(q).replace(/^(o|a|os|as|do|da|dos|das|esse|essa|esses|essas|este|esta|todo|toda|todos|todas)\s+/, "");
    const outer = this.parts.filter((p) => p.layer === "exterior");
    if (outer.length && /^(a )?(carcaca|casca|capa|carenagem|caixa|involucro|parte externa|externa|exterior|cobertura)( externa)?$/.test(t)) return outer.map((p) => p.name);
    if (outer.length && /^(mecanismo( interno)?|interno|parte interna|partes internas|miolo|por dentro|interior|o que tem dentro)$/.test(t)) return this.parts.filter((p) => p.layer !== "exterior").map((p) => p.name);
    const exact = this.parts.find((p) => p.id === q || n(p.name) === t); if (exact) return [exact.name];
    // a plural or a shared word: all parts whose name has every word of it (both sides in the singular, whole words:
    // "pontes" finds the three bridges, not the hands — "ponteiros")
    const sing = (w: string) => /ns$/.test(w) ? w.slice(0, -2) + "m" : /oes$|aes$/.test(w) ? w.slice(0, -3) + "ao" : /[rzl]es$/.test(w) ? w.slice(0, -2) : /[aeiou]s$/.test(w) ? w.slice(0, -1) : w;
    const words = t.split(/\s+/).filter((w) => w.length > 2 && !["com", "das", "dos", "que", "para", "pecas", "peca"].includes(w)).map(sing);
    const many = words.length ? this.parts.filter((p) => { const pw = n(p.name).split(/[^a-z0-9]+/).map(sing); return words.every((w) => pw.includes(w)); }) : [];
    if (many.length > 1) return many.map((p) => p.name);
    const one = this.find(q); return one ? [one.name] : many.map((p) => p.name);
  }
  /** Shows only these parts and frames them (several at once: a subassembly, the inside of a model). */
  isolateMany(names: string[]) {
    const keep = new Set(names); if (!keep.size) return 0;
    this.clearMeasure();
    for (const p of this.parts) this.setHidden(p, !keep.has(p.name));
    if (keep.size === 1) this.select(names[0]!); else this.select(null);
    this.frameParts(names); this.onChange(); return keep.size;
  }
  /** "Remonta tudo": together, everything visible and solid again (the camera and the mechanism stay as they are). */
  restoreAll() {
    this.explode(0); if (Math.abs(this.spread - 1) > 1e-3) this.spreadTo(1, 600);
    for (const p of this.parts) { this.stopKey(`remove:${p.id}`); this.setHidden(p, false); p.mPos.set(0, 0, 0); this.placePart(p); if (p.opacity < 0.999) this.transparent(p.name, 1); }
    this.onChange();
  }
  /** What the lab shows now, as the brain needs it to act on the real scene. */
  labScene() {
    const pose = this.cameraPose(), pct = (v: number) => Math.round(v * 100);
    return {
      parts: this.parts.length, visible: this.parts.filter((p) => !p.hidden).length,
      hidden: this.parts.filter((p) => p.hidden).map((p) => p.name),
      opacity: Object.fromEntries(this.parts.filter((p) => !p.hidden && p.opacity < 0.995).map((p) => [p.name, pct(p.opacity)])),
      selected: this.selected, explode: pct(this.explodeP), spread: +this.spread.toFixed(2),
      camera: { yaw: pose.yaw, pitch: pose.pitch, distance: pose.dist },
      mechanism: this.rig ? (this.rig.running ? "rodando" : "parado") : null,
      shell: this.parts.filter((p) => p.layer === "exterior").map((p) => p.name),
    };
  }
  /** One line a person (or the brain) can check against the screen. */
  stateLine() {
    const s = this.labScene(), op = Object.entries(s.opacity);
    return `Tela: ${s.visible}/${s.parts} peças visíveis; explosão ${s.explode}%${s.spread !== 1 ? ` (afastamento ${s.spread}x)` : ""}`
      + `${op.length ? `; opacidade: ${op.slice(0, 8).map(([k, v]) => `${k} ${v}%`).join(", ")}${op.length > 8 ? ` e mais ${op.length - 8}` : ""}` : ""}`
      + `${s.selected ? `; selecionada: ${s.selected}` : ""}${s.mechanism ? `; mecanismo ${s.mechanism}` : ""}.`;
  }

  // ---------- actions ----------
  select(name: string | null) {
    for (const p of this.parts) { p.edges.forEach((e) => { e.parent?.remove(e); e.geometry.dispose(); }); p.edges = []; if (this.explodeP < 0.01) p.label.visible = false; }
    const p = this.find(name); this.selected = p?.name ?? null;
    if (p) {
      for (const m of p.meshes) {
        const e = new THREE.LineSegments(new THREE.EdgesGeometry(m.geometry, 32), new THREE.LineBasicMaterial({ color: CYAN, transparent: true, opacity: 0.85 }));
        e.raycast = () => {}; m.add(e); p.edges.push(e);
      }
      p.label.visible = true;
      if (this.mode === "move") this.gizmo.attach(p.obj);
    } else this.gizmo.detach();
    this.dirty = true; this.onChange(); return p?.name ?? null;
  }
  /** 0 = assembled, 1 = fully exploded. Interruptible: always eases from where it is now. */
  explode(target = 1, o: { delay?: number; dur?: number; ease?: (x: number) => number; labelStart?: number; labelSpan?: number; labels?: boolean; staged?: boolean } = {}) {
    this.clearMeasure();
    target = Math.min(1, Math.max(0, target)); this.exTarget = target;
    this.tweens = this.tweens.filter((t) => (t as Tween & { key?: string }).key !== "explode"); // a new command takes over mid-way
    for (const t of this.labelTimers.splice(0)) clearTimeout(t);
    const from = this.explodeP, span = Math.abs(target - from); if (span < 1e-3) return;
    const now = performance.now();
    const opening = target > from;
    const delay = o.delay ?? (opening ? 200 : 0), dur = (o.dur ?? 1200) * (o.dur ? 1 : span), ease = o.ease ?? EASE_IN;
    if (this.staged && o.staged !== false) {
      // engineering disassembly: parts leave in the order they come off (covers, then heads… the block stays),
      // each along its own direction, on the explode curve; going back, the last one out goes in first
      const stages = Math.max(1, ...this.parts.map((p) => p.stage)), per = Math.min(900, dur * 0.55);
      const from0 = this.parts.map((p) => p.ex);
      this.add({ from: 0, to: 1, start: now + delay, dur, ease: (x) => x, set: (t) => {
        this.parts.forEach((p, i) => {
          const order = opening ? p.stage : stages - p.stage, d = (order / stages) * (dur - per);
          const k = Math.min(1, Math.max(0, (t * dur - d) / per));
          p.ex = from0[i]! + (target - from0[i]!) * EASE_IN(k);
        });
        this.explodeP = from + (target - from) * t;
        for (const p of this.parts) this.placePart(p);
        this.placeRoot();
        this.dirty = true;
      } }, "explode");
    } else {
      // lab default: 0-200 ms the model is marked; 200-1400 ms parts separate (a presentation passes its own timing)
      this.add({ from, to: target, start: now + delay, dur, ease, set: (v) => this.applyExplode(v) }, "explode");
    }
    // the camera backs off with the parts (and comes back), so the exploded model stays in view
    const off0 = this.camera.position.clone().sub(this.controls.target); const k = (1 + 0.7 * target) / (1 + 0.7 * from);
    this.add({ from: 0, to: 1, start: now + delay, dur, ease, set: (v) => this.camera.position.copy(this.controls.target).add(off0.clone().multiplyScalar(1 + (k - 1) * v)) }, "explode");
    if (o.labels === false) return;
    // part names come in one after another (lab: 1000-1600 ms); on the way back they leave first
    const ls = o.labelStart ?? 1000, lspan = o.labelSpan ?? 600;
    const named = this.namedParts();
    this.parts.forEach((p) => {
      const el = p.label.element, i = named.indexOf(p);
      if (opening && i < 0) { p.label.visible = false; return; } // repeated parts (pistons 2-8) are named on request only
      if (opening) { el.style.opacity = "0"; p.label.visible = true; p.label.userData.dim = false; el.style.transition = "none";
        this.labelTimers.push(setTimeout(() => { el.style.transition = "opacity 260ms cubic-bezier(0.22, 1, 0.36, 1), transform 260ms cubic-bezier(0.22, 1, 0.36, 1)"; el.style.opacity = "1"; this.dirty = true; }, ls + Math.min(i * (lspan / Math.max(named.length, 1)), lspan)));
      } else { el.style.transition = "opacity 160ms cubic-bezier(0.4, 0, 0.2, 1)"; el.style.opacity = "0"; this.labelTimers.push(setTimeout(() => { if (this.explodeP < 0.02 && p.name !== this.selected) { p.label.visible = false; if (p.leader) p.leader.visible = false; } }, 200)); }
    });
  }
  private labelTimers: ReturnType<typeof setTimeout>[] = [];
  /**
   * The parts that get a name on screen when the model opens up. A file with hundreds of parts would bury the object
   * under hundreds of names (and redraw each one every frame): then only the largest are named; any other is named
   * when selected or asked for.
   */
  private namedParts() {
    const named = this.parts.filter((p) => !p.minor).sort((a, b) => a.stage - b.stage);
    if (named.length <= MAX_NAMES) return named;
    const vol = (p: Part) => p.info.size[0] * p.info.size[1] * p.info.size[2];
    const keep = new Set([...named].sort((a, b) => vol(b) - vol(a)).slice(0, MAX_NAMES));
    return named.filter((p) => keep.has(p) || p.name === this.selected);
  }
  /** Runs fn with every part in its assembled place, then puts each part back where it was (a partial explosion survives). */
  private assembled<T>(fn: () => T): T {
    const ex = this.parts.map((p) => p.ex), y = this.root?.position.y ?? 0;
    if (!ex.some((v) => v)) return fn();
    for (const p of this.parts) { p.ex = 0; this.placePart(p); }
    if (this.root) { this.root.position.y = this.enterY; this.root.updateMatrixWorld(true); }
    try { return fn(); } finally {
      this.parts.forEach((p, i) => { p.ex = ex[i]!; this.placePart(p); });
      if (this.root) { this.root.position.y = y; this.root.updateMatrixWorld(true); }
    }
  }
  private applyExplode(v: number) {
    this.explodeP = v;
    for (const p of this.parts) { p.ex = v; this.placePart(p); }
    this.placeRoot();
    this.dirty = true;
  }
  /** Where a part is drawn: its place, the explode offset, and any demonstration on top (turn about its pivot). */
  private placePart(p: Part) {
    p.obj.position.copy(p.base).addScaledVector(p.dirs[this.exMode], p.ex * this.spread).add(p.mPos).add(p.uPos);
    p.obj.quaternion.copy(p.q0).multiply(p.mQuat);
    if (p.uQuat.w < 0.99999) { // the owner's turn, about the part's own centre
      const d = p.pivotD.clone(); p.obj.position.add(d).sub(d.clone().applyQuaternion(p.uQuat)); p.obj.quaternion.premultiply(p.uQuat);
    }
    const pivot = p.obj.userData.nomadPivot as THREE.Vector3 | undefined;
    if (pivot && p.mQuat.w < 0.99999) {
      // keep the pivot still: move the part by what the turn moved its pivot
      const a = pivot.clone().applyQuaternion(p.q0), b = pivot.clone().applyQuaternion(p.obj.quaternion);
      p.obj.position.add(a.sub(b));
    }
  }
  isolate(name: string) { const p = this.find(name); if (!p) return null; this.clearMeasure(); for (const q of this.parts) this.setHidden(q, q !== p); this.select(p.name); this.focus(p.name); return p.name; }
  showAll() { for (const q of this.parts) this.setHidden(q, false); this.dirty = true; this.onChange(); }
  hide(name: string, hidden = true) { const p = this.find(name); if (!p) return null; this.setHidden(p, hidden); this.onChange(); return p.name; }
  private setHidden(p: Part, h: boolean) { p.hidden = h; p.obj.visible = !h; this.dirty = true; }
  /** Opacity 0..1 of one part (or of all others when name is null and except is given), animated 260 ms. */
  transparent(name: string, opacity = 0.18) {
    const p = this.find(name); if (!p) return null;
    const from = p.opacity, to = Math.min(1, Math.max(0.03, opacity));
    this.add({ from, to, start: performance.now(), dur: 260, ease: EASE_MOVE, set: (v) => this.setOpacity(p, v) });
    this.onChange(); return p.name;
  }
  private setOpacity(p: Part, v: number) {
    p.opacity = v;
    for (const m of p.meshes) for (const mat of Array.isArray(m.material) ? m.material : [m.material]) {
      const mm = mat as THREE.MeshStandardMaterial; const tr = v < 0.999;
      // three.js compiles opaque materials differently (alpha forced to 1): switching needs a new program
      if (mm.transparent !== tr) { mm.transparent = tr; mm.needsUpdate = true; }
      mm.opacity = v; mm.depthWrite = v > 0.6;
    }
    // the technical edge lines fade with their part
    p.obj.traverse((o) => { if (o.userData.nomadTech) { const lm = (o as THREE.LineSegments).material as THREE.LineBasicMaterial; lm.opacity = 0.1 * v; } });
    this.dirty = true;
  }
  focus(name?: string | null) {
    const target = name ? this.find(name)?.obj : this.root;
    if (!target) return null;
    const box = new THREE.Box3().setFromObject(target); const c = box.getCenter(new THREE.Vector3()); const r = Math.max(box.getSize(new THREE.Vector3()).length() / 2, this.radius * 0.08);
    const dir = this.camera.position.clone().sub(this.controls.target).normalize();
    const toPos = c.clone().addScaledVector(dir, r / Math.sin(THREE.MathUtils.degToRad(this.camera.fov / 2)) * 1.15);
    const fromPos = this.camera.position.clone(), fromT = this.controls.target.clone();
    this.add({ from: 0, to: 1, start: performance.now(), dur: 520, ease: EASE_MOVE, set: (v) => { this.camera.position.lerpVectors(fromPos, toPos, v); this.controls.target.lerpVectors(fromT, c, v); } });
    return name ? this.find(name)!.name : this.root!.name;
  }
  rotate(deg: number) {
    const start = this.camera.position.clone().sub(this.controls.target); const axis = new THREE.Vector3(0, 1, 0);
    this.add({ from: 0, to: THREE.MathUtils.degToRad(deg), start: performance.now(), dur: 600, ease: EASE_MOVE, set: (a) => { this.camera.position.copy(this.controls.target).add(start.clone().applyAxisAngle(axis, a)); } });
  }
  /** Turn the view directly (gestures): dx/dy in radians. */
  orbit(dx: number, dy: number) {
    const off = this.camera.position.clone().sub(this.controls.target); const s = new THREE.Spherical().setFromVector3(off);
    s.theta -= dx; s.phi = Math.min(Math.PI - 0.05, Math.max(0.05, s.phi - dy));
    this.camera.position.copy(this.controls.target).add(new THREE.Vector3().setFromSpherical(s)); this.dirty = true;
  }
  /** Immediate zoom by a factor (gestures): >1 closer. */
  dolly(factor: number) {
    const f = Math.min(1.3, Math.max(0.77, factor)); const off = this.camera.position.clone().sub(this.controls.target).divideScalar(f);
    const d = off.length(); if (d < this.radius * 0.15 || d > this.radius * 30) return;
    this.camera.position.copy(this.controls.target).add(off); this.dirty = true;
  }
  zoom(factor: number) {
    const off = this.camera.position.clone().sub(this.controls.target); const to = off.clone().multiplyScalar(1 / Math.min(4, Math.max(0.25, factor)));
    const t = this.controls.target.clone();
    this.add({ from: 0, to: 1, start: performance.now(), dur: 420, ease: EASE_MOVE, set: (v) => this.camera.position.copy(t).add(off.clone().lerp(to, v)) });
  }
  /** Shows the real bounding box of a part (or the whole model) and returns its size text. */
  measureOf(name?: string | null) {
    if (this.measure) { this.scene.remove(this.measure); this.measure = null; }
    const p = name ? this.find(name) : undefined; const target = p?.obj ?? this.root; if (!target) return null;
    // the whole model is measured assembled (an exploded view would measure the empty space between parts)
    const box = p ? new THREE.Box3().setFromObject(target) : this.assembled(() => new THREE.Box3().setFromObject(target));
    this.measure = new THREE.Box3Helper(box, new THREE.Color(CYAN)); (this.measure.material as THREE.LineBasicMaterial).transparent = true; (this.measure.material as THREE.LineBasicMaterial).opacity = 0.6;
    this.scene.add(this.measure); this.dirty = true;
    const s = box.getSize(new THREE.Vector3());
    return { name: p?.name ?? this.root!.name, text: this.sizeText([s.x, s.y, s.z]) };
  }
  clearMeasure() { if (this.measure) { this.scene.remove(this.measure); this.measure = null; this.dirty = true; } }
  /** Moves a part by a distance in mm along the view's right axis (commands), or freely with the gizmo (mouse). */
  nudge(name: string, mm: number) {
    this.clearMeasure();
    const p = this.find(name); if (!p) return null;
    const unit = this.units.toMm ? mm / this.units.toMm : mm; const right = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0);
    const parent = p.obj.parent!; const w = p.obj.getWorldPosition(new THREE.Vector3());
    const delta = parent.worldToLocal(w.clone().addScaledVector(right, unit)).sub(parent.worldToLocal(w.clone()));
    p.base.add(delta); this.applyExplode(this.explodeP); return p.name;
  }
  private rebaseMoved() { for (const p of this.parts) if (this.gizmo.object === p.obj) p.base.copy(p.obj.position).addScaledVector(p.dirs[this.exMode], -p.ex * this.spread).sub(p.uPos); }
  setMode(m: "select" | "annotate" | "move") { this.mode = m; if (m === "move" && this.selected) this.gizmo.attach(this.find(this.selected)!.obj); else this.gizmo.detach(); this.dirty = true; }
  reset() {
    this.rig?.stop(); this.rig?.reset(); this.spread = 1;
    this.explode(0); this.showAll();
    for (const p of this.parts) { this.setOpacity(p, 1); }
    // original positions come back over the same easing
    const starts = this.parts.map((p) => p.base.clone()); const orig = this.parts.map((p) => (p.obj.userData.nomadOrig as THREE.Vector3 | undefined) ?? p.base.clone());
    this.add({ from: 0, to: 1, start: performance.now(), dur: 520, ease: EASE_MOVE, set: (v) => { this.parts.forEach((p, i) => p.base.lerpVectors(starts[i]!, orig[i]!, v)); this.applyExplode(this.explodeP); } });
    this.select(null); this.clearMeasure(); this.frame(false);
  }


  // ---------- presentation (Spatial Director): each move is interruptible and eases from where it is ----------
  /** Opacity of each part, for diagnostics. */
  get opacities() { return Object.fromEntries(this.parts.map((p) => [p.id, +p.opacity.toFixed(2)])); }
  get partIds() { return this.parts.map((p) => ({ id: p.id, name: p.name })); }
  private stoppedKeys = new Set<string>();
  private stopKey(key: string) { this.stoppedKeys.add(key); this.tweens = this.tweens.filter((t) => (t as Tween & { key?: string }).key !== key); }
  /** The technical table: a dark disc with a cyan rim under the object, which floats above it. */
  setStage(on: boolean) {
    if (this.stage) { this.stage.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); } }); this.scene.remove(this.stage); this.stage = null; }
    if (!on || !this.root) return;
    const root = this.root, box = this.assembled(() => new THREE.Box3().setFromObject(root));
    const r = this.radius, y = box.min.y - r * 0.32, g = new THREE.Group();
    const flat = (geo: THREE.BufferGeometry, mat: THREE.Material, dy = 0) => { const m = new THREE.Mesh(geo, mat); m.rotation.x = -Math.PI / 2; m.position.set(this.center.x, y + dy, this.center.z); m.raycast = () => {}; g.add(m); };
    flat(new THREE.CircleGeometry(r * 1.55, 96), new THREE.MeshStandardMaterial({ color: 0x07090c, roughness: 0.85, metalness: 0, envMapIntensity: 0.06, transparent: true, opacity: 0.94 }));
    flat(new THREE.RingGeometry(r * 1.535, r * 1.55, 160), new THREE.MeshBasicMaterial({ color: CYAN, transparent: true, opacity: 0.22 }), r * 0.001);
    for (const k of [0.55, 1.05]) flat(new THREE.RingGeometry(r * k, r * k + r * 0.004, 160), new THREE.MeshBasicMaterial({ color: CYAN, transparent: true, opacity: 0.07 }), r * 0.001);
    // soft contact shadow on the table, from the key light (fitted to the object)
    const shadow = new THREE.Mesh(new THREE.CircleGeometry(r * 1.5, 96), new THREE.ShadowMaterial({ opacity: 0.42 }));
    shadow.rotation.x = -Math.PI / 2; shadow.position.set(this.center.x, y + r * 0.002, this.center.z); shadow.receiveShadow = true; shadow.raycast = () => {}; g.add(shadow);
    this.fitShadow(r);
    this.scene.add(g); this.stage = g;
    this.grid.position.set(this.center.x, y + r * 0.002, this.center.z); this.grid.scale.setScalar(r * 1.5);
    this.dirty = true;
  }
  private fitShadow(r: number) {
    const k = this.keyLight; k.position.copy(this.center).add(new THREE.Vector3(r * 1.3, r * 2.6, r * 1.0)); k.target.position.copy(this.center);
    const c = k.shadow.camera; c.left = c.bottom = -r * 2.2; c.right = c.top = r * 2.2; c.near = r * 0.2; c.far = r * 8; c.updateProjectionMatrix();
    this.rimLight.position.copy(this.center).add(new THREE.Vector3(-r * 2.2, r * 1.1, -r * 2.2));
  }
  /** 0-1.2 s: the object comes onto the table while the light comes up (entrance easing). */
  enter(ms = 1200) {
    if (!this.root) return;
    this.stopKey("enter");
    const rise = this.radius * 0.35, k0 = 1.9, r0 = 0.9;
    for (const p of this.parts) this.setOpacity(p, 0);
    this.add({ from: 0, to: 1, start: performance.now(), dur: ms, ease: EASE_IN, set: (v) => {
      this.enterY = -rise * (1 - v); this.placeRoot();
      for (const p of this.parts) this.setOpacity(p, v);
      this.keyLight.intensity = k0 * (0.25 + 0.75 * v); this.rimLight.intensity = r0 * v;
    } }, "enter");
  }
  /** Turn the view around the object, with the camera easing. */
  turn(deg: number, ms = 1600, delay = 0) {
    this.stopKey("camera");
    const start = this.camera.position.clone().sub(this.controls.target), axis = new THREE.Vector3(0, 1, 0);
    this.add({ from: 0, to: THREE.MathUtils.degToRad(deg), start: performance.now() + delay, dur: ms, ease: EASE_CAMERA, set: (a) => this.camera.position.copy(this.controls.target).add(start.clone().applyAxisAngle(axis, a)) }, "camera");
  }
  /** Camera to an angle around its target (yaw/pitch in degrees), keeping its distance unless one is given. */
  orbitTo(yaw: number, pitch: number, ms = 900, dist?: number) {
    this.stopKey("camera");
    const off = this.camera.position.clone().sub(this.controls.target), s0 = new THREE.Spherical().setFromVector3(off);
    const s1 = new THREE.Spherical(dist ?? s0.radius, THREE.MathUtils.degToRad(90 - Math.max(-80, Math.min(80, pitch))), THREE.MathUtils.degToRad(yaw));
    let dt = s1.theta - s0.theta; dt = Math.atan2(Math.sin(dt), Math.cos(dt)); // the short way round
    this.add({ from: 0, to: 1, start: performance.now(), dur: ms, ease: EASE_CAMERA, set: (v) => {
      const s = new THREE.Spherical(s0.radius + (s1.radius - s0.radius) * v, s0.phi + (s1.phi - s0.phi) * v, s0.theta + dt * v);
      this.camera.position.copy(this.controls.target).add(new THREE.Vector3().setFromSpherical(s));
    } }, "camera");
  }
  /** Names on a short line out of each part (labels with leader lines), or back on the part. */
  leaderLines(on: boolean) {
    for (const p of this.parts) {
      if (p.leader) { p.leader.geometry.dispose(); (p.leader.material as THREE.Material).dispose(); p.obj.remove(p.leader); p.leader = null; }
      const c = (p.label.userData.center as THREE.Vector3 | undefined) ?? (p.label.userData.center = p.label.position.clone());
      if (!on) { p.label.position.copy(c); continue; }
      const out = p.dirLocal.clone(); if (out.lengthSq() < 1e-9) out.set(0, 1, 0);
      // the leader goes outwards, in the part's own space, so it moves with the part
      const wq = p.obj.getWorldQuaternion(new THREE.Quaternion()).invert();
      const dir = out.normalize().applyQuaternion(wq).add(new THREE.Vector3(0, 0.35, 0).applyQuaternion(wq)).normalize();
      const sc = p.obj.getWorldScale(new THREE.Vector3()).x || 1;
      const anchor = c.clone().addScaledVector(dir, (this.radius * 0.2) / sc);
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([c, anchor]), new THREE.LineBasicMaterial({ color: CYAN, transparent: true, opacity: 0.45 }));
      line.raycast = () => {}; line.visible = p.label.visible; p.obj.add(line); p.leader = line;
      p.label.position.copy(anchor);
    }
    this.dirty = true;
  }
  /** All part names on (with their leader lines) or off, one after another over a span. */
  showLabels(on: boolean, span = 800) {
    for (const t of this.labelTimers.splice(0)) clearTimeout(t);
    const named = new Set(this.namedParts());
    this.parts.forEach((p, i) => {
      const el = p.label.element;
      if (on && !named.has(p)) { p.label.visible = p.name === this.selected; return; }
      if (on) { el.style.transition = "none"; el.style.opacity = "0"; p.label.visible = true; p.label.userData.dim = false;
        this.labelTimers.push(setTimeout(() => { el.style.transition = "opacity 260ms cubic-bezier(0.22, 1, 0.36, 1)"; el.style.opacity = "1"; this.dirty = true; }, Math.min(i * (span / Math.max(this.parts.length, 1)), span)));
      } else { el.style.transition = "opacity 160ms cubic-bezier(0.4, 0, 0.2, 1)"; el.style.opacity = "0"; this.labelTimers.push(setTimeout(() => { if (p.name !== this.selected) p.label.visible = false; this.dirty = true; }, 180)); }
    });
    this.dirty = true;
  }
  /** Highlight one part (cyan edges and a soft glow), 350 ms. null clears it. */
  highlight(name: string | null, ms = 350) {
    const target = name ? this.find(name) : undefined;
    this.select(target?.name ?? null);
    // what is pointed at is always solid, even if it had faded with the others
    if (target && target.opacity < 1) { const from = target.opacity; this.add({ from, to: 1, start: performance.now(), dur: ms, ease: EASE_MOVE, set: (v) => this.setOpacity(target, v) }); }
    this.stopKey("glow");
    for (const p of this.parts) {
      const from = p.glow, to = p === target ? 1 : 0; if (from === to) continue;
      this.add({ from, to, start: performance.now(), dur: ms, ease: EASE_MOVE, set: (v) => this.setGlow(p, v) }, "glow");
    }
    return target?.name ?? null;
  }
  private setGlow(p: Part, v: number) {
    p.glow = v;
    for (const m of p.meshes) for (const mat of Array.isArray(m.material) ? m.material : [m.material]) {
      const mm = mat as THREE.MeshStandardMaterial; if (!mm.emissive) continue;
      mm.userData.e0 ??= { c: mm.emissive.clone(), i: mm.emissiveIntensity };
      mm.emissive.copy(mm.userData.e0.c).lerp(new THREE.Color(CYAN), v * 0.35); mm.emissiveIntensity = mm.userData.e0.i + v * 0.16;
    }
    this.dirty = true;
  }
  /** All other parts fade (the one presented stays solid). null brings everything back. */
  dimOthers(name: string | null, opacity = 0.16, ms = 350) {
    const target = name ? this.find(name) : undefined;
    this.stopKey("dim");
    for (const p of this.parts) {
      const to = !target || p === target ? 1 : opacity, from = p.opacity; if (Math.abs(to - from) < 1e-3) continue;
      this.add({ from, to, start: performance.now(), dur: ms, ease: EASE_MOVE, set: (v) => this.setOpacity(p, v) }, "dim");
    }
  }
  /** Where the camera goes to look at a part: a little above, close enough to read it, far enough to keep the context. */
  private viewOf(p: Part) {
    const box = new THREE.Box3().setFromObject(p.obj), c = box.getCenter(new THREE.Vector3());
    const r = Math.max(box.getSize(new THREE.Vector3()).length() / 2, this.radius * 0.22);
    const dir = this.camera.position.clone().sub(this.controls.target).normalize();
    dir.add(new THREE.Vector3(0, 0.3, 0)).normalize(); // a little above and to the side, never straight on
    const portrait = this.camera.aspect < 0.8, fit = portrait ? 3.3 : 2.6; // a phone held upright needs more room around it
    const to = c.clone().addScaledVector(dir, (r / Math.sin(THREE.MathUtils.degToRad(this.camera.fov / 2))) * fit);
    // on a phone the technical card sits at the top: the part is framed a little lower, under it
    if (portrait) { const lift = new THREE.Vector3(0, r * 0.9, 0); c.add(lift); to.add(lift); }
    return { c, to };
  }
  /** The camera comes close to a part, with the camera easing (from 350 to 1000 ms of a presentation step). */
  cameraTo(name: string, ms = 650, delay = 0) {
    const p = this.find(name); if (!p) return null;
    this.stopKey("camera");
    const { c, to } = this.viewOf(p);
    const fp = this.camera.position.clone(), ft = this.controls.target.clone();
    this.add({ from: 0, to: 1, start: performance.now() + delay, dur: ms, ease: EASE_CAMERA, set: (v) => { this.camera.position.lerpVectors(fp, to, v); this.controls.target.lerpVectors(ft, c, v); } }, "camera");
    return p.name;
  }
  /** One part presented: 0-350 ms highlight and the others fade; 350-1000 ms the camera comes close. */
  present(name: string) {
    const p = this.find(name); if (!p) return null;
    if (p.hidden) this.setHidden(p, false);
    this.highlight(p.name); this.dimOthers(p.name);
    // parts between the camera and the presented one almost vanish, so nothing blocks the view
    const { c, to } = this.viewOf(p), seg = new THREE.Line3(to, c), q = new THREE.Vector3();
    for (const o of this.parts) {
      if (o === p || o.hidden) continue;
      const s = new THREE.Box3().setFromObject(o.obj).getBoundingSphere(new THREE.Sphere());
      if (seg.closestPointToPoint(s.center, true, q).distanceTo(s.center) < s.radius * 0.9) this.add({ from: o.opacity, to: 0.04, start: performance.now(), dur: 350, ease: EASE_MOVE, set: (v) => this.setOpacity(o, v) }, "dim");
    }
    // only its own name stays on screen
    for (const o of this.parts) { const el = o.label.element; el.style.transition = "opacity 200ms cubic-bezier(0.4, 0, 0.2, 1)"; el.style.opacity = o === p ? "1" : "0"; o.label.userData.dim = o !== p; if (o === p) o.label.visible = true; }
    this.cameraTo(p.name, 650, 350);
    return p.name;
  }
  /** Shows how a part works, when the scene has that part: turn about its pivot, slide, spin or vibrate. */
  demonstrate(name: string, m: { type: "rotate" | "translate" | "spin" | "vibrate"; axis?: "x" | "y" | "z"; amount?: number; cycles?: number; ms?: number }) {
    const p = this.find(name); if (!p) return null;
    const key = `demo:${p.id}`; this.stopKey(key);
    if (p.hidden) this.setHidden(p, false);
    if (p.opacity < 1) { const from = p.opacity; this.add({ from, to: 1, start: performance.now(), dur: 250, ease: EASE_MOVE, set: (v) => this.setOpacity(p, v) }); }
    const ax = new THREE.Vector3(m.axis === "y" ? 0 : m.axis === "z" ? 0 : 1, m.axis === "y" ? 1 : 0, m.axis === "z" ? 1 : 0);
    const cycles = m.cycles ?? 2, ms = m.ms ?? 1200;
    const mm = this.units.toMm ? 1 / this.units.toMm : this.radius / 100; // amounts in mm, drawn in the model's units
    this.add({ from: 0, to: 1, start: performance.now(), dur: ms * cycles, ease: (x) => x, set: (t) => {
      const phase = Math.sin(Math.PI * ((t * cycles) % 1)); // 0 → 1 → 0 each cycle
      p.mPos.set(0, 0, 0); p.mQuat.identity();
      if (m.type === "rotate") p.mQuat.setFromAxisAngle(ax, THREE.MathUtils.degToRad((m.amount ?? 20) * phase));
      else if (m.type === "translate") p.mPos.copy(ax).multiplyScalar((m.amount ?? 4) * mm * phase).applyQuaternion(p.q0);
      else if (m.type === "spin") p.mQuat.setFromAxisAngle(ax, Math.PI * 2 * (m.amount ?? 2) * t);
      else p.mPos.copy(ax).multiplyScalar((m.amount ?? 0.8) * mm * Math.sin(t * ms * cycles * 0.12) * (1 - t)).applyQuaternion(p.q0);
      if (t >= 1) { p.mPos.set(0, 0, 0); p.mQuat.identity(); }
      this.placePart(p); this.dirty = true;
    } }, key);
    return p.name;
  }
  /** Back together: 0-1.8 s the parts return; 1.8-2.2 s the final framing. */
  reassemble(ms = 1800) {
    this.highlight(null, 300); this.dimOthers(null, 1, 300);
    for (const p of this.parts) { if (p.hidden) this.setHidden(p, false); p.mPos.set(0, 0, 0); p.mQuat.identity(); }
    this.explode(0, { delay: 0, dur: ms, ease: EASE_MOVE });
    this.labelTimers.push(setTimeout(() => this.frameTo(400), ms));
  }
  /** The whole object in view, with the camera easing. */
  frameTo(ms = 900) {
    if (!this.root) return;
    this.stopKey("camera");
    const d = this.radius / Math.sin(this.halfFov()) * (1.1 + 0.55 * this.explodeP * this.spread);
    const c = this.center.clone().add(new THREE.Vector3(0, this.lift * this.explodeP * this.spread, 0));
    const pos = c.clone().add(new THREE.Vector3(0.62, 0.42, 0.66).normalize().multiplyScalar(d));
    const fp = this.camera.position.clone(), ft = this.controls.target.clone();
    this.add({ from: 0, to: 1, start: performance.now(), dur: ms, ease: EASE_CAMERA, set: (v) => { this.camera.position.lerpVectors(fp, pos, v); this.controls.target.lerpVectors(ft, c, v); } }, "camera");
  }
  /** The outer shell (covers, housings, the block…) see-through, so the mechanism inside shows; 1 = solid again. */
  shell(opacity = 0.12, ms = 420) {
    const outer = this.parts.filter((p) => p.layer === "exterior");
    const list = outer.length ? outer : [];
    for (const p of list) { const from = p.opacity, to = Math.min(1, Math.max(0.03, opacity)); this.add({ from, to, start: performance.now(), dur: ms, ease: EASE_MOVE, set: (v) => this.setOpacity(p, v) }, `shell:${p.id}`); }
    this.onChange(); return list.map((p) => p.name);
  }
  /** A part leaves the table (lifts along its own direction and fades), and comes back with restore. */
  removePart(name: string, ms = 650) {
    const p = this.find(name); if (!p) return null;
    const lift = p.dirLocal.clone(); if (lift.lengthSq() < 1e-9) lift.set(0, 1, 0); lift.normalize().multiplyScalar(this.radius * 0.35);
    const from = p.opacity, m0 = p.mPos.clone();
    this.add({ from: 0, to: 1, start: performance.now(), dur: ms, ease: EASE_MOVE, set: (v) => { p.mPos.copy(m0).addScaledVector(lift, v); this.setOpacity(p, from * (1 - v)); this.placePart(p); }, done: () => { this.setHidden(p, true); p.mPos.set(0, 0, 0); this.placePart(p); } }, `remove:${p.id}`);
    return p.name;
  }
  restorePart(name?: string | null, ms = 500) {
    const list = name ? [this.find(name)].filter(Boolean) as Part[] : this.parts.filter((p) => p.hidden || p.opacity < 0.999);
    for (const p of list) { this.stopKey(`remove:${p.id}`); this.setHidden(p, false); p.mPos.set(0, 0, 0); this.placePart(p); const from = p.opacity; this.add({ from, to: 1, start: performance.now(), dur: ms, ease: EASE_MOVE, set: (v) => this.setOpacity(p, v) }); }
    this.onChange(); return list.map((p) => p.name);
  }
  /** "Separa mais": the exploded distances grow (or shrink) by a factor, 1 = as designed, up to 2.2. */
  spreadTo(factor: number, ms = 900) {
    const to = Math.min(2.2, Math.max(0.5, factor)), from = this.spread;
    if (this.explodeP < 0.05) this.explode(1, { delay: 0, dur: 1800, ease: EASE_MOVE, labels: false });
    this.add({ from, to, start: performance.now(), dur: ms, ease: EASE_IN, set: (v) => { this.spread = v; for (const p of this.parts) this.placePart(p); this.placeRoot(); this.dirty = true; } }, "spread");
    const off0 = this.camera.position.clone().sub(this.controls.target), k = (1 + 0.55 * to) / (1 + 0.55 * from);
    this.add({ from: 0, to: 1, start: performance.now(), dur: ms, ease: EASE_CAMERA, set: (v) => this.camera.position.copy(this.controls.target).add(off0.clone().multiplyScalar(1 + (k - 1) * v)) }, "camera");
    return to;
  }
  get spreadFactor() { return this.spread; }
  // ---------- mechanisms (kinematic illustration from the model's own geometry) ----------
  get mechanismInfo() { return this.rig ? { drivers: this.rig.driverNames, running: this.rig.running, gear: this.rig.engaged, angles: Object.fromEntries(this.rig.drivers) } : null; }
  /** Runs the model's mechanism (speeds in rpm per driver; the model says its own slow-motion defaults). */
  mechanism(on: boolean, speeds?: Record<string, number>) {
    if (!this.rig) return false;
    if (!on) { this.rig.stop(); return true; }
    this.rig.start(speeds ?? Object.fromEntries(this.rig.driverNames.map((d) => [d, 40])));
    this.lastT = performance.now(); this.dirty = true; return true;
  }
  /** Gearbox: engages a gear (or neutral with null); the sleeve slides and the power path turns. */
  engage(gear: string | null) { if (!this.rig) return false; this.rig.engage(gear); this.dirty = true; return true; }
  movingParts() { return this.rig?.movingParts() ?? []; }

  // ---------- interactive engineering: apply the scene state the server keeps (the same on every device) ----------
  private applied: ViewState | null = null;
  /**
   * Brings the table to a scene state, from where it is now (interruptible): opacity 240 ms and isolation 280 ms on
   * the visual curve, explosion and reassembly 600-1200 ms by size, camera 520 ms on the camera curve.
   * Returns how long until everything settles (ms).
   */
  applyView(v: ViewState, speeds?: Record<string, number>) {
    // only what changed since the last state is touched: a command in the middle of a presentation changes that
    // property and nothing the presentation itself is doing (a see-through shell, a running mechanism…)
    const now = performance.now(), prev = this.applied, base: ViewState = prev ?? { parts: {}, explode: { amount: 0, mode: "design" }, highlight: [], selected: null, focus: null, clip: null, wireframe: false, mechanism: { running: false } };
    this.applied = structuredClone(v);
    const toMm = this.units.toMm ?? 1, same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
    const op = (w: ViewState, id: string) => (w.parts[id]?.visible === false ? 0 : w.parts[id]?.opacity ?? 1);
    let settle = 260;
    for (const p of this.parts) {
      const pv = v.parts[p.id] ?? {}, bv = base.parts[p.id] ?? {};
      // visibility and opacity
      const show = pv.visible !== false, target = op(v, p.id), touched = !same(pv, bv);
      if ((touched || target !== op(base, p.id)) && (Math.abs(p.opacity - target) > 1e-3 || show === p.hidden)) {
        if (show && p.hidden) { this.setHidden(p, false); this.setOpacity(p, 0); }
        const from = p.opacity, dur = !show || from < 0.01 ? 280 : 240;
        this.add({ from, to: target, start: now, view: true, dur, ease: EASE_MOVE, set: (x) => this.setOpacity(p, Math.max(x, 0.0001)), done: () => { if (!show) this.setHidden(p, true); } }, `vop:${p.id}`, true);
      }
      // wireframe (the material keeps its own look; only the drawing mode changes)
      const wire = !!(v.wireframe || pv.wire);
      if ((touched || v.wireframe !== base.wireframe) && wire !== p.wire) { p.wire = wire; for (const m of p.meshes) for (const mat of Array.isArray(m.material) ? m.material : [m.material]) { (mat as THREE.MeshStandardMaterial).wireframe = wire; mat.needsUpdate = true; } }
      // the owner's moves and turns (mm and degrees, in the table's axes)
      if (!same(pv.offset, bv.offset) || !same(pv.rot, bv.rot)) {
        const par = p.obj.parent!, wp = par.localToWorld(p.base.clone()), off = new THREE.Vector3(...(pv.offset ?? [0, 0, 0])).divideScalar(toMm);
        const toPos = par.worldToLocal(wp.clone().add(off)).sub(par.worldToLocal(wp.clone()));
        const ax = new THREE.Vector3(pv.rot?.axis === "x" ? 1 : 0, pv.rot?.axis === "y" ? 1 : 0, pv.rot?.axis === "z" ? 1 : 0);
        const pq = par.getWorldQuaternion(new THREE.Quaternion()).invert(), axL = ax.lengthSq() ? ax.applyQuaternion(pq).normalize() : new THREE.Vector3(0, 1, 0);
        const toQ = new THREE.Quaternion().setFromAxisAngle(axL, THREE.MathUtils.degToRad(pv.rot?.degrees ?? 0));
        const p0 = p.uPos.clone(), q0 = p.uQuat.clone();
        this.add({ from: 0, to: 1, start: now, view: true, dur: 520, ease: EASE_MOVE, set: (x) => { p.uPos.lerpVectors(p0, toPos, x); p.uQuat.slerpQuaternions(q0, toQ, x); this.placePart(p); this.dirty = true; } }, `vmove:${p.id}`, true);
        settle = Math.max(settle, 540);
      }
      // highlight
      const hl = v.highlight.includes(p.id);
      if (hl !== base.highlight.includes(p.id)) { const from = p.glow, to = hl ? 1 : 0; this.add({ from, to, start: now, view: true, dur: 300, ease: EASE_MOVE, set: (x) => this.setGlow(p, x) }, `glow:${p.id}`, true); }
    }
    // explosion: the whole object, a subset, or one part; in the model's own directions or along an axis
    const mode = v.explode.mode ?? "design", modeChanged = mode !== (base.explode.mode ?? "design") && mode !== this.exMode;
    const tgt = (w: ViewState, id: string) => w.parts[id]?.explode ?? w.explode.amount;
    const whole = v.explode.amount !== base.explode.amount || (v.explode.seq ?? 0) !== (base.explode.seq ?? 0);
    const moving = this.parts.map((p) => modeChanged || ((whole || tgt(v, p.id) !== tgt(base, p.id) || !same(v.parts[p.id], base.parts[p.id])) && Math.abs(p.ex - tgt(v, p.id)) > 1e-3));
    const changed = moving.some(Boolean);
    if (changed) {
      const dur = Math.min(1200, Math.max(600, 600 + 12 * this.parts.length)), m0 = this.exMode;
      this.stopKey("explode");
      // switching the direction rule: the parts first come together, then leave the new way (no jump)
      if (modeChanged) { for (const p of this.parts) p.ex = 0; this.exMode = mode; }
      const start = this.parts.map((p) => p.ex), targets = this.parts.map((p, i) => (moving[i] ? tgt(v, p.id) : p.ex));
      void m0;
      this.add({ from: 0, to: 1, start: now, view: true, dur, ease: EASE_IN, set: (t) => {
        this.parts.forEach((p, i) => { if (!moving[i]) return; p.ex = start[i]! + (targets[i]! - start[i]!) * t; this.placePart(p); });
        this.explodeP = Math.max(...this.parts.map((p) => p.ex), 0); this.placeRoot(); this.dirty = true;
      }, done: () => { if (!v.focus) this.frameParts(null, 520, true); } }, "explode");
      settle = Math.max(settle, dur + 560);
    }
    // selection, cut, mechanism
    if ((v.selected ?? null) !== (base.selected ?? null)) this.select(v.selected ? this.find(v.selected)?.name ?? null : null);
    if (!same(v.clip, base.clip)) this.setClip(v.clip);
    if (this.rig && !same(v.mechanism, base.mechanism)) {
      if (v.mechanism.running) { this.rig.engage(v.mechanism.gear ? (/^n/i.test(v.mechanism.gear) ? null : v.mechanism.gear.toUpperCase() === "R" ? "R" : v.mechanism.gear) : this.rig.engaged); this.mechanism(true, speeds); }
      else this.mechanism(false);
    }
    // the camera frames what the change is about; back to the object as it came (reset), it takes it all in again
    const focusChanged = !same(v.focus, base.focus);
    const pristine = !Object.keys(v.parts).length && !v.explode.amount && !v.clip && !!prev && (Object.keys(prev.parts).length > 0 || !!prev.clip || prev.explode.amount > 0);
    if (focusChanged || (pristine && !changed)) { this.pendingFrames++; setTimeout(() => { this.pendingFrames--; this.frameParts(v.focus, 520, true); }, changed ? 200 : 0); settle = Math.max(settle, 760); }
    this.dirty = true; this.onChange();
    return settle;
  }
  /** Still moving towards the last scene state (a transition or the camera has not finished drawing). */
  get settling() { return this.pendingFrames > 0 || this.tweens.some((t) => t.view); }
  private pendingFrames = 0;
  /** Camera to a set of parts (or the whole object), 520 ms on the camera curve. */
  frameParts(ids: string[] | null, ms = 520, view = false) {
    const box = new THREE.Box3();
    // what will be on screen once the command settles (a part fading in counts, one fading out does not)
    const shown = (p: Part) => (this.applied ? this.applied.parts[p.id]?.visible !== false : !p.hidden);
    for (const p of ids?.length ? ids.map((id) => this.find(id)) : this.parts) if (p && shown(p)) box.expandByObject(p.obj);
    if (box.isEmpty()) return;
    const c = box.getCenter(new THREE.Vector3()), r = Math.max(box.getSize(new THREE.Vector3()).length() / 2, this.radius * 0.06);
    const dir = this.camera.position.clone().sub(this.controls.target).normalize();
    const to = c.clone().addScaledVector(dir, (r / Math.sin(this.halfFov())) * 1.04);
    const fp = this.camera.position.clone(), ft = this.controls.target.clone();
    this.stopKey("camera");
    this.add({ from: 0, to: 1, start: performance.now(), dur: ms, ease: EASE_CAMERA, view, set: (x) => { this.camera.position.lerpVectors(fp, to, x); this.controls.target.lerpVectors(ft, c, x); } }, "camera");
  }
  /** A section plane across X, Y or Z at a fraction of the object (both faces drawn, so the inside shows). */
  setClip(c: ViewState["clip"]) {
    const key = c ? `${c.axis}:${c.at}:${c.flip}` : "";
    if (this.clipKey === key) return;
    this.clipKey = key;
    this.renderer.localClippingEnabled = !!c;
    if (!this.root) return;
    let plane: THREE.Plane | null = null;
    if (c) {
      const root = this.root, box = this.assembled(() => new THREE.Box3().setFromObject(root));
      root.updateMatrixWorld(true);
      const n = new THREE.Vector3(c.axis === "x" ? 1 : 0, c.axis === "y" ? 1 : 0, c.axis === "z" ? 1 : 0).multiplyScalar(c.flip ? 1 : -1);
      const at = box.min[c.axis] + (box.max[c.axis] - box.min[c.axis]) * c.at;
      plane = new THREE.Plane(n, -n.dot(new THREE.Vector3().setComponent("xyz".indexOf(c.axis), at)));
      this.clipLocal = plane.clone().applyMatrix4(root.matrixWorld.clone().invert());
    }
    this.clipPlane = plane; if (!plane) this.clipLocal = null;
    this.dirty = true;
    for (const p of this.parts) for (const m of p.meshes) for (const mat of Array.isArray(m.material) ? m.material : [m.material]) {
      mat.clippingPlanes = plane ? [plane] : null; mat.side = plane ? THREE.DoubleSide : (mat.userData.orig?.side ?? THREE.FrontSide); mat.needsUpdate = true;
    }
    this.dirty = true;
  }
  /** What this screen really shows now: what a device reports back as confirmation. */
  viewReport() {
    const hidden = this.parts.filter((p) => p.hidden).map((p) => p.id);
    const opacity = Object.fromEntries(this.parts.filter((p) => !p.hidden && Math.abs(p.opacity - 1) > 0.005).map((p) => [p.id, +p.opacity.toFixed(2)]));
    const moved = this.parts.filter((p) => p.uPos.lengthSq() > 1e-12 || p.uQuat.w < 0.99999).map((p) => p.id);
    const separated = Object.fromEntries(this.parts.filter((p) => p.ex > 0.005).map((p) => [p.id, +p.ex.toFixed(2)]));
    const all = Object.values(separated);
    return { parts: this.parts.length, visible: this.parts.length - hidden.length, hidden, opacity, moved, explode: { mode: this.exMode, parts_apart: all.length, max: all.length ? Math.max(...all) : 0 },
      separated: all.length && all.length < this.parts.length ? separated : undefined,
      highlight: this.parts.filter((p) => p.glow > 0.5).map((p) => p.id), selected: this.selected, clip: this.clipKey || null,
      wireframe: this.parts.filter((p) => p.wire).length, mechanism: this.rig ? { running: this.rig.running, gear: this.rig.engaged } : null, camera: this.cameraPose(), quality: this.quality };
  }
  /** The assembly tree of the file, as the file has it (named groups above the parts), with sizes when units are known. */
  componentTree() {
    const nodes: { id: string; name: string; parent: string | null; children: string[]; kind: "assembly" | "part"; material?: string; size_mm?: [number, number, number] }[] = [];
    const groups = new Map<THREE.Object3D, { id: string; children: string[] }>(), used = new Set<string>();
    this.assembled(() => { for (const p of this.parts) {
      let g: THREE.Object3D | null = p.obj.parent;
      while (g && g !== this.root && !g.name) g = g.parent;
      let parent: string | null = null;
      if (g && g !== this.root && g.parent !== this.root) {
        let gi = groups.get(g);
        if (!gi) { let id = g.name.replace(/_/g, " ").trim(); while (used.has(id)) id += "'"; used.add(id); gi = { id, children: [] }; groups.set(g, gi); }
        gi.children.push(p.id); parent = gi.id;
      }
      const s = new THREE.Box3().setFromObject(p.obj).getSize(new THREE.Vector3());
      const mat = (Array.isArray(p.meshes[0]!.material) ? p.meshes[0]!.material[0] : p.meshes[0]!.material) as THREE.Material;
      nodes.push({ id: p.id, name: p.name, parent, children: [], kind: "part", ...(mat?.name ? { material: mat.name } : {}),
        ...(this.units.toMm ? { size_mm: [s.x, s.y, s.z].map((v) => +(v * this.units.toMm!).toFixed(2)) as [number, number, number] } : {}) });
    } });
    for (const g of groups.values()) if (g.children.length > 1) nodes.unshift({ id: g.id, name: g.id, parent: null, children: g.children, kind: "assembly" });
    else nodes.forEach((n) => { if (n.parent === g.id) n.parent = null; });
    return nodes;
  }
  /** Measurements on the real geometry, in mm when the file's units are known (points in mm from the object's centre). */
  measureQuery(q: { kind: "size" | "distance" | "angle"; a: string | number[]; b?: string | number[]; c?: string | number[] }) {
    const toMm = this.units.toMm;
    const unit = toMm ? "mm" : this.units.label;
    const pt = (x: string | number[] | undefined) => {
      if (x === undefined) return null;
      if (Array.isArray(x)) return { at: this.center.clone().add(new THREE.Vector3(x[0], x[1], x[2]).divideScalar(toMm ?? 1)), box: null as THREE.Box3 | null, name: `(${x.join(", ")})` };
      const p = this.find(x); if (!p) return null;
      const box = new THREE.Box3().setFromObject(p.obj); return { at: box.getCenter(new THREE.Vector3()), box, name: p.name };
    };
    const k = toMm ?? 1, r = (v: number) => +(v * k).toFixed(2);
    const A = pt(q.a), B = pt(q.b), C = pt(q.c);
    if (!A) return { ok: false, note: `Não encontrei ${JSON.stringify(q.a)} no modelo.` };
    if (q.kind === "size") { if (!A.box) return { ok: false, note: "size precisa de uma peça." }; const s = A.box.getSize(new THREE.Vector3()); return { ok: true, part: A.name, size: [r(s.x), r(s.y), r(s.z)], unit, axes: "x, y (vertical), z da mesa" }; }
    if (!B) return { ok: false, note: `Não encontrei ${JSON.stringify(q.b)} no modelo.` };
    if (q.kind === "distance") {
      let gap: number | null = null;
      if (A.box && B.box) { const d = new THREE.Vector3(Math.max(0, A.box.min.x - B.box.max.x, B.box.min.x - A.box.max.x), Math.max(0, A.box.min.y - B.box.max.y, B.box.min.y - A.box.max.y), Math.max(0, A.box.min.z - B.box.max.z, B.box.min.z - A.box.max.z)); gap = r(d.length()); }
      return { ok: true, from: A.name, to: B.name, center_distance: r(A.at.distanceTo(B.at)), box_gap: gap, unit, note: this.explodeP > 0.01 ? "Medido na posição atual (há peças separadas)." : undefined };
    }
    if (!C) return { ok: false, note: `Não encontrei ${JSON.stringify(q.c)} no modelo.` };
    const u = A.at.clone().sub(B.at), w = C.at.clone().sub(B.at);
    return { ok: true, vertex: B.name, between: [A.name, C.name], degrees: +THREE.MathUtils.radToDeg(u.angleTo(w)).toFixed(2) };
  }

  /** Where the camera is, in words a second device can reproduce on its own screen size. */
  cameraPose(): CameraPose {
    const s = new THREE.Spherical().setFromVector3(this.camera.position.clone().sub(this.controls.target));
    return { yaw: +THREE.MathUtils.radToDeg(s.theta).toFixed(1), pitch: +(90 - THREE.MathUtils.radToDeg(s.phi)).toFixed(1), dist: +(s.radius / this.radius).toFixed(3), part: this.selected ?? "" };
  }

  // ---------- notes ----------
  setNotes(notes: Note[]) {
    for (const pin of this.notePins.values()) { pin.element.remove(); pin.parent?.remove(pin); }
    this.notePins.clear();
    for (const n of notes) {
      const p = this.find(n.part); if (!p) continue;
      const el = document.createElement("div"); el.className = "lab-note"; el.innerHTML = `<i></i><span></span>`; el.querySelector("span")!.textContent = n.text;
      const pin = new CSS2DObject(el); pin.position.fromArray(n.point); p.obj.add(pin); this.notePins.set(n.id, pin);
    }
    this.dirty = true;
  }
  /** The point clicked, in the part's own coordinates (so the note moves with the part). */
  localPoint(name: string, world: THREE.Vector3): [number, number, number] { const p = this.find(name)!; return p.obj.worldToLocal(world.clone()).toArray() as [number, number, number]; }

  // ---------- frame, input, loop ----------
  /** Half of the narrower field of view (a phone held upright is narrow sideways). */
  private halfFov() {
    const v = THREE.MathUtils.degToRad(this.camera.fov / 2), h = Math.atan(Math.tan(v) * this.camera.aspect);
    return Math.min(v, h);
  }
  private frame(snap: boolean) {
    if (!this.root) return;
    this.grid.position.set(this.center.x, new THREE.Box3().setFromObject(this.root).min.y - this.radius * 0.02, this.center.z);
    this.grid.scale.setScalar(this.radius * 1.6);
    this.fitShadow(this.radius);
    const d = this.radius / Math.sin(this.halfFov()) * 1.1;
    const pos = this.center.clone().add(new THREE.Vector3(0.62, 0.42, 0.66).normalize().multiplyScalar(d));
    this.camera.near = this.radius / 200; this.camera.far = this.radius * 200; this.camera.updateProjectionMatrix();
    if (snap) { this.camera.position.copy(pos); this.controls.target.copy(this.center); }
    else { const fp = this.camera.position.clone(), ft = this.controls.target.clone(); this.add({ from: 0, to: 1, start: performance.now(), dur: 520, ease: EASE_MOVE, set: (v) => { this.camera.position.lerpVectors(fp, pos, v); this.controls.target.lerpVectors(ft, this.center, v); } }); }
    this.controls.update(); this.dirty = true;
  }
  /** replace: the tween takes over from the one running under the same key (a new command starts from where the old one is). */
  private add(t: Tween, key?: string, replace = false) { if (key) { if (replace) this.stopKey(key); (t as Tween & { key?: string }).key = key; } this.tweens.push(t); this.dirty = true; }
  private downAt = { x: 0, y: 0 };
  private down = (e: PointerEvent) => { this.downAt = { x: e.clientX, y: e.clientY }; };
  private up = (e: PointerEvent) => {
    if (Math.hypot(e.clientX - this.downAt.x, e.clientY - this.downAt.y) > 4 || !this.root || this.gizmo.dragging) return; // a drag, not a click
    const r = this.renderer.domElement.getBoundingClientRect();
    const ray = new THREE.Raycaster(); ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), this.camera);
    const hit = ray.intersectObjects(this.parts.filter((p) => !p.hidden && p.opacity > 0.1).flatMap((p) => p.meshes), false)[0];
    const part = hit ? this.parts.find((p) => p.meshes.includes(hit.object as THREE.Mesh)) : undefined;
    this.onPick(part?.name ?? null, hit?.point ?? null);
  };
  private resize() { const w = this.host.clientWidth || 1, h = this.host.clientHeight || 1; this.renderer.setSize(w, h, false); this.labels.setSize(w, h); this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); this.dirty = true; }
  private loop = () => {
    this.raf = requestAnimationFrame(this.loop);
    // mechanisms follow the clock, not the frame rate (a slow device shows fewer frames, not a slower engine)
    const now = performance.now(), dt = Math.min(0.25, (now - this.lastT) / 1000); this.lastT = now;
    if (this.rig?.running && this.rig.step(dt)) this.dirty = true;
    this.adapt(dt);
    if (this.tweens.length) {
      // finished tweens call back once this frame's list is settled: a callback may start or stop other tweens
      const ended: Tween[] = [], run = this.tweens;
      this.tweens = [];
      const keep = run.filter((t) => { if (now < t.start) return true; const k = Math.min(1, (now - t.start) / Math.max(t.dur, 1)); t.set(t.from + (t.to - t.from) * t.ease(k)); if (k >= 1) { ended.push(t); return false; } return true; });
      this.stoppedKeys = new Set();
      for (const t of ended) { t.done?.(); this.onChange(); }
      const stopped = this.stoppedKeys;
      this.tweens = keep.filter((t) => !stopped.has((t as { key?: string }).key ?? "")).concat(this.tweens);
      this.dirty = true;
    }
    if (this.controls.update()) this.dirty = true;
    if (!this.dirty || document.hidden) return; // nothing moved: no frame drawn (quiet GPU)
    this.dirty = false;
    // the cut follows the object; a part wholly on the removed side, or made nearly see-through, loses its name too
    const b = new THREE.Box3();
    if (this.clipPlane && this.clipLocal && this.root) { this.root.updateMatrixWorld(true); this.clipPlane.copy(this.clipLocal).applyMatrix4(this.root.matrixWorld); }
    for (const p of this.parts) {
      let gone = !!this.applied && p.opacity < 0.25;
      if (!gone && this.clipPlane && this.clipLocal) { const c = this.clipPlane; b.setFromObject(p.obj); gone = [0, 1, 2, 3, 4, 5, 6, 7].every((i) => c.distanceToPoint(new THREE.Vector3(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z)) < 0); }
      if (gone !== !!p.label.userData.clipped) { p.label.userData.clipped = gone; p.label.element.style.visibility = gone ? "hidden" : ""; }
    }
    for (const p of this.parts) if (p.leader) p.leader.visible = p.label.visible && !p.hidden && !p.label.userData.dim && !p.label.userData.clipped;
    this.renderer.render(this.scene, this.camera); this.labels.render(this.scene, this.camera);
  };
  /** Adaptive quality: while things move, if this device draws under ~30 fps for 1.5 s, fewer pixels, then no shadows. */
  private adapt(dt: number) {
    if (!this.tweens.length && !this.rig?.running) { this.slow.frames = 0; this.slow.time = 0; return; }
    this.slow.frames++; this.slow.time += dt;
    if (this.slow.time < 1.5) return;
    const fps = this.slow.frames / this.slow.time; this.slow.frames = 0; this.slow.time = 0;
    if (fps >= 30 || this.slow.steps >= 3) return;
    this.slow.steps++;
    const pr = this.renderer.getPixelRatio();
    if (this.slow.steps === 1 && pr > 1) { this.renderer.setPixelRatio(Math.max(1, pr * 0.75)); this.quality = "medium"; }
    else { this.renderer.shadowMap.enabled = false; this.keyLight.castShadow = false; this.scene.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && m.material) (Array.isArray(m.material) ? m.material : [m.material]).forEach((x) => (x.needsUpdate = true)); }); this.quality = "low"; }
    this.resize();
  }
  snapshot() { this.renderer.render(this.scene, this.camera); return this.renderer.domElement.toDataURL("image/jpeg", 0.85); }
  dispose() {
    if (this.disposed) return; this.disposed = true;
    cancelAnimationFrame(this.raf); clearTimeout(this.lostTimer); this.ro.disconnect();
    const c = this.renderer.domElement;
    c.removeEventListener("pointerdown", this.down); c.removeEventListener("pointerup", this.up);
    c.removeEventListener("webglcontextlost", this.lost); c.removeEventListener("webglcontextrestored", this.restored);
    this.setStage(false); this.clear(); this.scene.environment?.dispose(); this.scene.environment = null;
    this.controls.dispose(); this.gizmo.dispose(); this.renderer.renderLists.dispose(); this.renderer.dispose();
    // the context itself goes back to the browser now, not whenever the page is garbage-collected
    try { this.renderer.forceContextLoss(); } catch { /* already lost */ }
    c.remove(); this.labels.domElement.remove();
    this.onChange = () => {}; this.onContext = () => {};
  }

  // ---------- rebuilding after a lost context: what is on the table comes back as it was ----------
  captureState(): SceneState {
    return {
      parts: this.parts.map((p) => ({ id: p.id, hidden: p.hidden, opacity: p.opacity, ex: p.ex, uPos: p.uPos.toArray() as [number, number, number], uQuat: p.uQuat.toArray() as [number, number, number, number], wire: p.wire })),
      exMode: this.exMode, spread: this.spread, explodeP: this.explodeP, selected: this.selected,
      camera: { pos: this.camera.position.toArray() as [number, number, number], target: this.controls.target.toArray() as [number, number, number] },
      applied: this.applied ? structuredClone(this.applied) : null, mechanism: this.rig?.running ?? false,
    };
  }
  restoreState(s: SceneState, speeds?: Record<string, number>) {
    this.exMode = s.exMode; this.spread = s.spread;
    for (const ps of s.parts) {
      const p = this.parts.find((x) => x.id === ps.id); if (!p) continue;
      p.ex = ps.ex; p.uPos.fromArray(ps.uPos); p.uQuat.fromArray(ps.uQuat); this.placePart(p);
      this.setHidden(p, ps.hidden); this.setOpacity(p, ps.opacity);
      if (ps.wire !== p.wire) { p.wire = ps.wire; for (const m of p.meshes) for (const mat of Array.isArray(m.material) ? m.material : [m.material]) { (mat as THREE.MeshStandardMaterial).wireframe = ps.wire; mat.needsUpdate = true; } }
    }
    this.explodeP = s.explodeP; this.exTarget = s.explodeP; this.placeRoot();
    this.applied = s.applied ? structuredClone(s.applied) : null;
    if (s.applied?.clip) { this.clipKey = ""; this.setClip(s.applied.clip); }
    this.camera.position.fromArray(s.camera.pos); this.controls.target.fromArray(s.camera.target); this.controls.update();
    if (s.selected) this.select(s.selected);
    if (s.mechanism) this.mechanism(true, speeds);
    this.dirty = true; this.onChange();
  }
}

/** STEP through occt-import-js (LGPL-2.1, loaded unmodified from its npm build on jsDelivr, at runtime). */
let occt: Promise<{ ReadStepFile: (b: Uint8Array, p: unknown) => OcctResult }> | null = null;
type OcctMesh = { name?: string; color?: [number, number, number]; attributes: { position: { array: number[] }; normal?: { array: number[] } }; index: { array: number[] } };
type OcctNode = { name?: string; meshes: number[]; children: OcctNode[] };
type OcctResult = { success: boolean; root: OcctNode; meshes: OcctMesh[] };
const OCCT = "https://cdn.jsdelivr.net/npm/occt-import-js@0.0.23/dist/";
function occtLib() {
  occt ??= new Promise((ok, fail) => {
    const s = document.createElement("script"); s.src = `${OCCT}occt-import-js.js`; s.async = true;
    s.onload = () => (window as unknown as { occtimportjs: (o: unknown) => Promise<never> }).occtimportjs({ locateFile: (f: string) => `${OCCT}${f}` }).then(ok, fail);
    s.onerror = () => { occt = null; fail(new Error("Não consegui baixar o leitor de STEP.")); };
    document.head.appendChild(s);
  });
  return occt;
}
async function loadStep(data: ArrayBuffer) {
  const lib = await occtLib();
  const r = lib.ReadStepFile(new Uint8Array(data), { linearUnit: "millimeter", linearDeflectionType: "bounding_box_ratio", linearDeflection: 0.001, angularDeflection: 0.5 });
  if (!r.success) throw new Error("O arquivo STEP não pôde ser lido.");
  const meshObj = (i: number) => {
    const m = r.meshes[i]!; const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(m.attributes.position.array, 3));
    if (m.attributes.normal) g.setAttribute("normal", new THREE.Float32BufferAttribute(m.attributes.normal.array, 3)); else g.computeVertexNormals();
    g.setIndex(m.index.array);
    const c = m.color ? new THREE.Color(m.color[0], m.color[1], m.color[2]) : new THREE.Color(0xb8c2cc);
    const mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: c, metalness: 0.45, roughness: 0.38, side: THREE.DoubleSide }));
    mesh.name = m.name || ""; return mesh;
  };
  const build = (n: OcctNode): THREE.Object3D => {
    const grp = new THREE.Group(); grp.name = n.name || "";
    for (const i of n.meshes) { const mm = meshObj(i); if (!mm.name) mm.name = grp.name; grp.add(mm); }
    for (const c of n.children) grp.add(build(c));
    return grp;
  };
  return build(r.root);
}

/** A short fingerprint of the file's bytes, so notes stay with this exact model. */
export async function fingerprint(data: ArrayBuffer) {
  const h = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(h)].slice(0, 16).map((b) => b.toString(16).padStart(2, "0")).join("");
}
export function formatOf(name: string): Format | null {
  const e = name.toLowerCase().split(".").pop();
  return e === "glb" ? "glb" : e === "gltf" ? "gltf" : e === "obj" ? "obj" : e === "stl" ? "stl" : e === "step" || e === "stp" ? "step" : null;
}

/** A dark photo studio: a large soft box overhead, two side strips and a back rim strip (reflections on metal and glass). */
function studioEnvironment() {
  const env = new THREE.Scene(); env.background = new THREE.Color(0.07, 0.07, 0.083);
  const box = (w: number, h: number, pos: [number, number, number], i: number, ry = 0, rx = 0) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(i, i, i * 1.02), side: THREE.DoubleSide }));
    m.position.set(...pos); m.rotation.set(rx, ry, 0); env.add(m);
  };
  box(7, 4, [0, 5, 0], 6, 0, Math.PI / 2);
  box(1.6, 6, [-6, 1.5, 1], 4, Math.PI / 2);
  box(1.6, 6, [6, 1.5, -1], 2.5, -Math.PI / 2);
  box(5, 1.6, [0, 1.2, -6], 3);
  box(8, 1, [0, -1.2, 6], 1.2, Math.PI);
  return env;
}
