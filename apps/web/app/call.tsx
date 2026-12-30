"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { CORE_LABEL, Core } from "./core";
import type { CoreState } from "../lib/agent-state";
import { Icon } from "./icons";
import { useApp } from "./ui";
import { acquireCamera } from "./camera";

/** Frame grabber shared with the console: when the camera is on in a call, each spoken message carries a snapshot. */
export const callCamera: { grab: () => Promise<Blob | null> } = { grab: async () => null };

/**
 * A call with the NOMAD: hands-free voice (it listens, answers out loud, listens again) and, if you turn it on,
 * the camera, so it can see what you show. Each turn is a normal message, so it is not a live stream:
 * the NOMAD sees one photo per sentence. Everything stops when you hang up.
 */
export function Call({ state, onEnd, stage }: { state: CoreState; onEnd: () => void; stage?: ReactNode }) {
  const { voice, data } = useApp();
  const video = useRef<HTMLVideoElement>(null);
  const [camera, setCamera] = useState(false);
  const [facing, setFacing] = useState<"user" | "environment">("user");
  const [mirror, setMirror] = useState(true);
  const [cams, setCams] = useState(0);
  const [error, setError] = useState("");
  const started = useRef(Date.now());
  const [, tick] = useState(0);

  useEffect(() => { voice.setTalk(true); const t = setInterval(() => tick((n) => n + 1), 1000); return () => { clearInterval(t); voice.setTalk(false); }; }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!camera) { callCamera.grab = async () => null; return; }
    let cam: { stream: MediaStream; release: () => void } | null = null, alive = true;
    // the same capture the lab's hand gestures use, when they are on (one camera for the whole app)
    acquireCamera({ facingMode: facing, width: 1280, height: 720 }).then((c) => {
      if (!alive) { c.release(); return; }
      cam = c; const s = c.stream; video.current!.srcObject = s; void video.current!.play();
      // a front camera (and a Mac's camera, which reports no side) shows you as in a mirror; the back camera does not
      const side = s.getVideoTracks()[0]?.getSettings().facingMode;
      setMirror(side ? side === "user" : facing === "user");
      void navigator.mediaDevices.enumerateDevices().then((d) => setCams(d.filter((x) => x.kind === "videoinput").length)).catch(() => {});
      callCamera.grab = async () => {
        const v = video.current; if (!v || !v.videoWidth) return null;
        const c = document.createElement("canvas"); const scale = Math.min(1, 1024 / v.videoWidth);
        c.width = v.videoWidth * scale; c.height = v.videoHeight * scale;
        c.getContext("2d")!.drawImage(v, 0, 0, c.width, c.height);
        return new Promise((r) => c.toBlob((b) => r(b), "image/jpeg", .82));
      };
    }).catch(() => { setError("Sem acesso à câmera."); setCamera(false); });
    return () => { alive = false; callCamera.grab = async () => null; cam?.release(); };
  }, [camera, facing]);

  const secs = Math.floor((Date.now() - started.current) / 1000);
  const last = data.chat.at(-1);
  return (
    <div className="call" role="dialog" aria-label="Ligação com o NOMAD" data-stage={!!stage}>
      {/* a 3D presentation fills the call screen; the call goes on (voice, camera, controls) */}
      {stage}
      {/* tapping the orb while it talks cuts it off and listens, like interrupting someone on the phone */}
      <button className="call-core" onClick={() => { if (voice.speaking) { voice.stop(); voice.setMuted(false); } }} aria-label={voice.speaking ? "Interromper e falar" : "Núcleo do NOMAD"}><Core state={state} /></button>
      <header className="call-top">
        <span className="pill"><span className="dot" data-tone={voice.listening ? "cyan" : "green"} /><strong>NOMAD</strong></span>
        <span className="hint">{String(Math.floor(secs / 60)).padStart(2, "0")}:{String(secs % 60).padStart(2, "0")}</span>
      </header>
      <div className="call-status">
        {/* only natural states here; technical detail (which voice, which brain) lives in Settings → Diagnóstico */}
        <strong>{voice.muted ? "Microfone silenciado" : voice.speaking ? "Falando" : voice.turnStatus === "Pensando" || voice.turnStatus === "Aguardando" ? voice.turnStatus
          : voice.turnStatus ? voice.turnStatus : state === "executing" && !voice.listening ? "Executando" : voice.listening ? (voice.phase === "opening" ? "Abrindo o microfone" : "Ouvindo") : CORE_LABEL[state]}</strong>
        {voice.listening && voice.heard && <p className="call-heard">“{voice.heard}”</p>}
        {last && last.role !== "user" && <p className="clamp">{last.content.replace(/[#*_`>]/g, "")}</p>}
        {error && <p className="text-[var(--color-red)]">{error}</p>}
        {voice.info.provider === "none" && <p className="call-warn">Sem voz agora: a resposta está escrita acima.</p>}
        {voice.speaking && !voice.muted && <p className="hint">Fale ou toque no núcleo para interromper.</p>}
        {voice.muted && <p className="hint">Ele não ouve nada até você tocar no microfone de novo.</p>}
      </div>
      {camera && (
        <div className="call-cam" data-mirror={mirror}>
          <video ref={video} muted playsInline /><span className="rec">Câmera ligada</span>
          {cams > 1 && <button className="cam-flip" onClick={() => setFacing(facing === "user" ? "environment" : "user")} aria-label="Trocar de câmera">↺</button>}
        </div>
      )}
      <div className="call-bar">
        <button className="call-btn" aria-pressed={camera} onClick={() => setCamera(!camera)} aria-label={camera ? "Desligar câmera" : "Ligar câmera"}><Icon name="Camera" size={22} /></button>
        {/* the line is open by itself; this button only mutes and unmutes you */}
        <button className="call-btn" data-muted={voice.muted} aria-pressed={voice.muted} onClick={() => voice.setMuted(!voice.muted)} aria-label={voice.muted ? "Ativar microfone" : "Silenciar microfone"}><Icon name="Microfone" size={22} /></button>
        <button className="call-btn end" onClick={onEnd} aria-label="Desligar"><Icon name="Telefone" size={24} /></button>
      </div>
    </div>
  );
}
