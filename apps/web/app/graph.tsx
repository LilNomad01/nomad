"use client";
import { forceCenter, forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY, type Simulation } from "d3-force";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useApp } from "./ui";

export type NodeType = "note" | "agent" | "task" | "project" | "memory" | "conversation" | "file" | "automation" | "decision" | "approval" | "result" | "tag" | "message";
export type GNode = { id: string; type: NodeType; label: string; at: string; state?: string; project?: string | null; meta: Record<string, unknown> };
export type GEdge = { s: string; t: string; type: string; at?: string };
export type GActivity = { id: string; at: string; kind: string; from: string; to: string; label: string };
export type Graph = { at: string; nodes: GNode[]; edges: GEdge[]; activity: GActivity[] };

/** Small, quiet colours: the type is told apart by hue, importance by size. */
export const TYPES: Record<NodeType, { label: string; color: string; r: number }> = {
  note: { label: "Notas", color: "#b3b3b3", r: 3.4 },
  agent: { label: "Agentes", color: "#f4f5f7", r: 6.5 }, project: { label: "Projetos", color: "#a78bfa", r: 6 },
  conversation: { label: "Conversas", color: "#c4b5fd", r: 4.2 }, task: { label: "Tarefas", color: "#8b909a", r: 3.6 },
  result: { label: "Resultados", color: "#6ee7b7", r: 3.2 }, memory: { label: "Memórias", color: "#93b4dc", r: 3.2 },
  file: { label: "Arquivos", color: "#b8c1cc", r: 3 }, automation: { label: "Automações", color: "#e3c58f", r: 4 },
  decision: { label: "Decisões", color: "#86d4b2", r: 3.4 }, approval: { label: "Aprovações", color: "#f5b454", r: 4.4 }, tag: { label: "Contextos", color: "#5d626c", r: 2.6 },
  message: { label: "Análises dos agentes", color: "#7dd3fc", r: 3.4 },
};
export const EDGES = ["CREATED", "BELONGS_TO", "EXECUTED_BY", "RELATED_TO", "GENERATED", "DEPENDS_ON", "STORED_IN", "UPDATED_BY", "CONNECTED_TO", "RESPONDED_TO"] as const;
export const EDGE_LABEL: Record<string, string> = { CREATED: "criou", BELONGS_TO: "pertence a", EXECUTED_BY: "executada por", RELATED_TO: "relacionada a", GENERATED: "gerou",
  DEPENDS_ON: "depende de", STORED_IN: "guardada em", UPDATED_BY: "atualizada por", CONNECTED_TO: "conectado a", RESPONDED_TO: "respondeu" };
export const MODES = {
  knowledge: { label: "Knowledge", types: ["note", "tag", "project", "memory", "conversation", "file", "automation", "decision", "result"] as NodeType[] },
  agents: { label: "Agents", types: ["agent", "task", "result", "project", "approval", "conversation", "message"] as NodeType[] },
  live: { label: "Live", types: Object.keys(TYPES) as NodeType[] },
};
export type Mode = keyof typeof MODES;

const CORE = "agent:nomad-core";
type SimNode = GNode & { x?: number; y?: number; vx?: number; vy?: number; fx?: number | null; fy?: number | null; born?: number; degree?: number };
type SimLink = { source: SimNode; target: SimNode; type: string; born?: number };
type Pulse = { from: string; to: string; t0: number; color: string };

