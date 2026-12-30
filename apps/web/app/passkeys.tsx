"use client";
import { useEffect, useState } from "react";
import { browserSupportsWebAuthn, startRegistration } from "@simplewebauthn/browser";
import { useApp, when } from "./ui";

/** Passkeys in Settings: add this device (Touch ID / Face ID), see and remove the ones registered. */
export function PasskeySettings() {
  const { fail } = useApp();
  const [mine, setMine] = useState<{ id: string; name: string; createdAt: string; lastUsedAt: string | null }[]>([]);
  const [password, setPassword] = useState("");
  const [adding, setAdding] = useState(false);
  const supported = typeof window !== "undefined" && browserSupportsWebAuthn();
  const load = () => fetch("/api/passkey").then((r) => r.json()).then((r) => setMine(r.mine ?? [])).catch(() => {});
  useEffect(() => { void load(); }, []);
  async function add() {
    try {
      const res = await fetch("/api/passkey", { method: "POST", body: JSON.stringify({ type: "register-options", password }) });
      const options = await res.json();
      if (!res.ok) return fail(options.error);
      const response = await startRegistration({ optionsJSON: options });
      const name = /iPhone|iPad/.test(navigator.userAgent) ? "iPhone" : /Mac/.test(navigator.userAgent) ? "Mac" : "Este aparelho";
      const out = await fetch("/api/passkey", { method: "POST", body: JSON.stringify({ type: "register", response, name }) });
      if (!out.ok) return fail((await out.json()).error);
      setAdding(false); void load();
    } catch (e) { if ((e as Error).name !== "NotAllowedError") fail("O aparelho não criou a passkey."); }
    finally { setPassword(""); }
  }
  return (
    <section>
      <h2>Passkeys (Touch ID / Face ID)</h2>
      <p className="hint">A forma mais segura de entrar: a biometria fica no aparelho e o NOMAD guarda só uma chave pública. Não funciona dentro do app nativo do Mac (o macOS exige um vínculo de domínio que o app não tem); use no Safari, Chrome ou no iPhone.</p>
      {mine.length > 0 && <ul className="rows">{mine.map((p) => (
        <li key={p.id} className="row !grid-cols-[1fr_auto]"><span>{p.name}<small className="block hint">criada {when(p.createdAt)}{p.lastUsedAt ? `, usada ${when(p.lastUsedAt)}` : ", nunca usada"}</small></span>
          <button className="btn" onClick={async () => { await fetch("/api/passkey", { method: "POST", body: JSON.stringify({ type: "remove", id: p.id }) }); void load(); }}>Remover</button></li>
      ))}</ul>}
      {!supported ? <p className="hint">Este navegador não oferece passkeys.</p> : adding ? (
        <p className="inline"><input className="field" type="password" placeholder="Sua senha do NOMAD" value={password} onChange={(e) => setPassword(e.target.value)} aria-label="Senha" />
          <button className="btn primary" disabled={!password} onClick={add}>Criar passkey</button><button className="btn" onClick={() => setAdding(false)}>Cancelar</button></p>
      ) : <p className="inline"><button className="btn" onClick={() => setAdding(true)}>Adicionar este aparelho</button></p>}
    </section>
  );
}
