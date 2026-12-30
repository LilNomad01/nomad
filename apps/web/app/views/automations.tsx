"use client";
import { useState } from "react";
import { Confirm, Empty, Head, State, useApp, values, when } from "../ui";

const local = (utc: string) => { const [h, m] = utc.split(":").map(Number); const d = new Date(); d.setUTCHours(h!, m, 0, 0); return d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }); };

export default function Automations() {
  const { data, act } = useApp();
  const [editing, setEditing] = useState("");
  return (
    <div className="page">
      <Head title="Automações" />
      <p className="hint">Você também pode pedir na conversa, por exemplo: "todos os dias às 8h organize minhas tarefas". Rotinas rodam enquanto o motor está ligado no Mac.</p>
      <form className="stack" onSubmit={async (e) => { const form = e.currentTarget; if ((await act({ type: "schedule.create", ...values(e) }))?.ok) form.reset(); }}>
        <div className="inline"><input className="field" name="name" placeholder="Nome da rotina" aria-label="Nome" required /><input className="field !w-32" name="at" type="time" aria-label="Horário" required defaultValue="08:00" /></div>
        <textarea className="field" name="instruction" rows={2} placeholder="O que o NOMAD deve fazer todo dia" aria-label="Instrução" required />
        <button className="btn primary self-start">Criar rotina diária</button>
      </form>
      {!data.schedules.length && <Empty>Nenhuma rotina.</Empty>}
      <ul className="list">{data.schedules.map((s: any) => {
        const text = s.taskTemplate.request?.content ?? s.taskTemplate.objective ?? "";
        return (
          <li key={s.id} className="item">
            <p className="flex justify-between gap-3"><b>{s.name}</b><State>{s.status === "active" ? "Pronto" : "Pausada"}</State></p>
            {editing === s.id ? (
              <form className="stack" onSubmit={async (e) => { await act({ type: "schedule.update", id: s.id, ...values(e) }); setEditing(""); }}>
                <input className="field" name="name" defaultValue={s.name} aria-label="Nome" />
                <textarea className="field" name="instruction" rows={2} defaultValue={text} aria-label="Instrução" />
                <label>Novo horário (vazio mantém o atual)<input className="field !w-32 block" name="at" type="time" /></label>
                <div className="flex gap-2"><button className="btn primary">Salvar</button><button type="button" className="btn" onClick={() => setEditing("")}>Cancelar</button></div>
              </form>
            ) : <p className="break-words">{text}</p>}
            <p className="hint">{s.dailyAtUtc ? `Todo dia às ${local(s.dailyAtUtc)}` : `A cada ${Math.round(s.intervalSeconds / 60)} min`}. Próxima: {s.status === "active" ? when(s.nextRunAt) : "pausada"}. Última: {when(s.lastRunAt)}. Criada por {s.createdBy === "user" ? "você" : s.createdBy}</p>
            <p className="flex flex-wrap gap-2 mt-2">
              <button className="btn" onClick={() => act({ type: "schedule.run", id: s.id })}>Executar agora</button>
              <button className="btn" onClick={() => act({ type: "schedule.toggle", id: s.id, active: s.status !== "active" })}>{s.status === "active" ? "Pausar" : "Ativar"}</button>
              <button className="btn" onClick={() => setEditing(s.id)}>Editar</button>
              <Confirm label="Excluir" confirm="Excluir mesmo?" onConfirm={() => act({ type: "schedule.delete", id: s.id })} />
            </p>
          </li>
        );
      })}</ul>
    </div>
  );
}
