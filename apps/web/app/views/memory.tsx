"use client";
import { useEffect, useState } from "react";
import { Confirm, Empty, Head, useApp, values, when } from "../ui";

const KIND: Record<string, string> = { personal: "Preferência pessoal", professional: "Informação permanente", project: "Contexto de projeto", operational: "Resultado de operação", semantic: "Conhecimento", conversational: "Conversa" };

export default function Memory() {
  const { data, act, reload } = useApp();
  const [q, setQ] = useState("");
  const [kind, setKind] = useState("");
  const [editing, setEditing] = useState("");
  useEffect(() => { const t = setTimeout(() => void reload(q), 350); return () => clearTimeout(t); }, [q, reload]);
  useEffect(() => () => { void reload(""); }, [reload]);
  const list = data.memories.filter((m: any) => !kind || m.kind === kind);
  return (
    <div className="page">
      <Head title="Memória">
        <input className="field !w-56" type="search" placeholder="Buscar por palavras" aria-label="Buscar na memória" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="btn" value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Categoria"><option value="">Todas as categorias</option>{Object.entries(KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
      </Head>
      <form className="inline" onSubmit={async (e) => { const form = e.currentTarget; if ((await act({ type: "memory.add", ...values(e) }))?.ok) form.reset(); }}>
        <input className="field" name="content" placeholder="Algo que o NOMAD deve lembrar" aria-label="Nova memória" required />
        <select className="field !w-auto" name="kind" aria-label="Categoria da nova memória" defaultValue="professional">{Object.entries(KIND).filter(([k]) => k !== "conversational").map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <button className="btn primary">Guardar</button>
      </form>
      {!list.length && <Empty>{q ? "Nada encontrado com essas palavras." : "Nenhuma memória ainda."}</Empty>}
      <ul className="list">{list.map((m: any) => (
        <li key={m.id} className="item">
          {editing === m.id ? (
            <form className="stack" onSubmit={async (e) => { await act({ type: "memory.update", id: m.id, ...values(e) }); setEditing(""); }}>
              <textarea className="field" name="content" rows={4} defaultValue={m.content} aria-label="Conteúdo" />
              <div className="flex gap-2"><button className="btn primary">Salvar</button><button type="button" className="btn" onClick={() => setEditing("")}>Cancelar</button></div>
            </form>
          ) : <p className="whitespace-pre-wrap break-words">{m.content}</p>}
          <p className="hint">{KIND[m.kind] ?? m.kind}. Origem: {m.source}, por {m.createdBy}, {when(m.updatedAt)}{!m.trusted && ". Não verificada por você"}
            {Date.now() - new Date(m.updatedAt).getTime() > 90 * 86_400_000 && <span className="text-amber">. Pode estar desatualizada</span>}</p>
          {editing !== m.id && <p className="flex gap-2 mt-2"><button className="btn" onClick={() => setEditing(m.id)}>Corrigir</button><Confirm label="Apagar" confirm="Apagar de vez?" onConfirm={() => act({ type: "memory.forget", id: m.id })} /></p>}
        </li>
      ))}</ul>
    </div>
  );
}
