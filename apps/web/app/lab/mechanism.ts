"use client";
/**
 * Kinematic rigs of the library models: how each moving node follows its driver (the crankshaft angle, a turbine
 * spool, the gearbox input…). Everything here is geometry read from the model file (axes, pivots, phases written by
 * the CAD build), never code from a scene. It is a kinematic illustration — exact positions for the geometry it
 * describes, no forces, no flow, no engineering calculation — and the viewer says so on screen.
 *
 * Frames: motion nodes live in their part's frame, which is the CAD frame (mm, Z up); they are driven by matrix.
 */
import * as THREE from "three";

type Motion = Record<string, unknown> & { kind: string; drive?: string };
type Node = { obj: THREE.Object3D; m: Motion; part: string };
const V = (a: unknown, fb: [number, number, number] = [0, 0, 0]) => new THREE.Vector3(...((Array.isArray(a) ? a : fb) as [number, number, number]));
const rad = THREE.MathUtils.degToRad;
const pinDir = (deg: number) => new THREE.Vector3(0, -Math.sin(rad(deg)), Math.cos(rad(deg)));

/** Valve lift of a cam lobe (raised cosine), as the CAD built the lobe: same function, same numbers. */
export function lobeLift(alpha: number, peak: number, lift: number, dur: number) {
  const d = ((((alpha - peak + 360) % 720) + 720) % 720) - 360;
  return Math.abs(d) >= dur / 2 ? 0 : lift * (0.5 + 0.5 * Math.cos((2 * Math.PI * d) / dur));
}
export function sliderS(phi: number, r: number, l: number) { const p = rad(phi); return r * Math.cos(p) + Math.sqrt(l * l - (r * Math.sin(p)) ** 2); }

export class Rig {
  private nodes: Node[] = [];
  readonly drivers = new Map<string, number>(); // driver → angle in degrees
  private speeds = new Map<string, number>(); // driver → rpm
  private gear: string | null = null;
  running = false;
  /** gearbox state: which gear is engaged and how far the sleeve has moved (0..1) */
  private shift = { from: null as string | null, to: null as string | null, t: 1 };

  constructor(root: THREE.Object3D) {
    root.traverse((o) => {
      const m = o.userData as Motion & { nomadMotion?: string };
      if (!m.nomadMotion || !m.kind) return;
      let part = ""; for (let p: THREE.Object3D | null = o; p; p = p.parent) if (p.userData.nomadPart) { part = String(p.userData.nomadId); break; }
      o.matrixAutoUpdate = false;
      this.nodes.push({ obj: o, m: m as Motion, part });
      if (m.drive) this.drivers.set(m.drive, 0);
    });
    this.apply();
  }
  get size() { return this.nodes.length; }
  get driverNames() { return [...this.drivers.keys()]; }
  /** Parts that move when this rig runs (to frame or present them). */
  movingParts() { return [...new Set(this.nodes.filter((n) => n.m.kind !== "fixed").map((n) => n.part))]; }

  start(speeds: Record<string, number>) { for (const [k, v] of Object.entries(speeds)) if (this.drivers.has(k)) this.speeds.set(k, v); this.running = this.speeds.size > 0; }
  stop() { this.speeds.clear(); this.running = false; }
  /** Engages a gear (gearbox models): the sleeve slides over ~0.6 s, then the power path turns. */
  engage(gear: string | null) { this.shift = { from: this.gear, to: gear, t: 0 }; this.gear = gear; }
  get engaged() { return this.gear; }
  /** Back to the pose the file was built in. */
  reset() { for (const k of this.drivers.keys()) this.drivers.set(k, 0); this.gear = null; this.shift = { from: null, to: null, t: 1 }; this.apply(); }

  /** Advances the drivers by dt seconds; returns true if anything moved. */
  step(dt: number) {
    let moved = false;
    if (this.shift.t < 1) { this.shift.t = Math.min(1, this.shift.t + dt / 0.6); moved = true; }
    for (const [k, rpm] of this.speeds) { this.drivers.set(k, ((this.drivers.get(k) ?? 0) + rpm * 6 * dt) % 1_440_000); moved = true; }
    if (moved) this.apply();
    return moved;
  }

  /** How far a sleeve has slid now (mm), eased in-out while a gear is being engaged. */
  private shiftOffset(pos: Record<string, number> | undefined) {
    if (!pos) return 0;
    const at = (g: string | null) => (g && g in pos ? pos[g]! : (pos.neutral ?? 0));
    const t = this.shift.t, e = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
    return at(this.shift.from) + (at(this.shift.to) - at(this.shift.from)) * e;
  }

