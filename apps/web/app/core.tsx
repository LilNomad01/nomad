"use client";
import { useEffect, useRef } from "react";
import type { CoreState } from "../lib/agent-state";
import { onLevel } from "./voice";

/** A shockwave through the core; call it when something real happens. */
export const pulseCore = (strength = 1) => dispatchEvent(new CustomEvent("nomad-pulse", { detail: strength }));

export const CORE_LABEL: Record<CoreState, string> = {
  idle: "Em repouso", listening: "Ouvindo", thinking: "Interpretando", delegating: "Delegando", executing: "Executando",
  speaking: "Falando", done: "Concluído", waiting_approval: "Aguardando sua decisão", error: "Algo falhou",
};

/** How each real state moves the structure. Values are eased over ~600 ms, never switched abruptly. */
const LOOK: Record<CoreState, { act: number; speed: number; amp: number; freq: number; flow: number; tint: [number, number, number]; tintMix: number }> = {
  idle:             { act: .12, speed: .22, amp: .07, freq: 1.6, flow: 0,   tint: [1, 1, 1], tintMix: 0 },
  listening:        { act: .3,  speed: .4,  amp: .08, freq: 1.8, flow: 0,   tint: [1, 1, 1], tintMix: 0 },
  thinking:         { act: .62, speed: .75, amp: .15, freq: 3.2, flow: .3,  tint: [1, 1, 1], tintMix: 0 },
  delegating:       { act: .5,  speed: .5,  amp: .1,  freq: 2.2, flow: .2,  tint: [1, 1, 1], tintMix: 0 },
  executing:        { act: .78, speed: .6,  amp: .11, freq: 2.4, flow: 1,   tint: [1, 1, 1], tintMix: 0 },
  speaking:         { act: .55, speed: .5,  amp: .12, freq: 1.8, flow: .2,  tint: [1, 1, 1], tintMix: 0 },
  // a short settle after real work finished: calm, a little brighter, green-leaning (then back to rest)
  done:             { act: .35, speed: .3,  amp: .06, freq: 1.5, flow: 0,   tint: [.62, 1, .8], tintMix: .35 },
  waiting_approval: { act: .08, speed: .12, amp: .05, freq: 1.4, flow: 0,   tint: [.96, .7, .33], tintMix: .55 },
  error:            { act: .1,  speed: .18, amp: .06, freq: 1.5, flow: 0,   tint: [.97, .44, .44], tintMix: .5 },
};

export type Satellite = { id: string; label: string; live: "out" | "in" | null; on: boolean };

