"use client";
/**
 * Optional hand control with MediaPipe Hand Landmarker (Apache-2.0), loaded from jsDelivr / Google's model storage
 * only when the owner turns it on. Runs entirely in the browser: no frame leaves the machine.
 *  - pinch (thumb + index) and move: turn the model
 *  - pinch with both hands and pull apart / together: zoom
 *  - open hand held still ~0.8 s: explode / assemble
 */
type Landmark = { x: number; y: number; z: number };
export type GestureEvents = { orbit: (dx: number, dy: number) => void; zoom: (f: number) => void; toggle: () => void; status: (s: string) => void };

import { acquireCamera } from "../camera";
const VISION = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.4.0";
const MODEL = "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";

export async function startGestures(video: HTMLVideoElement, on: GestureEvents, cancelled: () => boolean = () => false) {
  // the recognizer first: the camera is only turned on once it can really be used
  on.status("Carregando o reconhecimento de mãos…");
  let hands: { detectForVideo: (v: HTMLVideoElement, t: number) => unknown; close?: () => void };
  try {
    const vision = await import(/* webpackIgnore: true */ /* turbopackIgnore: true */ `${VISION}/vision_bundle.mjs`);
    const files = await vision.FilesetResolver.forVisionTasks(`${VISION}/wasm`);
    hands = await vision.HandLandmarker.createFromOptions(files, { baseOptions: { modelAssetPath: MODEL, delegate: "GPU" }, runningMode: "VIDEO", numHands: 2 });
  } catch { throw new Error("não consegui carregar o reconhecimento de mãos (MediaPipe)."); }
  if (cancelled()) { hands.close?.(); throw new Error("cancelado."); }
  on.status("Pedindo a câmera…");
  // the camera already open in a call is reused (one capture for the whole app)
  let cam: Awaited<ReturnType<typeof acquireCamera>>;
  try { cam = await acquireCamera({ facingMode: "user", width: 640, height: 480 }); }
  catch (e) { hands.close?.(); throw new Error((e as Error).name === "NotAllowedError" ? "a câmera não foi autorizada." : "câmera indisponível."); }
  const stream = cam.stream;
  const release = () => { cam.release(); video.srcObject = null; hands.close?.(); };
  // turned off while the camera was being asked for: release it at once, nothing keeps running
  if (cancelled()) { release(); throw new Error("cancelado."); }
  try { video.srcObject = stream; await video.play(); } catch { release(); throw new Error("não consegui ler a câmera."); }
  on.status("Mãos: pinça e arraste para girar · duas pinças para zoom · mão aberta parada para explodir");

  let stop = false, last = -1, prev: { x: number; y: number } | null = null, prevSpread: number | null = null, openSince = 0, cooldown = 0;
  const pinch = (h: Landmark[]) => Math.hypot(h[4]!.x - h[8]!.x, h[4]!.y - h[8]!.y) < 0.055;
  const open = (h: Landmark[]) => [8, 12, 16, 20].every((tip) => h[tip]!.y < h[tip - 2]!.y - 0.02) && !pinch(h);
  // hands, voice and the 3D view share the main thread: a slow detection skips frames instead of holding the others
  let skip = 0;
  const loop = () => {
    if (stop) return;
    if (skip > 0) { skip--; requestAnimationFrame(loop); return; }
    if (video.currentTime !== last && video.readyState >= 2) {
      last = video.currentTime;
      const t0 = performance.now();
      let r: { landmarks: Landmark[][] };
      try { r = hands.detectForVideo(video, t0) as { landmarks: Landmark[][] }; }
      catch { stop = true; release(); on.status("O reconhecimento de mãos parou (a GPU recusou). Ligue os gestos de novo."); return; }
      const took = performance.now() - t0; if (took > 24) skip = Math.min(3, Math.floor(took / 16));
      const hs = r.landmarks ?? [];
      const pinching = hs.filter(pinch);
      if (pinching.length === 2) {
        const a = pinching[0]![8]!, b = pinching[1]![8]!; const spread = Math.hypot(a.x - b.x, a.y - b.y);
        if (prevSpread) on.zoom(spread / prevSpread);
        prevSpread = spread; prev = null;
      } else if (pinching.length === 1) {
        const p = pinching[0]![8]!; prevSpread = null;
        if (prev) on.orbit(-(p.x - prev.x) * 4.2, (p.y - prev.y) * 3.2); // the camera image is mirrored
        prev = { x: p.x, y: p.y };
      } else { prev = null; prevSpread = null; }
      const now = performance.now();
      if (hs.length === 1 && open(hs[0]!) && now > cooldown) { openSince ||= now; if (now - openSince > 800) { on.toggle(); openSince = 0; cooldown = now + 1500; } }
      else openSince = 0;
    }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
  return () => { stop = true; release(); on.status(""); };
}
