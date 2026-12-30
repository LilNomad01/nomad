"use client";
import { useState } from "react";
import { TaskRow } from "../tasks";
import { Empty, Head, span, useApp, values, when } from "../ui";

export default function Projects() {
  const { data, act } = useApp();
  const [selected, setSelected] = useState("");
  const p = data.projects.find((x: any) => x.id === selected);
  const of = (list: any[]) => list.filter((x) => x.projectId === selected);
  if (!p) return (
    <div className="page">
      <Head title="Projetos" />
      <form className="inline" onSubmit={async (e) => { const form = e.currentTarget; if ((await act({ type: "project.create", ...values(e) }))?.ok) form.reset(); }}>
        <input className="field" name="name" placeholder="Nome do projeto" aria-label="Nome do projeto" required />
        <input className="field" name="objectives" placeholder="Objetivo" aria-label="Objetivo" />
        <button className="btn primary">Criar projeto</button>
      </form>
      {data.projects.length ? <ul className="list">{data.projects.map((x: any) => (
        <li key={x.id} className="item"><button className="w-full text-left" onClick={() => setSelected(x.id)}><b>{x.name}</b>
          <span className="hint block">{x.objectives || "Sem objetivo definido"}. {data.tasks.filter((t: any) => t.projectId === x.id).length} tarefas</span></button></li>
      ))}</ul> : <Empty>Nenhum projeto. Nada é importado automaticamente: crie os que quiser acompanhar.</Empty>}
    </div>
  );
  const tasks = of(data.tasks);
  const seconds = tasks.reduce((n: number, t: any) => n + (t.startedAt && t.finishedAt ? new Date(t.finishedAt).getTime() - new Date(t.startedAt).getTime() : 0), 0);
  const agents = data.agents.filter((a: any) => a.allProjects || a.projectIds.includes(p.id));
  return (
    <div className="page">
      <Head title={p.name}><button className="btn" onClick={() => setSelected("")}>Todos os projetos</button></Head>
      <form className="stack" key={p.id} onSubmit={(e) => act({ type: "project.update", id: p.id, ...values(e) })}>
        <label>Nome<input className="field" name="name" defaultValue={p.name} required /></label>
        <label>Descrição<textarea className="field" name="description" rows={2} defaultValue={p.description} /></label>
        <label>Objetivos<textarea className="field" name="objectives" rows={2} defaultValue={p.objectives} /></label>
        <label>Repositórios e links<textarea className="field mono" name="links" rows={2} defaultValue={p.links} /></label>
        <button className="btn self-start">Salvar</button>
      </form>
      <h2>Tarefas</h2>{tasks.length ? <ul className="list">{tasks.map((t: any) => <TaskRow key={t.id} task={t} />)}</ul> : <Empty>Escolha este projeto ao enviar um pedido para as tarefas aparecerem aqui.</Empty>}
      <h2>Memória e decisões</h2>{of(data.memories).length ? of(data.memories).map((m: any) => <p className="item" key={m.id}>{m.content}<span className="hint block">{m.source}, {when(m.updatedAt)}</span></p>) : <Empty>Nada registrado.</Empty>}
      <h2>Arquivos</h2>{of(data.files).length ? of(data.files).map((f: any) => <p className="item" key={f.id}>{f.name}<span className="hint block">por {f.createdBy}, {when(f.createdAt)}</span></p>) : <Empty>Nenhum arquivo.</Empty>}
      <h2>Agentes com acesso</h2><p className="hint">{agents.map((a: any) => a.name).join(", ") || "Nenhum. Libere o acesso na tela de cada agente."}</p>
      <p className="hint mt-3">Tempo de execução somado: {span(seconds)}. Custo por chamada não existe nas assinaturas.</p>
    </div>
  );
}
