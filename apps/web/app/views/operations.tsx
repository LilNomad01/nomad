"use client";
import { useState } from "react";
import { TaskRow } from "../tasks";
import { Empty, Head, TASK, useApp } from "../ui";

export default function Operations() {
  const { data, focus } = useApp();
  const [status, setStatus] = useState("");
  const [agent, setAgent] = useState("");
  const [project, setProject] = useState("");
  const list = data.tasks.filter((t: any) => (!status || t.status === status) && (!agent || t.assignedAgent === agent) && (!project || t.projectId === project));
  return (
    <div className="page">
      <Head title="Operações">
        <select className="btn" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Estado"><option value="">Todos os estados</option>{Object.entries(TASK).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <select className="btn" value={agent} onChange={(e) => setAgent(e.target.value)} aria-label="Agente"><option value="">Todos os agentes</option>{data.agents.map((a: any) => <option key={a.slug} value={a.slug}>{a.name}</option>)}</select>
        {data.projects.length > 0 && <select className="btn" value={project} onChange={(e) => setProject(e.target.value)} aria-label="Projeto"><option value="">Todos os projetos</option>{data.projects.map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>}
      </Head>
      {list.length ? <ul className="list">{list.map((t: any) => <TaskRow key={t.id} task={t} open={t.id === focus} />)}</ul>
        : <Empty>{data.tasks.length ? "Nada com esses filtros." : "Nenhuma tarefa ainda. Faça um pedido no Command Center."}</Empty>}
    </div>
  );
}
