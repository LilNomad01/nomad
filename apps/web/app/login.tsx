"use client";
import { useEffect, useState } from "react";
import { FaceScan, preloadFace, type FaceResult } from "./face";
import { Core } from "./core";
import { lsDel } from "./store";
import { browserSupportsWebAuthn, startAuthentication } from "@simplewebauthn/browser";
export default function Login() {
  const [error, setError] = useState("");
  const [enrolled, setEnrolled] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [passkey, setPasskey] = useState(false);
  useEffect(() => { if (browserSupportsWebAuthn()) fetch("/api/passkey").then((r) => r.json()).then((r) => setPasskey(!!r.available)).catch(() => {}); }, []);
  // Touch ID / Face ID through the device: the strongest way in, the server verifies the signature before any session
  async function byPasskey() {
    setError("");
    try {
      const options = await (await fetch("/api/passkey", { method: "POST", body: JSON.stringify({ type: "login-options" }) })).json();
      const response = await startAuthentication({ optionsJSON: options });
      const res = await fetch("/api/passkey", { method: "POST", body: JSON.stringify({ type: "login", response }) });
      if (res.ok) enter(); else setError((await res.json()).error);
    } catch (e) { if ((e as Error).name !== "NotAllowedError") setError("A passkey não foi usada. Tente de novo ou entre com a senha."); }
  }
  useEffect(() => { fetch("/api/face").then((r) => r.json()).then((r) => { setEnrolled(!!r.enrolled); if (r.enrolled) preloadFace(); }).catch(() => {}); }, []);
  // a fresh login restarts the idle clock
  const enter = () => { try { lsDel("nomad-active"); } catch {} location.reload(); };
  // the ring says "Identidade confirmada" only after this answer; the session cookie exists only then
  async function byFace(descriptors: number[][]): Promise<FaceResult> {
    setError("");
    const res = await fetch("/api/face", { method: "POST", body: JSON.stringify({ type: "login", descriptors }) });
    const out = await res.json().catch(() => ({}));
    if (res.ok && out.verdict === "confirmed") { setTimeout(enter, 800); return { ok: true, verdict: "confirmed" }; }
    return { ok: false, verdict: out.verdict ?? "inconclusive", error: out.error };
  }
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const res = await fetch("/api/login", { method: "POST", body: JSON.stringify(Object.fromEntries(new FormData(e.currentTarget))) });
    if (res.ok) enter(); else setError((await res.json()).error);
  }
  return (
    <main className="boot">
      <form onSubmit={submit} className="w-full max-w-xs flex flex-col items-center gap-3">
        {!scanning && <Core state="idle" size={enrolled ? 200 : 240} />}
        <h1 className="brandmark">N.O.M.A.D.</h1>
        <p className="hint mb-2">Uma mente, vários agentes.</p>
        {passkey && !scanning && <button type="button" className="btn primary w-full" onClick={byPasskey}>Entrar com Touch ID / Face ID</button>}
        {scanning ? <FaceScan samples={2} onDone={byFace} onCancel={() => setScanning(false)} />
          : enrolled && <button type="button" className={passkey ? "btn w-full" : "btn primary w-full"} onClick={() => { setError(""); setScanning(true); }}>Entrar com o rosto</button>}
        <input className="field" name="email" type="email" placeholder="E-mail" aria-label="E-mail" autoComplete="username" required />
        <input className="field" name="password" type="password" placeholder="Senha" aria-label="Senha" autoComplete="current-password" required />
        <button className={enrolled ? "btn w-full" : "btn primary w-full"}>Entrar</button>
        {error && <p role="alert" className="text-red text-sm">{error}</p>}
      </form>
    </main>
  );
}
