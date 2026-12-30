"use client";
import { useEffect, useRef, useState } from "react";
import { useApp } from "./ui";

/**
 * NOMAD Cloud Computer beside the conversation: the whole screen (never cropped), what is being done now, and the
 * owner's controls. It opens by itself when a computer works and stays closed once he closes it, until he opens it
 * again. Frames go from the computer straight to this browser; with the tab hidden there is no video, the work goes on.
 */
export const OPEN = "nomad-computer-open";
export const openComputer = (id: string) => dispatchEvent(new CustomEvent(OPEN, { detail: id }));
const PROVIDER: Record<string, string> = { vercel: "Vercel", oracle: "Oracle", e2b: "E2B" };

export async function computerOp(id: string, op: string) {
  const r = await fetch("/api/computer", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id, op }) });
  const out = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(out.error ?? "Não consegui falar com o computador.");
  return out;
}
const stored = (k: string, d: number) => { try { return Number(localStorage.getItem(k)) || d; } catch { return d; } };

/** The answer that opens the player: a video found for him, played by YouTube's own player on this device. */
const PLAY = /^Abri “(.+?)” no painel: https:\/\/www\.youtube\.com\/watch\?v=([\w-]{11})/;
export const videoOf = (text: string) => { const m = text.match(PLAY); return m ? { id: m[2]!, title: m[1]! } : null; };
export const PLAY_EVENT = "nomad-play-video";

/** YouTube's official embedded player. It says what really happens: loading, playing, or why it does not play. */
function Player({ v, onClose }: { v: { id: string; title: string }; onClose: () => void }) {
  const ref = useRef<HTMLIFrameElement>(null);
  const [state, setState] = useState("Carregando…");
  const url = `https://www.youtube.com/watch?v=${v.id}`;
  useEffect(() => {
    setState("Carregando…");
    const on = (e: MessageEvent) => {
      if (e.source !== ref.current?.contentWindow || !/^https:\/\/www\.youtube(-nocookie)?\.com$/.test(e.origin)) return;
      let d: any; try { d = typeof e.data === "string" ? JSON.parse(e.data) : e.data; } catch { return; }
      const st = d?.event === "onStateChange" ? d.info : d?.info?.playerState;
      if (d?.event === "onError") setState([101, 150, 153].includes(d.info) ? "O dono deste vídeo só deixa tocar no site do YouTube." : "O YouTube não conseguiu tocar este vídeo.");
      else if (st === 1) setState("Tocando"); else if (st === 2) setState("Pausado"); else if (st === 0) setState("Terminou");
      else if (st === -1 || st === 5) setState((s) => (s === "Carregando…" ? "Toque no vídeo para começar" : s));
    };
    addEventListener("message", on); return () => removeEventListener("message", on);
  }, [v.id]);
  const hello = () => { const w = ref.current?.contentWindow; w?.postMessage(JSON.stringify({ event: "listening", id: "nomad", channel: "widget" }), "*"); for (const f of ["onStateChange", "onError"]) w?.postMessage(JSON.stringify({ event: "command", func: "addEventListener", args: [f], id: "nomad", channel: "widget" }), "*"); };
  return (<>
    <div className="pc-head"><b className="truncate" title={v.title}>{v.title}</b>
      <button className="icon-btn" onClick={onClose} aria-label="Fechar o vídeo" title="Fechar o vídeo"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M6 6l12 12M18 6L6 18" /></svg></button></div>
    <div className="computer-live pc-video"><iframe ref={ref} key={v.id} onLoad={hello} title={v.title} src={`https://www.youtube-nocookie.com/embed/${v.id}?autoplay=1&playsinline=1&rel=0&enablejsapi=1&origin=${encodeURIComponent(location.origin)}`} allow="autoplay; encrypted-media; fullscreen; picture-in-picture" allowFullScreen referrerPolicy="strict-origin-when-cross-origin" /></div>
    <div className="pc-now" role="status"><span className="dot" data-tone={state === "Tocando" ? "green" : "gray"} /><span className="min-w-0 truncate">{state}</span></div>
    <div className="pc-bar"><a className="btn" href={url} target="_blank" rel="noreferrer">Abrir no YouTube</a></div>
  </>);
}