/** Loads the graph and keeps it fresh: refetches when the console sees a change, and turns real events into pulses. */
export function useGraph() {
  const { data } = useApp();
  const [graph, setGraph] = useState<Graph | null>(null);
  const [error, setError] = useState("");
  const since = useRef<string | null>(null);
  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/graph${since.current ? `?since=${encodeURIComponent(since.current)}` : ""}`);
      if (!res.ok) return setError("Não consegui montar o grafo.");
      const g: Graph = await res.json();
      since.current = g.at; setError(""); setGraph(g);
    } catch { setError("Sem conexão com o servidor."); }
  }, []);
  // the console reloads its data when something changes; the graph follows, at most once per 1.5 s
  useEffect(() => { const t = setTimeout(load, graph ? 1500 : 0); return () => clearTimeout(t); }, [data, load]); // eslint-disable-line react-hooks/exhaustive-deps
  return { graph, error, reload: load };
}

export type View = {
  types: Set<NodeType>; edges: Set<string>; search: string; hideOrphans: boolean; groupByProject: boolean; recentHours?: number; limitPerType: number;
};

/** Which nodes and links are drawn for this view. Newest first when a type has too many. */
export function visible(g: Graph, v: View) {
  const now = Date.now();
  const counts = new Map<string, number>();
  const keep = new Set<string>();
  const sorted = [...g.nodes].sort((a, b) => +new Date(b.at) - +new Date(a.at));
  let hidden = 0;
  for (const n of sorted) {
    if (!v.types.has(n.type)) continue;
    if (v.recentHours && n.type !== "agent" && n.type !== "project" && now - +new Date(n.at) > v.recentHours * 3600e3) continue;
    const c = counts.get(n.type) ?? 0;
    if (c >= v.limitPerType && n.type !== "agent") { hidden++; continue; }
    counts.set(n.type, c + 1); keep.add(n.id);
  }
  let edges = g.edges.filter((e) => v.edges.has(e.type) && keep.has(e.s) && keep.has(e.t));
  if (v.hideOrphans) {
    const linked = new Set(edges.flatMap((e) => [e.s, e.t]));
    for (const id of [...keep]) if (!linked.has(id) && id !== CORE) keep.delete(id);
    edges = edges.filter((e) => keep.has(e.s) && keep.has(e.t));
  }
  return { nodes: g.nodes.filter((n) => keep.has(n.id)), edges, hidden };
}

const active = (n: GNode) => (n.type === "task" && n.state === "running") || (n.type === "agent" && Date.now() - +new Date(n.at) < 15 * 60_000 && n.id !== CORE) || n.type === "approval";

export function GraphCanvas({ graph, view, selected, onSelect, focus, compact = false, onHover, look = "obsidian" }: {
  graph: Graph; view: View; selected?: string; onSelect?: (id: string) => void; focus?: string; compact?: boolean; onHover?: (n: GNode | null, x: number, y: number) => void; look?: "nomad" | "obsidian";
}) {
  const lookRef = useRef(look); lookRef.current = look;
  const canvas = useRef<HTMLCanvasElement>(null);
  const state = useRef({ nodes: [] as SimNode[], links: [] as SimLink[], byId: new Map<string, SimNode>(), cam: { x: 0, y: 0, k: 1 }, pulses: [] as Pulse[], hover: null as SimNode | null,
    seen: new Set<string>(), first: true, neighbours: new Map<string, Set<string>>() });
  const sim = useRef<Simulation<SimNode, SimLink> | null>(null);
  const kick = useRef<() => void>(() => {});
  const sel = useRef(selected); sel.current = selected;
  const shown = useMemo(() => visible(graph, view), [graph, view]);
  const search = view.search.trim().toLowerCase();
  const searchRef = useRef(search); searchRef.current = search;

  // merge the new data into the running layout: known nodes keep their place, new ones appear next to a neighbour
  useEffect(() => {
    const s = state.current, now = performance.now();
    const next: SimNode[] = shown.nodes.map((n) => {
      const old = s.byId.get(n.id);
      if (old) return Object.assign(old, n);
      return { ...n, born: s.first ? undefined : now };
    });
    const byId = new Map(next.map((n) => [n.id, n]));
    const links: SimLink[] = shown.edges.map((e) => ({ source: byId.get(e.s)!, target: byId.get(e.t)!, type: e.type, born: s.seen.has(`${e.s}>${e.t}`) || s.first ? undefined : now }));
    const neighbours = new Map<string, Set<string>>();
    for (const l of links) {
      (neighbours.get(l.source.id) ?? neighbours.set(l.source.id, new Set()).get(l.source.id)!).add(l.target.id);
      (neighbours.get(l.target.id) ?? neighbours.set(l.target.id, new Set()).get(l.target.id)!).add(l.source.id);
    }
    for (const n of next) {
      n.degree = neighbours.get(n.id)?.size ?? 0;
      if (n.x === undefined) { const near = [...(neighbours.get(n.id) ?? [])].map((id) => byId.get(id)).find((m) => m?.x !== undefined);
        n.x = (near?.x ?? 0) + (Math.random() - .5) * 40; n.y = (near?.y ?? 0) + (Math.random() - .5) * 40; }
    }
    if (byId.has(CORE) && look !== "obsidian") { const c = byId.get(CORE)!; if (c.fx === undefined) { c.fx = 0; c.fy = 0; } }
    s.seen = new Set(links.map((l) => `${l.source.id}>${l.target.id}`));
    s.nodes = next; s.links = links; s.byId = byId; s.neighbours = neighbours;
    // real activity becomes a pulse along the link it travelled; nothing is replayed on the first load
    for (const a of graph.activity) if (!s.first || Date.now() - +new Date(a.at) < 20_000) {
      if (byId.has(a.from) && byId.has(a.to) && a.from !== a.to) s.pulses.push({ from: a.from, to: a.to, t0: now + Math.random() * 300, color: /completed|submit/.test(a.kind) ? "#6ee7b7" : "#72dfff" });
    }
    s.pulses = s.pulses.slice(-60);

    const projects = shown.nodes.filter((n) => n.type === "project").map((n) => n.id);
    const anchor = (n: SimNode) => {
      if (!view.groupByProject || !n.project) return { x: 0, y: 0 };
      const i = projects.indexOf(`project:${n.project}`); if (i < 0) return { x: 0, y: 0 };
      const a = (i / projects.length) * Math.PI * 2; return { x: Math.cos(a) * 320, y: Math.sin(a) * 320 };
    };
    const big = next.length > 700;
    if (!sim.current) {
      sim.current = forceSimulation<SimNode, SimLink>().alphaDecay(big ? .05 : .028).velocityDecay(.38).stop();
    }
    sim.current.nodes(next)
      .force("link", forceLink<SimNode, SimLink>(links).id((d) => d.id).distance((l) => (look === "obsidian" ? (l.type === "STORED_IN" ? 70 : 95) : l.type === "CONNECTED_TO" ? 120 : l.type === "STORED_IN" ? 50 : l.type === "BELONGS_TO" ? 70 : 42)).strength((l) => (l.type === "STORED_IN" ? .15 : look === "obsidian" ? .3 : .5)))
      .force("charge", forceManyBody<SimNode>().strength((n) => (look === "obsidian" ? -260 - Math.min(400, (n.degree ?? 0) * 25) : n.type === "agent" ? -260 : n.type === "project" ? -200 : -42)).distanceMax(compact ? 220 : 600).theta(big ? 1.2 : .9))
      .force("collide", forceCollide<SimNode>((n) => (look === "obsidian" ? 16 + Math.sqrt(n.degree ?? 0) * 2 : TYPES[n.type].r + 3)).iterations(1))
      .force("center", forceCenter(0, 0).strength(.04))
      .force("gx", forceX<SimNode>((n) => anchor(n).x).strength(view.groupByProject ? .06 : look === "obsidian" ? .045 : .012))
      .force("gy", forceY<SimNode>((n) => anchor(n).y).strength(view.groupByProject ? .06 : look === "obsidian" ? .045 : .012));
    sim.current.alpha(s.first ? 1 : Math.max(sim.current.alpha(), .25));
    if (s.first && next.length) {
      if (look === "obsidian" && !compact && next.length < 1800) {
        // Obsidian's opening: everything starts packed in the centre and unfolds into place
        for (const n of next) if (n.id !== CORE && n.fx == null) { const a = Math.random() * Math.PI * 2, r = Math.random() * 30; n.x = Math.cos(a) * r; n.y = Math.sin(a) * r; }
        sim.current.alphaDecay(.0228);
      } else sim.current.tick(compact ? 120 : big ? 60 : 160); // big graphs settle first, so they do not explode on screen
      s.first = false;
    }
    kick.current();
  }, [shown, graph.activity, view.groupByProject, compact, look]);

  // camera follows focus requests
  useEffect(() => {
    if (!focus || compact) return;
    const s = state.current, n = s.byId.get(focus); const el = canvas.current;
    if (!n || !el) return;
    const k = compact ? 1.3 : 1.6;
    s.cam = { x: -(n.x ?? 0) * k, y: -(n.y ?? 0) * k, k };
    kick.current();
  }, [focus, shown, compact]);

  useEffect(() => {
    const el = canvas.current!;
    const ctx = el.getContext("2d")!;
    const dpr = Math.min(1.5, devicePixelRatio || 1);
    let raf = 0, last = 0, drag: { node?: SimNode; x: number; y: number; cx: number; cy: number; moved: boolean } | null = null;
    const s = state.current;
    const fit = () => {
      if (!s.nodes.length) return;
      const xs = s.nodes.map((n) => n.x ?? 0).sort((a, b) => a - b), ys = s.nodes.map((n) => n.y ?? 0).sort((a, b) => a - b);
      const q = (a: number[], f: number) => a[Math.min(a.length - 1, Math.max(0, Math.round(f * (a.length - 1))))]!;
      const [x0, x1, y0, y1] = [q(xs, .02), q(xs, .98), q(ys, .02), q(ys, .98)];
      const w = x1 - x0 + 120, h = y1 - y0 + 160;
      const k = Math.min(1.6, Math.max(.15, Math.min(el.clientWidth / w, el.clientHeight / h)));
      s.cam = { x: -((x0 + x1) / 2) * k, y: -((y0 + y1) / 2) * k, k };
    };
    const resize = () => { el.width = el.clientWidth * dpr; el.height = el.clientHeight * dpr; kick(); };
    const ro = new ResizeObserver(resize); ro.observe(el);
    const toWorld = (px: number, py: number) => ({ x: (px - el.clientWidth / 2 - s.cam.x) / s.cam.k, y: (py - el.clientHeight / 2 - s.cam.y) / s.cam.k });
    const hit = (px: number, py: number) => {
      const p = toWorld(px, py);
      let best: SimNode | null = null, bd = Infinity;
      for (const n of s.nodes) { const d = ((n.x ?? 0) - p.x) ** 2 + ((n.y ?? 0) - p.y) ** 2, r = TYPES[n.type].r + 6 / s.cam.k; if (d < r * r && d < bd) { bd = d; best = n; } }
      return best;
    };

    function draw(now: number) {
      const w = el.clientWidth, h = el.clientHeight, k = s.cam.k;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
      ctx.translate(w / 2 + s.cam.x, h / 2 + s.cam.y); ctx.scale(k, k);
      const focusId = s.hover?.id ?? sel.current;
      const near = focusId ? s.neighbours.get(focusId) : null;
      const q = searchRef.current;
      const match = (n: SimNode) => !q || n.label.toLowerCase().includes(q);
      const dim = (n: SimNode) => (focusId ? n.id !== focusId && !near?.has(n.id) : q ? !match(n) : false);
      // links: thin, fade with zoom; only the focused neighbourhood gets brighter
      const detail = k > .35;
      const obs = lookRef.current === "obsidian";
      const ACCENT = "139,108,239"; // Obsidian's highlight
      ctx.lineWidth = 1 / k;
      for (const l of s.links) {
        const a = l.source, b = l.target;
        const lit = focusId && (a.id === focusId || b.id === focusId);
        const fresh = l.born ? Math.max(0, 1 - (now - l.born) / 4000) : 0;
        if (!detail && !lit && !fresh) continue;
        ctx.strokeStyle = fresh ? `rgba(114,223,255,${.15 + fresh * .6})` : lit ? (obs ? `rgba(${ACCENT},.85)` : "rgba(244,245,247,.45)") : focusId || q ? "rgba(244,245,247,.03)" : obs ? "rgba(190,190,190,.22)" : `rgba(244,245,247,${compact ? .1 : .075})`;
        ctx.beginPath(); ctx.moveTo(a.x!, a.y!); ctx.lineTo(b.x!, b.y!); ctx.stroke();
      }
      // pulses: a light that travels the link an event really used
      s.pulses = s.pulses.filter((p) => now - p.t0 < 1400);
      for (const p of s.pulses) {
        const f = (now - p.t0) / 1400; if (f < 0) continue;
        const a = s.byId.get(p.from), b = s.byId.get(p.to); if (!a || !b) continue;
        const e = 1 - Math.pow(1 - f, 3), x = a.x! + (b.x! - a.x!) * e, y = a.y! + (b.y! - a.y!) * e;
        ctx.strokeStyle = p.color; ctx.globalAlpha = .35 * (1 - f); ctx.beginPath(); ctx.moveTo(a.x!, a.y!); ctx.lineTo(x, y); ctx.stroke();
        ctx.globalAlpha = 1 - f * .5; ctx.fillStyle = p.color; ctx.beginPath(); ctx.arc(x, y, 2.6 / Math.sqrt(k), 0, Math.PI * 2); ctx.fill(); ctx.globalAlpha = 1;
      }
      // nodes
      for (const n of s.nodes) {
        const t = TYPES[n.type];
        const live = active(n);
        const breathe = live ? 1 + .12 * Math.sin(now / 420 + (n.x ?? 0)) : 1;
        const r = (obs ? 3.2 + Math.min(9, Math.sqrt(n.degree ?? 0) * 1.3) : n.id === CORE ? 9 : t.r + Math.min(3, (n.degree ?? 0) * .15)) * breathe;
        const faded = dim(n);
        ctx.globalAlpha = faded ? .14 : 1;
        if ((obs ? (n.type === "task" && n.state === "running") || n.type === "approval" : live || n.id === CORE) || (n.born && now - n.born < 4000)) {
          const g = ctx.createRadialGradient(n.x!, n.y!, 0, n.x!, n.y!, r * 3.2);
          const c = n.id === CORE || n.type === "task" ? "114,223,255" : n.type === "approval" ? "245,180,84" : "244,245,247";
          g.addColorStop(0, `rgba(${c},.35)`); g.addColorStop(1, `rgba(${c},0)`);
          ctx.fillStyle = g; ctx.beginPath(); ctx.arc(n.x!, n.y!, r * 3.2, 0, Math.PI * 2); ctx.fill();
        }
        const hot = obs && (n.id === focusId || (near?.has(n.id) ?? false));
        const stateColor = n.type === "task" && n.state === "running" ? "#72dfff" : n.type === "task" && n.state === "failed" ? "#d97a7a" : n.type === "approval" ? "#e0b062" : n.id === CORE ? "#9adfff" : null;
        ctx.fillStyle = hot ? `rgb(${ACCENT})` : obs ? stateColor ?? (n.type === "tag" ? "#8fb39a" : n.type === "agent" || n.type === "project" ? "#d0d0d0" : "#a8a8a8") : n.id === CORE ? "#72dfff" : n.type === "task" && n.state === "running" ? "#72dfff" : n.type === "task" && n.state === "failed" ? "#f87171" : n.type === "task" && n.state === "completed" ? "#a1a6b0" : t.color;
        ctx.beginPath(); ctx.arc(n.x!, n.y!, r, 0, Math.PI * 2); ctx.fill();
        if (!obs && n.type === "agent" && n.id !== CORE) { ctx.strokeStyle = "rgba(5,5,6,.9)"; ctx.lineWidth = 1.6 / k; ctx.stroke(); ctx.lineWidth = 1 / k; }
        if (n.id === sel.current) { ctx.strokeStyle = "#f4f5f7"; ctx.lineWidth = 1.4 / k; ctx.beginPath(); ctx.arc(n.x!, n.y!, r + 3.5, 0, Math.PI * 2); ctx.stroke(); ctx.lineWidth = 1 / k; }
      }
      // labels: discreet, only where they stay readable
      ctx.textBaseline = "top"; ctx.textAlign = "center";
      const fs = (lookRef.current === "obsidian" ? 12.5 : 11) / k;
      ctx.font = `500 ${fs}px Inter Variable, -apple-system, sans-serif`;
      const placed: number[][] = [];
      const order = [...s.nodes].sort((a, b) => (b.id === focusId ? 1e9 : (b.degree ?? 0)) - (a.id === focusId ? 1e9 : (a.degree ?? 0)));
      for (const n of order) {
        const important = n.type === "agent" || n.type === "project" || (obs && (n.degree ?? 0) > 10);
        const show = n.id === focusId || (!compact && near?.has(n.id)) || (compact && n.id === s.hover?.id) || (q && match(n)) || (important && k > .25) || (k > 1.7 && !compact) || (obs && k > .55) || (k > 1 && (n.degree ?? 0) > 6);
        if (!show) continue;
        ctx.globalAlpha = dim(n) ? .2 : n.id === focusId ? 1 : obs ? Math.min(1, (k - .45) * 2.2) : important ? .85 : .6;
        ctx.fillStyle = obs ? "#dcddde" : "#f4f5f7";
        const text = n.label.length > 40 ? `${n.label.slice(0, 39)}…` : n.label;
        // labels never pile up: one that would cover another is left out (hover still shows it)
        const w = ctx.measureText(text).width, y = n.y! + TYPES[n.type].r + 4 / k, box = [n.x! - w / 2, y, n.x! + w / 2, y + fs * 1.2];
        if (n.id !== focusId && placed.some((b) => box[0]! < b[2]! && box[2]! > b[0]! && box[1]! < b[3]! && box[3]! > b[1]!)) continue;
        placed.push(box);
        ctx.fillText(text, n.x!, y);
      }
      ctx.globalAlpha = 1;
    }

    let touched = false;
    function frame(now: number) {
      raf = 0;
      const simActive = sim.current && sim.current.alpha() > sim.current.alphaMin();
      if (simActive) sim.current!.tick();
      if (simActive && !touched && !focus && lookRef.current === "obsidian" && !compact) {
        // the camera follows the unfolding, easing toward a frame that holds the whole graph
        const before = { ...s.cam }; fit();
        const e = .08; s.cam = { x: before.x + (s.cam.x - before.x) * e, y: before.y + (s.cam.y - before.y) * e, k: before.k + (s.cam.k - before.k) * e };
      }
      const animated = s.pulses.length > 0 || s.nodes.some((n) => active(n) || (n.born && now - n.born < 4000)) || s.links.some((l) => l.born && now - l.born < 4000);
      // living parts run at ~30 fps; a settled graph does not redraw at all
      if (simActive || drag || now - last > 32) { draw(now); last = now; }
      if (simActive || animated || drag) raf = requestAnimationFrame(frame);
    }
    function kick() { if (!raf && !document.hidden) raf = requestAnimationFrame(frame); }
    kick.current = kick;
    if (!focus || compact) { requestAnimationFrame(() => { fit(); kick(); }); }

    const down = (e: PointerEvent) => {
      touched = true;
      el.setPointerCapture(e.pointerId);
      const r = el.getBoundingClientRect(); const node = hit(e.clientX - r.left, e.clientY - r.top) ?? undefined;
      drag = { node, x: e.clientX, y: e.clientY, cx: s.cam.x, cy: s.cam.y, moved: false };
      if (node) { node.fx = node.x; node.fy = node.y; }
    };
    const move = (e: PointerEvent) => {
      const r = el.getBoundingClientRect(), px = e.clientX - r.left, py = e.clientY - r.top;
      if (!drag) {
        const n = hit(px, py);
        if (n !== s.hover) { s.hover = n; el.style.cursor = n ? "pointer" : "grab"; onHover?.(n, px, py); kick(); }
        else if (n) onHover?.(n, px, py);
        return;
      }
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 3) drag.moved = true;
      if (drag.node) { const p = toWorld(px, py); drag.node.fx = p.x; drag.node.fy = p.y; sim.current?.alphaTarget(.2).restart().stop(); sim.current?.alpha(Math.max(.2, sim.current.alpha())); }
      else { s.cam.x = drag.cx + (e.clientX - drag.x); s.cam.y = drag.cy + (e.clientY - drag.y); }
      kick();
    };
    const up = () => {
      if (drag?.node) { if (drag.node.id !== CORE || lookRef.current === "obsidian") { drag.node.fx = null; drag.node.fy = null; } sim.current?.alphaTarget(0); }
      if (drag && !drag.moved) onSelect?.(drag.node?.id ?? "");
      drag = null; kick();
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault(); touched = true;
      const r = el.getBoundingClientRect(), px = e.clientX - r.left - el.clientWidth / 2, py = e.clientY - r.top - el.clientHeight / 2;
      const k = Math.min(6, Math.max(.08, s.cam.k * Math.exp(-e.deltaY * (e.ctrlKey ? .01 : .0018))));
      s.cam.x = px - ((px - s.cam.x) * k) / s.cam.k; s.cam.y = py - ((py - s.cam.y) * k) / s.cam.k; s.cam.k = k; kick();
    };
    const dbl = (e: MouseEvent) => {
      const r = el.getBoundingClientRect(); const n = hit(e.clientX - r.left, e.clientY - r.top);
      if (!n) return;
      const k = Math.max(1.6, s.cam.k); s.cam = { x: -(n.x ?? 0) * k, y: -(n.y ?? 0) * k, k }; onSelect?.(n.id); kick();
    };
    const leave = () => { if (s.hover) { s.hover = null; onHover?.(null, 0, 0); kick(); } };
    const reset = () => { fit(); kick(); };
    el.addEventListener("pointerdown", down); el.addEventListener("pointermove", move); el.addEventListener("pointerup", up);
    el.addEventListener("wheel", wheel, { passive: false }); el.addEventListener("dblclick", dbl); el.addEventListener("pointerleave", leave); el.addEventListener("reset", reset);
    const vis = () => kick(); document.addEventListener("visibilitychange", vis);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); document.removeEventListener("visibilitychange", vis); sim.current?.stop();
      for (const [n, f] of [["pointerdown", down], ["pointermove", move], ["pointerup", up], ["wheel", wheel], ["dblclick", dbl], ["pointerleave", leave], ["reset", reset]] as const) el.removeEventListener(n, f as EventListener); };
  }, [compact]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { kick.current(); }, [selected, search]);
  return <canvas ref={canvas} aria-label="Grafo do NOMAD" />;
}

/** A small graph around one node, for agent, project and memory details. */
export function MiniGraph({ focus }: { focus: string }) {
  const { graph } = useGraph();
  const view = useMemo<View>(() => ({ types: new Set(Object.keys(TYPES) as NodeType[]), edges: new Set(EDGES), search: "", hideOrphans: true, groupByProject: false, limitPerType: 400 }), []);
  const sub = useMemo(() => {
    if (!graph || !graph.nodes.some((n) => n.id === focus)) return null;
    const keep = new Set([focus]);
    for (const e of graph.edges) { if (e.s === focus) keep.add(e.t); if (e.t === focus) keep.add(e.s); }
    const limited = new Set([...keep].slice(0, 60));
    return { ...graph, activity: graph.activity.filter((a) => limited.has(a.from) && limited.has(a.to)), nodes: graph.nodes.filter((n) => limited.has(n.id)), edges: graph.edges.filter((e) => limited.has(e.s) && limited.has(e.t)) };
  }, [graph, focus]);
  if (!sub || sub.nodes.length < 2) return null;
  return <div className="mini-map"><GraphCanvas graph={sub} view={view} compact focus={focus} selected={focus} /></div>;
}