const SHAPE = `
precision mediump float;
attribute vec3 aDir; attribute vec2 aSeed;
uniform float uTime, uAmp, uFreq, uRot, uAspect, uScale, uPx, uAct, uFlow, uLevel, uWave, uWaveK;
varying float vB; varying float vZ;
float h(vec3 p){ return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
float noise(vec3 p){ vec3 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(mix(h(i), h(i + vec3(1,0,0)), f.x), mix(h(i + vec3(0,1,0)), h(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(h(i + vec3(0,0,1)), h(i + vec3(1,0,1)), f.x), mix(h(i + vec3(0,1,1)), h(i + vec3(1,1,1)), f.x), f.y), f.z); }
vec3 place(vec3 d, float layer){
  float n = noise(d * uFreq + vec3(0., uTime * .35, uTime * .21)) + .5 * noise(d * uFreq * 2.3 - vec3(uTime * .3));
  float r = mix(.36, 1., layer);
  // a shockwave travels outward when something real happens (a message, a reply, a state change)
  float wave = uWaveK * exp(-pow((r - uWave) * 7., 2.)) * (1. - clamp(uWave, 0., 1.4) / 1.4);
  // the voice pushes the outer shell like a membrane
  float voice = uLevel * (.25 + .75 * noise(d * 3. + uTime * 2.)) * layer;
  return d * r * (1. + (n - .75) * 1.6 * uAmp + wave * .35 + voice * .28) * (1. + .022 * sin(uTime * 1.1 + layer * 2.));
}
vec4 project(vec3 p){
  float c = cos(uRot), s = sin(uRot); p = vec3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z);
  p = vec3(p.x, .95 * p.y - .31 * p.z, .31 * p.y + .95 * p.z);
  vZ = p.z; float w = 3.3 - p.z;
  return vec4(vec2(p.x / uAspect, p.y) * (2.3 / w) * uScale, 0., 1.);
}
float flow(vec3 d){ return uFlow * pow(max(0., sin(dot(d, normalize(vec3(.3, 1., .2))) * 7. - uTime * 2.6)), 14.); }
`;
const POINTS_VS = `${SHAPE}
uniform float uGlow;
void main(){
  vec3 p = place(aDir, aSeed.x);
  gl_Position = project(p);
  float tw = .55 + .45 * sin(uTime * (0.6 + aSeed.y * 1.7) + aSeed.y * 40.);
  float r = mix(.36, 1., aSeed.x);
  float wave = uWaveK * exp(-pow((r - uWave) * 7., 2.)) * (1. - clamp(uWave, 0., 1.4) / 1.4);
  vB = (.3 + .7 * aSeed.x) * (.45 + .55 * tw) * (.6 + .7 * uAct + uLevel * .9) + flow(aDir) * 1.3 + wave * 1.6;
  gl_PointSize = uPx * uGlow * (.85 + 1.9 * pow(aSeed.y, 3.) * aSeed.x) * (1. + .4 * vZ) * (1. + uLevel * .5);
}`;
const LINES_VS = `${SHAPE}
void main(){
  gl_Position = project(place(aDir, aSeed.x));
  vB = (.05 + .16 * uAct) + flow(aDir) * .7;
}`;
const FS = `
precision mediump float;
uniform vec3 uTint; uniform float uTintMix, uAct, uRound, uSoft;
varying float vB; varying float vZ;
void main(){
  float a = 1.;
  if (uRound > .5) { vec2 c = gl_PointCoord - .5; float r = dot(c, c); if (r > .25) discard; a = uSoft > .5 ? pow(smoothstep(.25, 0., r), 3.) * .16 : smoothstep(.25, 0., r); }
  vec3 silver = vec3(.86, .89, .94), cyan = vec3(.447, .875, 1.);
  vec3 col = mix(mix(silver, cyan, clamp(.25 + uAct * .9, 0., 1.)), uTint, uTintMix);
  gl_FragColor = vec4(col * vB, a * vB * (.55 + .45 * smoothstep(-1.2, 1., vZ)));
}`;
// agent links are drawn in screen space: a pulse leaves the core (delegation) or comes back (result)
const SAT_VS = `
precision mediump float;
attribute vec2 aPos; attribute float aT; attribute float aLive;
varying float vT; varying float vLive;
uniform float uPx;
void main(){ vT = aT; vLive = aLive; gl_Position = vec4(aPos, 0., 1.); gl_PointSize = uPx; }`;
const SAT_FS = `
precision mediump float;
varying float vT; varying float vLive;
uniform float uTime, uPoint;
void main(){
  vec3 cyan = vec3(.447, .875, 1.), silver = vec3(.55, .58, .64);
  if (uPoint > .5) { vec2 c = gl_PointCoord - .5; float r = dot(c, c); if (r > .25) discard;
    float on = step(.5, abs(vLive)); gl_FragColor = vec4(mix(silver, cyan, on), smoothstep(.25, .05, r) * (.5 + .5 * on)); return; }
  float dir = vLive > 1.5 ? -1. : 1.;
  float phase = fract(uTime * .55); float head = dir > 0. ? phase : 1. - phase;
  float pulse = abs(vLive) > .5 ? exp(-pow((vT - head) * 9., 2.)) : 0.;
  float base = abs(vLive) > .5 ? .16 : .045;
  gl_FragColor = vec4(cyan, (base + pulse * .85) * smoothstep(0., .12, vT));
}`;

function program(gl: WebGLRenderingContext, vs: string, fs: string) {
  const p = gl.createProgram()!;
  for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as const) {
    const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? "shader");
    gl.attachShader(p, s);
  }
  gl.linkProgram(p);
  return p;
}

