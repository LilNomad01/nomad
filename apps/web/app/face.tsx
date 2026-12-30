"use client";
import { useEffect, useRef, useState } from "react";
import { useApp } from "./ui";

// Downloaded only when you open the camera (about 8 MB, then cached by the browser).
let loading: Promise<any> | null = null;
function faceapi() {
  loading ??= (async () => {
    const url = "/face/face-api.esm.js";
    const api: any = await import(/* webpackIgnore: true */ /* turbopackIgnore: true */ url);
    await Promise.all([api.nets.tinyFaceDetector.loadFromUri("/face"), api.nets.faceLandmark68TinyNet.loadFromUri("/face"), api.nets.faceRecognitionNet.loadFromUri("/face")]);
    return api;
  })().catch((e) => { loading = null; throw e; });
  return loading;
}

/** Warms the models while you look at the login screen, so the scan starts at once. */
export const preloadFace = () => { const go = () => void faceapi().catch(() => {}); "requestIdleCallback" in window ? (window as any).requestIdleCallback(go, { timeout: 3000 }) : setTimeout(go, 1500); };

/** Where the nose sits between the eyes: about 0.5 facing the camera, lower or higher with the head turned. */
const yaw = (points: { x: number }[]) => (points[30]!.x - points[36]!.x) / (points[45]!.x - points[36]!.x);
const front = (v: number) => v > 0.43 && v < 0.57;

/**
 * Opens the camera, reads the face while it looks ahead, asks for a head turn (a still photo cannot do it)
 * and returns the numbers that describe the face. No picture is stored or sent.
 */
export type FaceResult = { ok: boolean; verdict?: "confirmed" | "not_recognized" | "inconclusive" | "disabled"; error?: string };
/**
 * Detecting a face is not recognizing its owner. The scan only collects frames (and proves a live head turn);
 * the identity is decided by the server, and only its answer turns the ring into "Identidade confirmada".
 */
export function FaceScan({ samples, onDone, onCancel, mode = "login" }: { samples: number; onDone: (descriptors: number[][]) => Promise<FaceResult>; onCancel: () => void; mode?: "login" | "enroll" }) {
  const video = useRef<HTMLVideoElement>(null);
  const [message, setMessage] = useState("Abrindo a câmera");
  const [failed, setFailed] = useState(false);
  const [progress, setProgress] = useState(0);
  const [phase, setPhase] = useState<"open" | "scan" | "turn" | "verify" | "ok" | "fail">("open");
  const [side, setSide] = useState<"direita" | "esquerda">("direita");
  const done = useRef(onDone);
  done.current = onDone;
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { box.current?.scrollIntoView({ block: "center" }); }, []);

  useEffect(() => {
    let stream: MediaStream | null = null, alive = true, timer: ReturnType<typeof setTimeout>;
    const stop = () => { alive = false; clearTimeout(timer); stream?.getTracks().forEach((t) => t.stop()); };
    const fail = (text: string) => { stop(); setMessage(text); setFailed(true); setPhase("fail"); };
    void (async () => {
      // camera and models start together: the models are usually cached, the camera takes a moment to wake
      const models = faceapi().catch(() => null);
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: 480, height: 360 }, audio: false });
      } catch { return fail("Sem acesso à câmera. Autorize em Ajustes do sistema, Privacidade, Câmera."); }
      if (!alive) return stop();
      video.current!.srcObject = stream;
      await video.current!.play().catch(() => {});
      setMessage("Preparando o reconhecimento");
      const api: any = await models;
      if (!api) return fail("Não consegui carregar o reconhecimento. Confira a internet.");
      const detector = new api.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.6 });
      const read: number[][] = [];
      const side = Math.random() < 0.5 ? "direita" : "esquerda";
      setSide(side); setPhase("scan");
      let turned = false, ahead = 0; // how this face reads when looking straight, to measure the turn against
      const until = Date.now() + 40_000;
      const look = async () => {
        if (!alive) return;
        if (Date.now() > until) return fail("Não deu tempo. Tente com o rosto bem iluminado.");
        // most frames only need where the face is and where it points; the heavy description runs only when a sample is taken
        const faces = await api.detectAllFaces(video.current, detector).withFaceLandmarks(true);
        if (!alive) return;
        // same alignment the library uses for withFaceDescriptors(), but only on the frames that need it
        const describeAligned = async () => {
          const [aligned] = await api.extractFaces(video.current, [faces[0].alignedRect]);
          return (await api.computeFaceDescriptor(aligned)) as Float32Array;
        };
        if (faces.length !== 1) setMessage(faces.length ? "Só uma pessoa na frente da câmera" : "Procurando seu rosto");
        else {
          const v = yaw(faces[0].landmarks.positions);
          if (read.length < samples) {
            // readings must agree with each other, so a half-turned frame does not move the reference
            if (front(v) && (!read.length || Math.abs(v - ahead) < 0.04)) { ahead += (v - ahead) / (read.length + 1); read.push(Array.from(await describeAligned())); }
            setMessage("Rosto detectado. Olhe para a câmera"); setProgress((read.length / samples) * .55);
          } else if (!turned) {
            // the preview is mirrored, so "your right" is also the right of the screen
            turned = side === "direita" ? v < ahead - 0.08 : v > ahead + 0.08;
            setPhase("turn"); setMessage(`Vire o rosto para a sua ${side}`);
            setProgress(.55 + .35 * Math.min(1, Math.abs(v - ahead) / .08));
          } else if (Math.abs(v - ahead) < 0.05) {
            // the face that comes back must be the one that was read before the turn
            const back = Array.from(await describeAligned()) as number[];
            if (api.euclideanDistance(read[0], back) < 0.55) {
              // live and consistent, but still unknown: only the server can say whose face this is
              stop(); setProgress(.95); setPhase("verify"); setMessage(mode === "login" ? "Verificando identidade" : "Salvando o cadastro");
              const r = await done.current(mode === "login" ? [...read, back] : read).catch((): FaceResult => ({ ok: false, verdict: "inconclusive", error: "Sem resposta do servidor. Tente de novo ou entre com a senha." }));
              if (r.ok) { setProgress(1); setPhase("ok"); setMessage(mode === "login" ? "Identidade confirmada" : "Rosto cadastrado"); return; }
              setFailed(true); setPhase("fail");
              return void setMessage(r.verdict === "not_recognized" ? "Identidade não reconhecida" : r.verdict === "inconclusive" ? `Verificação inconclusiva. ${r.error ?? ""}` : r.error ?? "Não foi possível verificar.");
            }
            return fail("O rosto mudou no meio da leitura. Tente de novo.");
          } else setMessage("Agora olhe para a frente");
        }
        timer = setTimeout(look, 90);
      };
      look().catch(() => fail("O reconhecimento falhou neste aparelho. Use a senha."));
    })();
    return stop;
  }, [samples]);

  return (
    <div className="scan" ref={box}>
      <div className="scan-view" data-phase={phase} data-side={side}>
        <video ref={video} muted playsInline aria-label="Imagem da câmera" />
        <FaceRing progress={progress} phase={phase} side={side} />
      </div>
      <p role="status">{!failed && <span className="rec">Câmera ligada</span>} {message}</p>
      <button type="button" className="btn" onClick={onCancel}>{failed ? "Fechar" : "Cancelar"}</button>
    </div>
  );
}

