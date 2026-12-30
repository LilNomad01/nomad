"use client";
import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
// the cloud computer card loads only when a computer is on
const ComputerCards = dynamic(() => import("../computer-card"), { ssr: false });
import { useProactiveNews } from "./proactive";
import { Composer, EngineNotice } from "../composer";
import { Message, OpenRequests, useFollow } from "../thread";
import { Empty, when } from "../ui";
import { useApp } from "../ui";
import { lsGet, lsSet } from "../store";

// narrow screens: the history is a drawer over the conversation, so it starts closed there
const NARROW = () => typeof window !== "undefined" && window.matchMedia("(max-width: 1100px)").matches;

export default function Chat({ speak, setSpeak, speaking, say, stop }: { speak: boolean; setSpeak: (v: boolean) => void; speaking: boolean; say: (t: string) => void; stop: () => void }) {
  const { data, go } = useApp();
  const news = useProactiveNews(data);
  const box = useRef<HTMLDivElement>(null);
  const [filter, setFilter] = useState("");
  const [history, setHistory] = useState(() => { try { return !NARROW() && lsGet("nomad-history") !== "closed"; } catch { return true; } });
  useEffect(() => { try { if (!NARROW()) lsSet("nomad-history", history ? "open" : "closed"); } catch {} }, [history]);
  const shown = filter ? data.chat.filter((m: any) => m.content.toLowerCase().includes(filter.toLowerCase())) : data.chat;
  useFollow(box, `${data.chat.at(-1)?.id}:${data.requests[0]?.id}:${data.requests[0]?.status}`, !filter);
  // conversations grouped by day, each with a clean title, its status and the start of the answer
  const threads = data.chat.filter((m: any) => m.role === "user").slice().reverse().map((m: any) => {
    const req = data.requests.find((r: any) => m.content.startsWith(r.content.slice(0, 60)) && Math.abs(new Date(r.createdAt).getTime() - new Date(m.createdAt).getTime()) < 15_000);
    const reply = req?.correlationId ? data.chat.find((x: any) => x.role !== "user" && x.correlationId === req.correlationId) : null;
    const title = m.content.split("\n").map((l: string) => l.replace(/^[#>*\-\s]+|[*_`]/g, "").trim()).find(Boolean) ?? "Mensagem";
    return { m, title, status: req?.status ?? "answered", preview: reply?.content.replace(/[#*_`>]/g, "").replace(/\s+/g, " ").slice(0, 90) ?? "" };
  });
  const day = (d: string) => { const t = new Date(d), n = new Date(); const diff = Math.floor((new Date(n.toDateString()).getTime() - new Date(t.toDateString()).getTime()) / 864e5);
    return diff <= 0 ? "Hoje" : diff === 1 ? "Ontem" : diff < 7 ? "Últimos 7 dias" : t.toLocaleDateString("pt-BR", { month: "long", year: "numeric" }); };
  const groups = threads.filter((t: any) => !filter || t.title.toLowerCase().includes(filter.toLowerCase()) || t.preview.toLowerCase().includes(filter.toLowerCase()))
    .reduce((acc: [string, any[]][], t: any) => { const g = day(t.m.createdAt); const last = acc.at(-1); if (last?.[0] === g) last[1].push(t); else acc.push([g, [t]]); return acc; }, []);
  const TONE: Record<string, string> = { answered: "green", failed: "red", thinking: "cyan", pending: "gray", cancelled: "gray" };
  const jump = (id: string) => { setFilter(""); if (NARROW()) setHistory(false); requestAnimationFrame(() => document.getElementById(`m-${id}`)?.scrollIntoView({ block: "center", behavior: "smooth" })); };

  return (
    <div className="chat" data-history={history ? "open" : "closed"}>
      <aside className="history" aria-label="Histórico">
        <input className="field mb-3" type="search" placeholder="Buscar na conversa" aria-label="Buscar na conversa" value={filter} onChange={(e) => setFilter(e.target.value)} />
        {groups.length ? groups.map(([g, list]: [string, any[]]) => (
          <div key={g} className="thread-group">
            <h5>{g}</h5>
            {list.map((t: any) => (
              <button key={t.m.id} className="thread-item" onClick={() => jump(t.m.id)}>
                <span className="dot" data-tone={TONE[t.status] ?? "gray"} />
                <span className="min-w-0">
                  <b>{t.title}</b>
                  {t.preview ? <small className="clamp">{t.preview}</small> : <small>{t.status === "failed" ? "Falhou" : t.status === "thinking" ? "Pensando…" : t.status === "pending" ? "Na fila" : ""}</small>}
                </span>
                <time>{new Date(t.m.createdAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}</time>
              </button>
            ))}
          </div>
        )) : <Empty>Seus pedidos aparecem aqui.</Empty>}
      </aside>
      <section className="thread">
        <div className="thread-head">
          <button className="icon-btn" aria-pressed={history} onClick={() => setHistory(!history)} aria-label="Histórico" title="Histórico">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><rect x="3" y="4" width="18" height="16" rx="3" /><path d="M9 4v16" /></svg>
          </button>
          <h1 className="!text-base">Conversa com o NOMAD</h1>
          {news.count > 0 && (
            <button className="news-pill" data-tone={news.high ? "red" : undefined} onClick={() => go("Autônoma")} title="Abrir Atividade autônoma">
              <span className="dot" data-tone={news.high ? "red" : "cyan"} />{news.count} {news.count === 1 ? "novidade dos agentes" : "novidades dos agentes"}
            </button>
          )}
          <span className="ml-auto" />
          {speaking ? <button className="btn" onClick={stop}>Parar voz</button>
            : <button className="btn" aria-pressed={speak} onClick={() => setSpeak(!speak)}>{speak ? "Lendo respostas em voz alta" : "Ler respostas em voz alta"}</button>}
        </div>
        <div className="chat-scroll" ref={box}>
          <div className="chat-inner">
            {!data.chat.length && <Empty>Escreva o primeiro pedido. Para falar em vez de digitar, use o ditado do macOS dentro do campo.</Empty>}
            {filter && <p className="hint mb-4">{shown.length} {shown.length === 1 ? "mensagem encontrada" : "mensagens encontradas"}</p>}
            <ol className="messages">
              {shown.map((m: any) => <Message key={m.id} m={m} say={say} />)}
              {!filter && <OpenRequests />}
              {!filter && <InlineApprovals />}
              {!filter && <ComputerCards />}
            </ol>
          </div>
        </div>
        <div className="chat-inner !pt-2 !pb-4 w-full"><EngineNotice /><Composer autoFocus /></div>
      </section>
    </div>
  );
}

/**
 * Pending approvals, right in the conversation: what will run, by whom, and the two buttons. Only the owner decides;
 * a request that waited for hours says so, so an old message is not sent without a second look.
 */
function InlineApprovals() {
  const { data, act } = useApp();
  const [busy, setBusy] = useState("");
  if (!data.approvals.length) return null;
  return (
    <>{data.approvals.slice(0, 4).map((a: any) => {
      const age = Date.now() - new Date(a.createdAt).getTime();
      const outward = (a.permissions ?? []).some((p: string) => ["send_external", "publish", "payment"].includes(p));
      return (
        <li key={a.id} className="approval-row">
          <div className="approval-card">
            <p className="flex justify-between gap-2"><b>Precisa da sua aprovação{a.agent ? ` · ${a.agent}` : ""}</b><small className="hint">{when(a.createdAt)}</small></p>
            <p className="whitespace-pre-wrap text-sm mt-1">{(a.objective ?? a.summary).slice(0, 600)}</p>
            {a.permissions?.length > 0 && <p className="hint mt-1">Permissões: {a.permissions.join(", ")}</p>}
            {outward && age > 2 * 3600_000 && <p className="notice mt-2">Este pedido está esperando há {Math.round(age / 3600_000)} h. Confira se a mensagem ainda faz sentido antes de aprovar.</p>}
            <p className="flex gap-2 mt-3">
              <button className="btn warn" disabled={!!busy} onClick={async () => { setBusy(a.id); await act({ type: "approval", id: a.id, approve: true }); setBusy(""); }}>Aprovar</button>
              <button className="btn" disabled={!!busy} onClick={async () => { setBusy(a.id); await act({ type: "approval", id: a.id, approve: false }); setBusy(""); }}>Recusar</button>
            </p>
          </div>
        </li>
      );
    })}</>
  );
}