/** Points on a sphere in shells, plus a few hundred links between close neighbours of the outer shell. */
function build(count: number) {
  const dirs = new Float32Array(count * 3), seeds = new Float32Array(count * 2);
  const golden = Math.PI * (3 - Math.sqrt(5));
  let r = 7;
  const rand = () => ((r = (r * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < count; i++) {
    const y = 1 - (i / (count - 1)) * 2, rad = Math.sqrt(1 - y * y), t = golden * i;
    const j = .05;
    const x = Math.cos(t) * rad + (rand() - .5) * j, z = Math.sin(t) * rad + (rand() - .5) * j, yy = y + (rand() - .5) * j;
    const len = Math.hypot(x, yy, z);
    dirs.set([x / len, yy / len, z / len], i * 3);
    const layer = rand() < .62 ? .82 + rand() * .18 : Math.pow(rand(), .7) * .8;
    seeds.set([layer, rand()], i * 2);
  }
  const outer: number[] = [];
  for (let i = 0; i < count && outer.length < 700; i += Math.max(1, Math.floor(count / 1400))) if (seeds[i * 2]! > .9) outer.push(i);
  const pairs: number[] = [];
  for (const a of outer) {
    let best = [-1, -1], dist = [9, 9];
    for (const b of outer) {
      if (b === a) continue;
      const d = (dirs[a * 3]! - dirs[b * 3]!) ** 2 + (dirs[a * 3 + 1]! - dirs[b * 3 + 1]!) ** 2 + (dirs[a * 3 + 2]! - dirs[b * 3 + 2]!) ** 2;
      if (d < dist[0]!) { dist = [d, dist[0]!]; best = [b, best[0]!]; } else if (d < dist[1]!) { dist[1] = d; best[1] = b; }
    }
    for (const b of best) if (b > a && b >= 0) pairs.push(a, b);
  }
  const ldirs = new Float32Array(pairs.length * 3), lseeds = new Float32Array(pairs.length * 2);
  pairs.forEach((p, i) => { ldirs.set(dirs.subarray(p * 3, p * 3 + 3), i * 3); lseeds.set(seeds.subarray(p * 2, p * 2 + 2), i * 2); });
  return { dirs, seeds, ldirs, lseeds, lines: pairs.length };
}

const reduced = () => typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * The intelligence core: a WebGL point structure that breathes, reorganises and sends pulses to the agents
 * that are really working. Runs on the GPU, pauses when hidden, drops detail when the machine struggles.
 */
export function Core({ state, size, satellites = [] }: { state: CoreState; size?: number; satellites?: Satellite[] }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const labels = useRef<HTMLDivElement>(null);
  const target = useRef(LOOK[state]); target.current = LOOK[state];
  const sats = useRef(satellites); sats.current = satellites;

  useEffect(() => {
    const el = canvas.current!;
    const gl = el.getContext("webgl", { antialias: false, alpha: true, premultipliedAlpha: false, powerPreference: "low-power" });
    if (!gl) { el.dataset.fallback = "true"; return; }
    let shape: ReturnType<typeof build>, count = Math.min(4800, Math.max(2200, Math.round(((size ?? el.clientWidth) || 600) * 6)));
    let pts: WebGLProgram, lns: WebGLProgram, sat: WebGLProgram;
    // a machine without working WebGL gets the static light instead of a broken page
    try { pts = program(gl, POINTS_VS, FS); lns = program(gl, LINES_VS, FS); sat = program(gl, SAT_VS, SAT_FS); }
    catch { el.dataset.fallback = "true"; return; }
    const buf = { dir: gl.createBuffer()!, seed: gl.createBuffer()!, ldir: gl.createBuffer()!, lseed: gl.createBuffer()!, sat: gl.createBuffer()! };
    const upload = () => {
      shape = build(count);
      for (const [b, data] of [[buf.dir, shape.dirs], [buf.seed, shape.seeds], [buf.ldir, shape.ldirs], [buf.lseed, shape.lseeds]] as const) {
        gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      }
    };
    upload();
    const cur = { ...LOOK.idle, tint: [...LOOK.idle.tint] as number[] };
    let level = 0, levelTarget = 0, waveAt = -1e9, waveK = 0;
    const offLevel = onLevel((v) => { levelTarget = v; loop(); });
    const pulse = (e: Event) => { waveAt = performance.now(); waveK = Number((e as CustomEvent).detail ?? 1); loop(); };
    addEventListener("nomad-pulse", pulse);
    let raf = 0, last = performance.now(), t = Math.random() * 100, rot = 0, visible = true, slow = 0, frames = 0, dpr = Math.min(1.5, devicePixelRatio || 1);
    const still = reduced();

    const resize = () => {
      const w = size ?? el.clientWidth, h = size ?? el.clientHeight;
      el.width = Math.max(1, Math.round(w * dpr)); el.height = Math.max(1, Math.round(h * dpr));
      gl.viewport(0, 0, el.width, el.height);
    };
    resize();
    const ro = new ResizeObserver(resize); ro.observe(el);
    const io = new IntersectionObserver(([e]) => { visible = !!e?.isIntersecting; if (visible) loop(); }); io.observe(el);
    const vis = () => { if (!document.hidden) loop(); };
    el.addEventListener("webglcontextlost", (e) => { e.preventDefault(); cancelAnimationFrame(raf); visible = false; el.dataset.fallback = "true"; });
    document.addEventListener("visibilitychange", vis);
    el.addEventListener("redraw", loop);

    const attrib = (p: WebGLProgram, name: string, b: WebGLBuffer, n: number) => {
      const loc = gl.getAttribLocation(p, name); if (loc < 0) return;
      gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, n, gl.FLOAT, false, 0, 0);
    };
    const uniforms = (p: WebGLProgram, round: number, px: number) => {
      gl.useProgram(p);
      const u = (n: string) => gl.getUniformLocation(p, n);
      const aspect = el.width / el.height;
      const fit = Math.min(1, aspect) * (size ? .95 : .9);
      gl.uniform1f(u("uTime"), t); gl.uniform1f(u("uAmp"), cur.amp); gl.uniform1f(u("uFreq"), cur.freq); gl.uniform1f(u("uRot"), rot);
      gl.uniform1f(u("uAspect"), aspect); gl.uniform1f(u("uScale"), fit / 1.02); gl.uniform1f(u("uPx"), px); gl.uniform1f(u("uAct"), cur.act);
      gl.uniform1f(u("uFlow"), cur.flow); gl.uniform3fv(u("uTint"), cur.tint); gl.uniform1f(u("uTintMix"), cur.tintMix); gl.uniform1f(u("uRound"), round);
      gl.uniform1f(u("uLevel"), level); gl.uniform1f(u("uWave"), (performance.now() - waveAt) / 1000 * .9); gl.uniform1f(u("uWaveK"), waveK); gl.uniform1f(u("uGlow"), 1); gl.uniform1f(u("uSoft"), 0);
      return aspect;
    };

    function draw() {
      gl!.clearColor(0, 0, 0, 0); gl!.clear(gl!.COLOR_BUFFER_BIT);
      gl!.enable(gl!.BLEND); gl!.blendFunc(gl!.SRC_ALPHA, gl!.ONE);
      const px = Math.max(1.2, Math.min(3.4, el.height / 260)) * dpr;
      uniforms(lns, 0, px);
      attrib(lns, "aDir", buf.ldir, 3); attrib(lns, "aSeed", buf.lseed, 2);
      gl!.drawArrays(gl!.LINES, 0, shape.lines);
      const aspect = uniforms(pts, 1, px);
      attrib(pts, "aDir", buf.dir, 3); attrib(pts, "aSeed", buf.seed, 2);
      gl!.drawArrays(gl!.POINTS, 0, count);
      // bloom: the same points again, large and faint (cheaper than a blur pass)
      gl!.uniform1f(gl!.getUniformLocation(pts, "uGlow"), 4.2); gl!.uniform1f(gl!.getUniformLocation(pts, "uSoft"), 1);
      gl!.drawArrays(gl!.POINTS, 0, Math.min(count, 1400));

      // satellites: the agents on a tilted ring around the core
      const list = sats.current;
      if (!list.length) return;
      const fit = Math.min(1, aspect) * (size ? .95 : .9) / 1.02;
      const line: number[] = [], dots: number[] = [];
      const kids = labels.current?.children;
      list.forEach((s, i) => {
        const a = (i / list.length) * Math.PI * 2 + t * .025;
        const x = Math.cos(a) * 1.42, z = Math.sin(a) * 1.42, y = Math.sin(a * 2 + .6) * .1 - .08;
        const py = .95 * y - .31 * z, pz = .31 * y + .95 * z, w = 3.3 - pz;
        const sx = (x / aspect) * (2.3 / w) * fit, sy = py * (2.3 / w) * fit;
        const live = s.live === "out" ? 1 : s.live === "in" ? 2 : 0;
        const steps = 24;
        for (let k = 0; k < steps; k++) for (const kk of [k, k + 1]) { const f = kk / steps; line.push(sx * (.12 + .88 * f), sy * (.12 + .88 * f), f, live); }
        dots.push(sx, sy, 1, s.on ? (live ? 1 : .6) : 0);
        const lab = kids?.[i] as HTMLElement | undefined;
        if (lab) { lab.style.transform = `translate(${((sx + 1) / 2) * el.clientWidth}px, ${((1 - sy) / 2) * el.clientHeight}px)`; lab.style.opacity = pz < -.15 ? ".22" : "1"; }
      });
      gl!.useProgram(sat);
      const su = (n: string) => gl!.getUniformLocation(sat, n);
      gl!.uniform1f(su("uTime"), t);
      gl!.bindBuffer(gl!.ARRAY_BUFFER, buf.sat);
      const put = (data: number[], mode: number, point: number, n: number) => {
        gl!.bufferData(gl!.ARRAY_BUFFER, new Float32Array(data), gl!.DYNAMIC_DRAW);
        for (const [name, size_, off] of [["aPos", 2, 0], ["aT", 1, 8], ["aLive", 1, 12]] as const) {
          const loc = gl!.getAttribLocation(sat, name); gl!.enableVertexAttribArray(loc); gl!.vertexAttribPointer(loc, size_, gl!.FLOAT, false, 16, off);
        }
        gl!.uniform1f(su("uPoint"), point); gl!.uniform1f(su("uPx"), 7 * dpr);
        gl!.drawArrays(mode, 0, n);
      };
      put(line, gl!.LINES, 0, line.length / 4);
      put(dots, gl!.POINTS, 1, dots.length / 4);
    }

    function loop() {
      cancelAnimationFrame(raf);
      if (!visible || document.hidden) return;
      raf = requestAnimationFrame((now) => {
        const dt = Math.min(.1, (now - last) / 1000);
        const goal = target.current;
        // calm states run at 30 fps: the eye does not see the difference, the battery does
        const calm = goal.act < .2 && !sats.current.some((s) => s.live) && level < .02 && now - waveAt > 1800;
        if (calm && now - last < 31) return loop();
        last = now;
        // state changes settle in ~300 ms with a fast start and soft landing (the exponential follow is the
        // continuous form of the ease-out cubic-bezier(0.22, 1, 0.36, 1) curve)
        const k = 1 - Math.exp(-dt * 10);
        for (const key of ["act", "speed", "amp", "freq", "flow", "tintMix"] as const) cur[key] += (goal[key] - cur[key]) * k;
        // mic/voice level: attack ~80 ms, release ~200 ms (95% of the way), so the core breathes with the audio
        level += (levelTarget - level) * (1 - Math.exp(-dt * (levelTarget > level ? 37 : 15)));
        cur.tint = cur.tint.map((v, i) => v + (goal.tint[i]! - v) * k);
        t += dt * cur.speed * 2; rot += dt * (.05 + cur.speed * .12);
        draw();
        // a machine that cannot keep up gets fewer points instead of a stuttering animation
        frames++; if (dt > .026) slow++;
        if (frames >= 90) { if (slow > 40 && count > 1500) { count = Math.round(count * .6); dpr = Math.max(1, dpr * .85); resize(); upload(); } frames = slow = 0; }
        if (!still) loop();
      });
    }
    loop();
    return () => { offLevel(); removeEventListener("nomad-pulse", pulse); cancelAnimationFrame(raf); ro.disconnect(); io.disconnect(); document.removeEventListener("visibilitychange", vis); gl.getExtension("WEBGL_lose_context")?.loseContext(); };
  }, [size]);

  // every real state change sends a wave through the structure
  const first = useRef(true);
  useEffect(() => { if (first.current) { first.current = false; return; } pulseCore(state === "error" ? .6 : 1); if (reduced()) canvas.current?.dispatchEvent(new Event("redraw")); }, [state]);

  const style = size ? { width: size, height: size } : undefined;
  return (
    <div className="core" data-state={state} style={{ position: size ? "relative" : "absolute", inset: size ? undefined : 0, ...style }} aria-label={`Núcleo: ${CORE_LABEL[state]}`} role="img">
      <canvas ref={canvas} style={size ? { width: size, height: size, display: "block" } : undefined} />
      <div ref={labels} className="sat-labels" aria-hidden="true">
        {satellites.map((s) => <span key={s.id} data-on={s.on} data-live={!!s.live}>{s.label}</span>)}
      </div>
    </div>
  );
}