/**
 * The NOMAD's own unlock motion: a ring of light segments that fills as the face is read, sweeps toward
 * the side you turn to, then folds into the orb with a check (or shakes when it fails).
 */
function FaceRing({ progress, phase, side }: { progress: number; phase: string; side: string }) {
  const N = 64, lit = Math.round(progress * N);
  return (
    <svg className="face-ring" viewBox="0 0 240 240" aria-hidden="true">
      {Array.from({ length: N }, (_, i) => {
        const a = (i / N) * Math.PI * 2 - Math.PI / 2;
        // during the turn the segments on that side light first
        const order = phase === "turn" ? ((side === "direita" ? i : N - i) + N / 4) % N : i;
        const on = order < lit;
        const r0 = 104, r1 = on ? 116 : 111;
        return <line key={i} x1={120 + Math.cos(a) * r0} y1={120 + Math.sin(a) * r0} x2={120 + Math.cos(a) * r1} y2={120 + Math.sin(a) * r1}
          className={on ? "on" : ""} style={{ transitionDelay: `${(i % 8) * 12}ms` }} />;
      })}
      <circle className="orb" cx="120" cy="120" r="34" />
      <path className="check" d="M104 121l11 11 22-24" />
    </svg>
  );
}

export function FaceSettings() {
  const { fail, faceChanged } = useApp();
  const [enrolled, setEnrolled] = useState(false);
  const [password, setPassword] = useState("");
  const [scanning, setScanning] = useState(false);
  useEffect(() => { fetch("/api/face").then((r) => r.json()).then((r) => setEnrolled(!!r.enrolled)).catch(() => {}); }, []);
  const update = (value: boolean) => { setEnrolled(value); faceChanged(value); };

  async function save(descriptors: number[][]): Promise<FaceResult> {
    const res = await fetch("/api/face", { method: "POST", body: JSON.stringify({ type: "enroll", password, descriptors }) });
    setPassword("");
    if (res.ok) { setTimeout(() => { setScanning(false); update(true); }, 900); return { ok: true }; }
    const error = (await res.json()).error;
    setScanning(false); fail(error);
    return { ok: false, error };
  }
  async function remove() {
    const res = await fetch("/api/face", { method: "DELETE" });
    if (res.ok) update(false); else fail("Não consegui apagar.");
  }
  return (
    <section>
      <h2>Reconhecimento facial</h2>
      <p className="hint">{enrolled ? "Ligado neste aparelho. Com 15 minutos parado o NOMAD trava, e o cadeado no topo trava na hora." : "Entre olhando para a câmera, neste aparelho. Cadastre uma vez em cada aparelho."}</p>
      <p className="hint">É comodidade, não cofre: um vídeo seu pode enganar a câmera. Por isso só funciona em aparelho em que você já entrou com a senha. Guardamos números que descrevem o rosto no seu banco, nunca fotos.</p>
      {scanning ? <FaceScan samples={5} mode="enroll" onDone={save} onCancel={() => setScanning(false)} /> : (
        <form className="inline" onSubmit={(e) => { e.preventDefault(); setScanning(true); }}>
          <input className="field" type="password" required autoComplete="current-password" placeholder="Sua senha do NOMAD" aria-label="Sua senha do NOMAD" value={password} onChange={(e) => setPassword(e.target.value)} />
          <button className="btn primary">{enrolled ? "Cadastrar de novo" : "Cadastrar meu rosto"}</button>
          {enrolled && <button type="button" className="btn" onClick={remove}>Apagar meu rosto</button>}
        </form>
      )}
    </section>
  );
}