  apply() {
    const M = new THREE.Matrix4(), T = new THREE.Matrix4(), R = new THREE.Matrix4(), q = new THREE.Quaternion();
    for (const { obj, m } of this.nodes) {
      const a = this.drivers.get(String(m.drive)) ?? 0;
      M.identity();
      switch (m.kind) {
        case "rotate": {
          // turns about an axis through a point (crankshaft, camshaft, a gear, a spool), at ratio × the driver;
          // a gearbox shaft only turns when the engaged gear says so (ratio_by_gear)
          let ratio = Number(m.ratio ?? 1);
          const byGear = m.ratio_by_gear as Record<string, number> | undefined;
          if (byGear) ratio = this.gear ? (byGear[this.gear] ?? 0) : Number(byGear.neutral ?? 0);
          const p = V(m.point); q.setFromAxisAngle(V(m.axis, [1, 0, 0]).normalize(), rad(a * ratio + Number(m.phase ?? 0)));
          M.makeTranslation(p.x, p.y, p.z).multiply(R.makeRotationFromQuaternion(q)).multiply(T.makeTranslation(-p.x, -p.y, -p.z));
          // a part that turns and slides (a synchronizer sleeve, the reverse idler): the slide comes first
          if (m.shift_axis) { const d = this.shiftOffset(m.shift_positions as Record<string, number> | undefined), s = V(m.shift_axis).multiplyScalar(d); M.premultiply(T.makeTranslation(s.x, s.y, s.z)); }
          break;
        }
        case "slider_crank": { // a piston: distance from the crank axis along its bore
          const r = Number(m.r), l = Number(m.l), phi0 = Number(m.phi0);
          const d = sliderS(phi0 + a, r, l) - sliderS(phi0, r, l);
          const ax = V(m.axis).multiplyScalar(d); M.makeTranslation(ax.x, ax.y, ax.z);
          break;
        }
        case "conrod": { // big end on the crankpin, small end on the piston pin
          const r = Number(m.r), l = Number(m.l), x = Number(m.x), pin0 = Number(m.pin0), bank = Number(m.bank), u = V(m.axis);
          const big = (al: number) => pinDir(pin0 + al).multiplyScalar(r).add(new THREE.Vector3(x, 0, 0));
          const small = (al: number) => u.clone().multiplyScalar(sliderS(pin0 + al - bank, r, l)).add(new THREE.Vector3(x, 0, 0));
          const P0 = big(0), P = big(a), d0 = small(0).sub(P0).normalize(), d = small(a).sub(P).normalize();
          q.setFromUnitVectors(d0, d);
          M.makeTranslation(P.x, P.y, P.z).multiply(R.makeRotationFromQuaternion(q)).multiply(T.makeTranslation(-P0.x, -P0.y, -P0.z));
          break;
        }
        case "follower": { // lifter, pushrod, valve: lift of the lobe along an axis
          const L = lobeLift(a, Number(m.peak), Number(m.lift), Number(m.dur)), ax = V(m.axis).multiplyScalar(L);
          M.makeTranslation(ax.x, ax.y, ax.z);
          break;
        }
        case "rocker": { // the pushrod end goes up by the lift: the rocker turns lift/arm about its trunnion
          const L = lobeLift(a, Number(m.peak), Number(m.lift), Number(m.dur)), p = V(m.point);
          q.setFromAxisAngle(V(m.axis, [1, 0, 0]).normalize(), L / Number(m.arm));
          M.makeTranslation(p.x, p.y, p.z).multiply(R.makeRotationFromQuaternion(q)).multiply(T.makeTranslation(-p.x, -p.y, -p.z));
          break;
        }
        case "spring": { // a valve spring compresses along its axis about its seat
          const L = lobeLift(a, Number(m.peak), Number(m.lift), Number(m.dur)), h = Number(m.height), k = (h - L) / h;
          const ax = V(m.axis).normalize(), p = V(m.seat);
          const S = new THREE.Matrix4().set(
            1 + (k - 1) * ax.x * ax.x, (k - 1) * ax.x * ax.y, (k - 1) * ax.x * ax.z, 0,
            (k - 1) * ax.y * ax.x, 1 + (k - 1) * ax.y * ax.y, (k - 1) * ax.y * ax.z, 0,
            (k - 1) * ax.z * ax.x, (k - 1) * ax.z * ax.y, 1 + (k - 1) * ax.z * ax.z, 0, 0, 0, 0, 1);
          M.makeTranslation(p.x, p.y, p.z).multiply(S).multiply(T.makeTranslation(-p.x, -p.y, -p.z));
          break;
        }
        case "shift": { // a shift fork slides with its sleeve to the gear it engages
          const d = this.shiftOffset(m.positions as Record<string, number> | undefined), ax = V(m.axis).multiplyScalar(d);
          M.makeTranslation(ax.x, ax.y, ax.z);
          break;
        }
        case "oscillate": { // a balance wheel or a pallet fork: swings ±amplitude at its own frequency (Hz), in time
          const p = V(m.point), t = (this.drivers.get(String(m.drive)) ?? 0) / 360 / Number(m.base_rps ?? 1); // seconds
          const ang = Number(m.amplitude) * Math.sin(2 * Math.PI * Number(m.hz) * t + rad(Number(m.phase ?? 0)));
          const shaped = m.snap ? Math.sign(ang) * Math.min(1, Math.abs(ang) / (Number(m.amplitude) * 0.25)) * Number(m.snap) : ang;
          q.setFromAxisAngle(V(m.axis, [0, 0, 1]).normalize(), rad(shaped));
          M.makeTranslation(p.x, p.y, p.z).multiply(R.makeRotationFromQuaternion(q)).multiply(T.makeTranslation(-p.x, -p.y, -p.z));
          break;
        }
        case "step": { // an escape wheel: advances one tooth per half-oscillation, in steps
          const p = V(m.point), t = (this.drivers.get(String(m.drive)) ?? 0) / 360 / Number(m.base_rps ?? 1);
          const beats = t * Number(m.hz) * 2, k = Math.floor(beats), f = beats - k, jump = Math.min(1, f / 0.12);
          const ang = (k + jump) * (360 / Number(m.teeth)) / 2 * Number(m.dir ?? 1);
          q.setFromAxisAngle(V(m.axis, [0, 0, 1]).normalize(), rad(ang));
          M.makeTranslation(p.x, p.y, p.z).multiply(R.makeRotationFromQuaternion(q)).multiply(T.makeTranslation(-p.x, -p.y, -p.z));
          break;
        }
      }
      obj.matrix.copy(M); obj.matrixWorldNeedsUpdate = true;
    }
  }
}
