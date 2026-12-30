"use client";
import { PLAY_EVENT, videoOf } from "./computer-panel";
import { Fragment, useEffect, useState } from "react";
import { TaskRow } from "./tasks";
import { copyImage } from "./attach";
import { Elapsed, REQUEST, State, TASK, ago, span, useApp, when } from "./ui";

/** Small, safe markdown: paragraphs, lists, code blocks, inline code, bold, the italic notes, links. No HTML injection. */
function inline(text: string, key: string) {
  const out: React.ReactNode[] = [];
  const re = /(`[^`]+`|\*\*[^*]+\*\*|_[^_\n]+_|https?:\/\/[^\s)]+)/g;
  let last = 0, m: RegExpExecArray | null, i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const t = m[0];
    const k = `${key}-${i++}`;
    if (t.startsWith("`")) out.push(<code key={k}>{t.slice(1, -1)}</code>);
    else if (t.startsWith("**")) out.push(<strong key={k}>{t.slice(2, -2)}</strong>);
    else if (t.startsWith("_")) out.push(<em key={k}>{t.slice(1, -1)}</em>);
    else out.push(<a key={k} href={t} target="_blank" rel="noreferrer noopener">{t}</a>);
    last = m.index + t.length;
  }
  out.push(text.slice(last));
  return out;
}
export function Markdown({ text }: { text: string }) {
  const blocks: React.ReactNode[] = [];
  const parts = text.split(/```[\w-]*\n?/);
  parts.forEach((part, n) => {
    if (n % 2 === 1) { blocks.push(<pre key={`c${n}`}><code>{part.replace(/\n$/, "")}</code></pre>); return; }
    part.split(/\n{2,}/).filter((p) => p.trim()).forEach((para, j) => {
      const lines = para.split("\n");
      const key = `${n}-${j}`;
      if (lines.every((l) => /^\s*[-*•]\s+/.test(l))) blocks.push(<ul key={key}>{lines.map((l, k) => <li key={k}>{inline(l.replace(/^\s*[-*•]\s+/, ""), `${key}-${k}`)}</li>)}</ul>);
      else if (lines.every((l) => /^\s*\d+[.)]\s+/.test(l))) blocks.push(<ol key={key}>{lines.map((l, k) => <li key={k}>{inline(l.replace(/^\s*\d+[.)]\s+/, ""), `${key}-${k}`)}</li>)}</ol>);
      else blocks.push(<p key={key}>{lines.map((l, k) => <Fragment key={k}>{k > 0 && <br />}{inline(l.replace(/^#+\s*/, ""), `${key}-${k}`)}</Fragment>)}</p>);
    });
  });
  return <div className="md">{blocks}</div>;
}

/** The work an answer started, inside the conversation: who does what, how long, and the result. */
export function OperationPanel({ correlationId, open: initial = false }: { correlationId: string; open?: boolean }) {
  const { data } = useApp();
  const [open, setOpen] = useState(initial);
  const tasks = data.tasks.filter((t: any) => t.correlationId === correlationId).reverse();
  if (!tasks.length) return null;
  const running = tasks.filter((t: any) => t.status === "running").length;
  const done = tasks.filter((t: any) => t.status === "completed").length;
  const failed = tasks.filter((t: any) => t.status === "failed").length;
  const waiting = tasks.filter((t: any) => t.status === "waiting_approval").length;
  const agents = [...new Set(tasks.map((t: any) => t.assignedAgent ?? "sem agente"))].join(", ");
  const label = running ? "Executando" : waiting ? "Aguardando aprovação" : failed && done + failed === tasks.length ? "Falhou" : done === tasks.length ? "Concluída" : "Na fila";
  return (
    <div className="op">
      <button aria-expanded={open} onClick={() => setOpen(!open)}>
        <State>{label}</State>
        <span className="min-w-0 flex-1 truncate">{tasks.length} {tasks.length === 1 ? "tarefa" : "tarefas"} para {agents}</span>
        <span className="hint">{done}/{tasks.length}</span>
      </button>
      {open && <ul className="expand">{tasks.map((t: any) => <TaskRow key={t.id} task={t} />)}</ul>}
    </div>
  );
}

const opened = typeof performance !== "undefined" ? Date.now() : 0;
/** Replies that arrive while you watch are written out word by word; history appears at once. */
function useReveal(text: string, live: boolean) {
  const [n, setN] = useState(live ? 0 : text.length);
  useEffect(() => {
    if (!live || matchMedia("(prefers-reduced-motion: reduce)").matches) { setN(text.length); return; }
    let raf = 0; const start = performance.now(), total = Math.min(2200, 300 + text.length * 9);
    const step = (now: number) => { const f = Math.min(1, (now - start) / total); setN(Math.round(text.length * (1 - Math.pow(1 - f, 2)))); if (f < 1) raf = requestAnimationFrame(step); };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [text, live]);
  return n >= text.length ? text : text.slice(0, text.lastIndexOf(" ", n) + 1 || n);
}

const CHANNEL_LABEL: Record<string, string> = { whatsapp: "WhatsApp", instagram: "Instagram", messenger: "Messenger", facebook: "Facebook" };
export function Message({ m, say }: { m: any; say?: (t: string) => void }) {
  const { data } = useApp();
  const via = m.channel && m.channel !== "app" && m.channel !== "voice" ? CHANNEL_LABEL[m.channel] ?? m.channel : null;
  if (m.role === "user") return (
    <li className="mine" id={`m-${m.id}`}>{via && <small className="via">pelo {via}</small>}<Markdown text={m.attachments?.length ? m.content.replace(/\n\nAnexos: .*$/s, "") : m.content} />
      {m.attachments?.length > 0 && <Attachments ids={m.attachments} />}</li>
  );
  const video = videoOf(m.content);
  const first = m.correlationId && data.chat.find((x: any) => x.correlationId === m.correlationId)?.id === m.id;
  const shown = useReveal(m.content, new Date(m.createdAt).getTime() > opened);
  return (
    <li className="theirs" id={`m-${m.id}`}>
      <i aria-hidden="true" />
      <div className="min-w-0">
        <Markdown text={shown} />
        {first && <OperationPanel correlationId={m.correlationId} open={data.tasks.some((t: any) => t.correlationId === m.correlationId && ["running", "waiting_approval"].includes(t.status))} />}
        <div className="msg-meta"><time>{when(m.createdAt)}</time>{via && <span>respondido no {via}</span>}{say && <button onClick={() => say(m.content)}>Ouvir</button>}
          {video && <button onClick={() => dispatchEvent(new CustomEvent(PLAY_EVENT, { detail: video }))}>Ver o vídeo</button>}
          <button onClick={() => navigator.clipboard.writeText(m.content)}>Copiar</button></div>
      </div>
    </li>
  );
}

/** Keeps a conversation at its end: on every new message or state, and while its last items are still growing. */
export function useFollow(ref: React.RefObject<HTMLElement | null>, key: string, on = true) {
  useEffect(() => {
    const l = ref.current; if (!l || !on) return;
    const down = () => { l.scrollTop = l.scrollHeight; }; down();
    const o = new ResizeObserver(() => { if (l.scrollHeight - l.scrollTop - l.clientHeight < 400) down(); });
    for (const c of l.children) o.observe(c);
    const t = setTimeout(down, 400);
    return () => { o.disconnect(); clearTimeout(t); };
  }, [key, on]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** Requests still open: who has it and since when. No invented progress. */
export function OpenRequests() {
  const { data, act } = useApp();
  const open = data.requests.filter((r: any) => r.status !== "answered" && r.status !== "cancelled").slice(0, 3).reverse();
  return open.map((r: any) => r.status === "thinking" ? (
    <li key={r.id} className="pending working"><i aria-hidden="true" /><span>{r.claimedBy === "nomad-core" ? "O NOMAD" : r.claimedBy} está {(data.computers ?? []).some((c: any) => c.request_id === r.id) ? "trabalhando no computador na nuvem" : "interpretando"}, há <Elapsed since={r.claimedAt} /></span><button className="btn" onClick={() => act({ type: "request.cancel", id: r.id })}>Parar</button></li>
  ) : (
    <li key={r.id} className="pending">
      <State>{REQUEST[r.status]!}</State>
      <span className="hint min-w-0 flex-1">{r.status === "failed" ? r.error : data.engine.cloudBrain ? `Enviado ${ago(r.createdAt)}; aguardando resposta` : data.engine.localBrain && data.engine.online ? `Guardado ${ago(r.createdAt)}; o Mac (cérebro reserva) vai pegar` : `Guardado ${ago(r.createdAt)}. Nenhum GPT na nuvem está inscrito, então ninguém assume ainda: conclua a ligação em Ajustes → Cérebro na nuvem`}</span>
      {r.status === "pending" && <button className="btn" onClick={() => act({ type: "request.cancel", id: r.id })}>Cancelar</button>}
      {r.status === "failed" && <button className="btn" onClick={() => act({ type: "request.retry", id: r.id })}>Tentar de novo</button>}
    </li>
  ));
}

export { TASK };

/** What you sent with a message: images show (click opens, "Copiar" puts it on the clipboard), other files as links. */
function Attachments({ ids }: { ids: string[] }) {
  const { data } = useApp();
  const [msg, setMsg] = useState("");
  return (
    <div className="msg-files">
      {ids.map((id) => {
        const f = data.files?.find((x: any) => x.id === id);
        const url = `/api/files/${id}`;
        if (f && !f.mime?.startsWith("image/")) return <a key={id} className="chip" href={url} target="_blank" rel="noreferrer">{f.name}</a>;
        return (
          <figure key={id}>
            <a href={url} target="_blank" rel="noreferrer"><img src={url} alt={f?.name ?? "imagem enviada"} loading="lazy" /></a>
            <button type="button" onClick={async () => { try { await copyImage(url); setMsg("Imagem copiada."); } catch { setMsg("O navegador não deixou copiar; abra a imagem e copie de lá."); } setTimeout(() => setMsg(""), 2500); }}>Copiar</button>
          </figure>
        );
      })}
      {msg && <small className="hint" role="status">{msg}</small>}
    </div>
  );
}