export default function ComputerPanel() {
  const { data, act, reload } = useApp();
  const list = (data.computers ?? []) as any[];
  const [video, setVideo] = useState<{ id: string; title: string } | null>(null);
  const seen = useRef<string | null>(null);
  // a video that was just found opens by itself on the screen he is looking at; older ones open from the conversation
  const newest = data.chat.at(-1);
  useEffect(() => {
    if (!newest || newest.role === "user" || seen.current === newest.id) return;
    seen.current = newest.id; const v = videoOf(newest.content);
    if (v && document.visibilityState === "visible" && Date.now() - Date.parse(newest.createdAt) < 45_000) setVideo(v);
  }, [newest?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const f = (e: Event) => setVideo((e as CustomEvent).detail); addEventListener(PLAY_EVENT, f); return () => removeEventListener(PLAY_EVENT, f); }, []);
  const [closed, setClosed] = useState<string[]>([]);
  const [chosen, setChosen] = useState<string | null>(null);
  const c = list.find((x) => x.session_id === chosen) ?? list.find((x) => !closed.includes(x.session_id)) ?? null;
  const show = !!c && !video && !closed.includes(c.session_id);
  const id: string | null = show ? c.session_id : null, ready = show && c.status !== "starting", mine = show && c.status === "owner";

  const [view, setView] = useState<{ id: string; url: string; interactive: boolean } | null>(null);
  const [busy, setBusy] = useState(false), [msg, setMsg] = useState(""), [hidden, setHidden] = useState(false), [drag, setDrag] = useState(false);
  const [width, setWidth] = useState(() => stored("nomad-pc-w", 0)); // 0: half of the window
  const screen = useRef<HTMLDivElement>(null);
  const [steps, setSteps] = useState<{ id: string; text: string }[]>([]);

  useEffect(() => { const f = (e: Event) => { const i = (e as CustomEvent).detail as string; setVideo(null); setClosed((l) => l.filter((x) => x !== i)); setChosen(i); }; addEventListener(OPEN, f); return () => removeEventListener(OPEN, f); }, []);
  useEffect(() => { const f = () => setHidden(document.visibilityState !== "visible"); f(); document.addEventListener("visibilitychange", f); return () => document.removeEventListener("visibilitychange", f); }, []);
  // what it did, as it happens
  useEffect(() => { if (!id || !c?.activity) return; setSteps((l) => (l.at(-1)?.text === c.activity && l.at(-1)?.id === id ? l : [...l.filter((x) => x.id === id), { id, text: c.activity }].slice(-30))); }, [id, c?.activity]);
  // the address changes with who controls: watching or controlling
  useEffect(() => {
    if (!id || !ready || hidden) return;
    if (view?.id === id && view.interactive === mine) return;
    let alive = true; setMsg("");
    (mine ? computerOp(id, "takeover") : computerOp(id, "watch")).then((v) => { if (alive) setView({ id, url: v.url, interactive: v.interactive }); }, (e) => { if (alive) setMsg(e.message); });
    return () => { alive = false; };
  }, [id, ready, mine, hidden]); // eslint-disable-line react-hooks/exhaustive-deps
  // the server stops the frames 90 s after the last sign that someone is watching
  useEffect(() => { if (!id || hidden) return; const t = setInterval(() => void computerOp(id, "still").catch(() => {}), 30_000); return () => clearInterval(t); }, [id, hidden]);

  const resize = (e: React.PointerEvent) => {
    const start = e.clientX, from = (e.currentTarget.parentElement as HTMLElement).offsetWidth; let w = from;
    setDrag(true);
    const move = (ev: PointerEvent) => { w = Math.min(innerWidth * 0.72, Math.max(360, from - (ev.clientX - start))); setWidth(w); };
    const up = () => { setDrag(false); try { localStorage.setItem("nomad-pc-w", String(Math.round(w))); } catch {} removeEventListener("pointermove", move); removeEventListener("pointerup", up); };
    addEventListener("pointermove", move); addEventListener("pointerup", up);
  };
  const style = width ? { ["--pc" as string]: `${width}px` } : undefined;
  if (video) return (
    <aside className="pc-panel" aria-label="Vídeo" style={style}>
      <div className="pc-grip" onPointerDown={resize} role="separator" aria-orientation="vertical" aria-label="Redimensionar o vídeo" />
      <Player v={video} onClose={() => setVideo(null)} />
      {drag && <div className="pc-shield" />}
    </aside>
  );
  if (!show || !id) return null;
  const run = async (f: () => Promise<unknown>) => { setBusy(true); setMsg(""); try { await f(); await reload(); } catch (e) { setMsg((e as Error).message); } setBusy(false); };
  const close = () => { setClosed((l) => [...l, id]); setChosen(null); setView(null); void computerOp(id, "unwatch").catch(() => {}); };
  const working = data.requests.find((r: any) => r.status === "thinking" && r.id === c.request_id) ?? null;
  const past = steps.filter((s) => s.id === id).slice(0, -1).reverse();
  return (
    <aside className="pc-panel" aria-label="Computador na nuvem" style={style}>
      <div className="pc-grip" onPointerDown={resize} role="separator" aria-orientation="vertical" aria-label="Redimensionar o computador" />
      <div className="pc-head">
        <b className="truncate" title={c.goal}>{c.goal}</b>
        <button className="icon-btn" onClick={() => void screen.current?.requestFullscreen?.().catch(() => {})} aria-label="Tela cheia" title="Tela cheia"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></svg></button>
        <button className="icon-btn" onClick={close} aria-label="Fechar a visualização" title="Fechar (o trabalho continua)"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M6 6l12 12M18 6L6 18" /></svg></button>
      </div>
      <div className={`pc-screen computer-live${mine ? " interactive" : ""}`} ref={screen}>
        {view?.id === id && !hidden ? <iframe key={view.url} src={view.url} title="Computador na nuvem ao vivo" allow="clipboard-read; clipboard-write; fullscreen" allowFullScreen referrerPolicy="no-referrer" style={drag ? { pointerEvents: "none" } : undefined} />
          : <span className="hint">{c.status === "starting" ? "Ligando o computador…" : "Conectando à tela…"}</span>}
      </div>
      <div className="pc-now" role="status"><span className="dot" data-tone={mine ? "amber" : working ? "cyan" : "green"} /><span className="min-w-0 truncate">{mine ? "Você está no controle" : c.activity || "Pronto"}</span></div>
      <div className="pc-bar">
        {mine ? <button className="btn primary" disabled={busy} onClick={() => run(() => computerOp(id, "giveback"))}>Devolver ao NOMAD</button>
          : <button className="btn" disabled={busy || !ready} onClick={() => run(() => computerOp(id, "takeover"))}>Assumir o controle</button>}
        {working && !mine && <button className="btn" disabled={busy} onClick={() => run(() => act({ type: "request.cancel", id: working.id }))}>Parar</button>}
        <button className="btn" disabled={busy} onClick={() => run(async () => { await computerOp(id, "stop"); setView(null); })}>Desligar</button>
        <span className="hint ml-auto">{PROVIDER[c.provider] ?? c.provider}</span>
      </div>
      {msg && <p className="hint" role="alert">{msg}</p>}
      {past.length > 0 && <ol className="pc-steps" aria-label="O que já foi feito">{past.map((s, i) => <li key={past.length - i}>{s.text}</li>)}</ol>}
    </aside>
  );
}
