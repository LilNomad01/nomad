import { and, desc, eq, lt, or, sql, inArray } from "drizzle-orm";
import { spatialPresentations, type Db } from "@nomad/database";
import { LIBRARY, NomadError, REPRESENTATION_LABEL, applyViewOps, checkPresentation, describeView, emptyView, findComponents, libraryTree, spatialScene, spatialScript,
  type ComponentNode, type LibraryModelId, type SceneStep, type SceneView, type SpatialScene, type ViewOp } from "@nomad/shared";
import { audit } from "@nomad/security";

/**
 * The Spatial Director on the server: one presentation at a time, temporary (deleted when it ends, or after 6 h).
 * The brain sends the scene and the script; the device that narrates (leader) plays it and reports each step;
 * the owner's other devices follow. Control intents (pause, go to a step…) carry a sequence number, applied once.
 */
const LEADER_MS = 20_000, MAX_AGE_MS = 6 * 3600_000;
type Row = typeof spatialPresentations.$inferSelect;
const zodText = (e: unknown) => (e as { issues?: { path: (string | number)[]; message: string }[] }).issues?.slice(0, 6).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") ?? String(e);

export function parsePresentation(input: { scene: unknown; script?: unknown }) {
  const s = spatialScene.safeParse(input.scene);
  // a library model without a script gets its own presentation (written with its sources)
  const lib = s.success && s.data.model?.library ? LIBRARY[s.data.model.library as LibraryModelId] : undefined;
  // interactive: the object comes onto the table and stays there to be inspected; no tour unless one is written
  const quiet = s.success && s.data.mode === "interactive" ? [{ title: s.data.object.name, say: `${s.data.object.name} na mesa.`, cues: [{ action: "intro" }] }] : undefined;
  const t = spatialScript.safeParse(input.script ?? quiet ?? lib?.script);
  if (!s.success) throw new NomadError("invalid", `Cena inválida: ${zodText(s.error)}`);
  if (!t.success) throw new NomadError("invalid", `Roteiro inválido: ${zodText(t.error)}`);
  const { errors, warnings } = checkPresentation(s.data, t.data);
  if (errors.length) throw new NomadError("invalid", errors.slice(0, 8).join(" "));
  if (JSON.stringify(input).length > 200_000) throw new NomadError("invalid", "Cena e roteiro passam de 200 KB.");
  return { scene: s.data, script: t.data, warnings };
}

export async function presentSpatial(db: Db, input: { scene: unknown; script?: unknown }, by: string, requestId?: string | null) {
  const { scene, script, warnings } = parsePresentation(input);
  await db.delete(spatialPresentations); // the new one replaces whatever was on the table
  const tree = scene.model?.library ? libraryTree(scene.model.library as LibraryModelId) : null; // a file's tree comes from the device that opens it
  const [row] = await db.insert(spatialPresentations).values({ title: scene.title, scene, script, createdBy: by, requestId: requestId ?? null, view: emptyView(), tree }).returning();
  await audit(db, by, "spatial.present", "ok", scene.title, `${scene.representation}, ${script.length} etapas`);
  return { presentation_id: row!.id, representation: REPRESENTATION_LABEL[scene.representation], steps: script.length, parts: (scene.parts ?? []).map((p) => p.id), warnings };
}

export async function currentPresentation(db: Db) {
  const [p] = await db.select().from(spatialPresentations).orderBy(desc(spatialPresentations.createdAt)).limit(1);
  if (!p) return null;
  if (Date.now() - p.updatedAt.getTime() > MAX_AGE_MS) { await db.delete(spatialPresentations).where(eq(spatialPresentations.id, p.id)); return null; }
  return p;
}
const leaderOnline = (p: Row) => !!p.leaderSeenAt && Date.now() - p.leaderSeenAt.getTime() < LEADER_MS;

/** What the brain needs to adapt: where the presentation is, which part is on screen, and what went wrong. */
export function presentationView(p: Row | null) {
  if (!p) return null;
  const scene = p.scene as SpatialScene, script = p.script as SceneStep[];
  const st = script[p.step];
  const part = (st?.cues.find((c) => "part" in c) as { part?: string } | undefined)?.part;
  return { presentation_id: p.id, title: p.title, object: scene.object, representation: REPRESENTATION_LABEL[scene.representation], status: p.status,
    step: p.step + 1, steps: script.length, step_title: st?.title ?? null, step_says: st?.say ?? null, current_part: part ?? null,
    narrating_device_online: leaderOnline(p), problem: p.problem, updated_at: p.updatedAt };
}

export const DIRECT_ACTIONS = ["pause", "resume", "goto", "replay", "replace_script", "append", "end"] as const;
/** The brain (or the owner's buttons) steer the presentation while it runs. */
export async function directPresentation(db: Db, a: { action: (typeof DIRECT_ACTIONS)[number]; step?: number; script?: unknown }, by: string) {
  const p = await currentPresentation(db);
  if (!p) return { ok: false, result: "Nenhuma apresentação 3D em andamento." };
  if (a.action === "end") { await endPresentation(db, p.id, by); return { ok: true, result: "Apresentação encerrada; os arquivos temporários são apagados nos aparelhos." }; }
  const script = p.script as SceneStep[];
  let next = script, step = p.step, status = p.status;
  if (a.action === "replace_script" || a.action === "append") {
    const add = parsePresentation({ scene: p.scene, script: a.script }).script;
    next = a.action === "append" ? [...script, ...add].slice(0, 40) : add;
    if (a.action === "replace_script") step = 0;
    status = "playing";
  } else if (a.action === "goto") {
    if (!a.step || a.step < 1 || a.step > script.length) throw new NomadError("invalid", `Etapa de 1 a ${script.length}.`);
    step = a.step - 1; status = "playing";
  } else if (a.action === "replay") status = "playing";
  else status = a.action === "pause" ? "paused" : "playing";
  const control = { seq: (p.control?.seq ?? 0) + 1, action: a.action, step };
  await db.update(spatialPresentations).set({ script: next, step, status, control, revision: next === script ? p.revision : p.revision + 1, updatedAt: new Date() }).where(eq(spatialPresentations.id, p.id));
  await audit(db, by, "spatial.direct", "ok", a.action, a.step ? `etapa ${a.step}` : "");
  return { ok: true, result: a.action === "append" ? `${next.length - script.length} etapa(s) acrescentada(s).` : "Feito.", status, step: step + 1, steps: next.length, narrating_device_online: leaderOnline(p) };
}

/** A device asks to narrate. The one in the call wins; another takes over only when the leader went quiet. */
export async function claimPresentation(db: Db, id: string, device: string, inCall: boolean) {
  const [p] = await db.select().from(spatialPresentations).where(eq(spatialPresentations.id, id));
  if (!p) return { leader: false, gone: true };
  const free = !p.leader || !leaderOnline(p) || p.leader === device || (inCall && !p.leaderInCall);
  if (!free) return { leader: false };
  const [r] = await db.update(spatialPresentations).set({ leader: device, leaderInCall: inCall, leaderSeenAt: new Date() })
    .where(and(eq(spatialPresentations.id, id), p.leader ? eq(spatialPresentations.leader, p.leader) : sql`${spatialPresentations.leader} is null`)).returning();
  return { leader: !!r };
}
/** The narrating device reports where it is (step, status, camera, a problem such as a model that did not load). */
export async function reportPresentation(db: Db, id: string, device: string, r: { step: number; status: "loading" | "playing" | "paused" | "failed"; camera?: Record<string, number | string>; problem?: string | null }) {
  const [row] = await db.update(spatialPresentations).set({ step: r.step, status: r.status, ...(r.camera ? { camera: r.camera } : {}), problem: r.problem ?? null, leaderSeenAt: new Date(), updatedAt: new Date() })
    .where(and(eq(spatialPresentations.id, id), eq(spatialPresentations.leader, device))).returning({ id: spatialPresentations.id });
  return { ok: !!row };
}
/** End of the session: the row goes (scene, script, camera). Memory and the conversation are untouched. */
export async function endPresentation(db: Db, id: string, by: string) {
  const gone = await db.delete(spatialPresentations).where(eq(spatialPresentations.id, id)).returning({ title: spatialPresentations.title });
  if (gone.length) await audit(db, by, "spatial.end", "ok", gone[0]!.title);
  return gone.length > 0;
}
export async function cleanupPresentations(db: Db) {
  const gone = await db.delete(spatialPresentations).where(or(lt(spatialPresentations.updatedAt, new Date(Date.now() - MAX_AGE_MS)),
    and(inArray(spatialPresentations.status, ["ended", "failed"]), lt(spatialPresentations.updatedAt, new Date(Date.now() - 10 * 60_000))))).returning({ id: spatialPresentations.id });
  return gone.length;
}


// ---------- interactive engineering: one scene state, the same on every device ----------
const HISTORY = 40;
type Row2 = typeof spatialPresentations.$inferSelect;
function need(p: Row2 | null): asserts p is Row2 { if (!p) throw new NomadError("not_found", "Nada na mesa 3D. Abra um objeto com spatial_present (mode interactive para inspecionar)."); }
const treeOf = (p: Row2) => (p.tree ?? []) as ComponentNode[];
const viewOf = (p: Row2) => (p.view ?? emptyView()) as SceneView;

/** The scene the brain reads: the object, its assembly tree (or a part of it), the current state and what the screen confirmed. */
export async function sceneInfo(db: Db, q: { view: "summary" | "components" | "component" | "find"; id?: string; query?: string }) {
  const p = await currentPresentation(db); need(p);
  const tree = treeOf(p), scene = p.scene as SpatialScene;
  if (!tree.length) return { ready: false, note: "O aparelho ainda não enviou a árvore de peças deste arquivo (ele envia ao carregar). Tente de novo em alguns segundos." };
  const base = { object: scene.object.name, representation: REPRESENTATION_LABEL[scene.representation], units: scene.model?.library || scene.model?.format === "step" || scene.model?.format === "glb" || scene.model?.format === "gltf" ? "mm" : "desconhecidas", revision: p.viewRev };
  if (q.view === "find") {
    if (!q.query) throw new NomadError("invalid", "find precisa de query.");
    const hits = findComponents(tree, q.query);
    const top = hits[0]?.score ?? 0, close = hits.filter((h) => h.score >= top - 10 && h.score >= 40);
    return { ...base, query: q.query, matches: hits, ambiguous: close.length > 1 ? close.filter((h) => h.kind === "part" || !close.some((x) => x.kind === "part" && x.score >= h.score)).map((h) => `${h.id} (${h.name})`) : undefined,
      hint: close.length > 1 ? "Mais de uma peça combina: se o dono não deixou claro qual, pergunte antes de agir (ou use todas se ele falou no plural)." : undefined };
  }
  if (q.view === "component") {
    const n = tree.find((x) => x.id === q.id); if (!n) throw new NomadError("not_found", `Componente ${q.id} não existe. Use view find.`);
    const v = viewOf(p).parts[n.id] ?? {};
    const lib = scene.model?.library ? LIBRARY[scene.model.library as LibraryModelId] : undefined, f = lib?.facts[n.id];
    return { ...base, component: n, state: { visible: v.visible !== false, opacity: v.opacity ?? 1, offset_mm: v.offset ?? [0, 0, 0], rotation: v.rot ?? null, separated: v.explode ?? null, wireframe: !!v.wire },
      facts: f ? f.facts.map((t) => ({ text: t, sources: f.sources.map((k) => lib!.sources[k]?.title) })) : [],
      size_note: n.size_mm ? (scene.representation === "engineering_reconstruction" ? "Tamanho da peça no modelo (reconstrução): só as medidas da lista de fatos são documentadas." : "Tamanho medido no arquivo.") : "Sem medida: unidades do arquivo desconhecidas." };
  }
  if (q.view === "components") return { ...base, components: tree.map((n) => ({ id: n.id, name: n.name, kind: n.kind, parent: n.parent, children: n.children.length ? n.children : undefined, en: n.en, synonyms: n.synonyms, function: n.function, material: n.material, size_mm: n.size_mm })) };
  return { ...base, components: tree.length, assemblies: tree.filter((n) => n.kind === "assembly").map((n) => `${n.id} (${n.name}: ${n.children.length})`),
    state: describeView(viewOf(p), tree), confirmed: p.viewAck ? { revision: p.viewAck.rev, by_device_at: p.viewAck.at, screen: p.viewAck.report } : null,
    history: { undo: ((p.history?.past ?? []) as unknown[]).length, redo: ((p.history?.future ?? []) as unknown[]).length }, presentation: presentationView(p) };
}

async function writeView(db: Db, p: Row2, view: SceneView, history: { past: unknown[]; future: unknown[] }) {
  const rev = p.viewRev + 1;
  await db.update(spatialPresentations).set({ view, viewRev: rev, history, updatedAt: new Date() }).where(eq(spatialPresentations.id, p.id));
  return rev;
}
/** Operations from the brain, applied as ONE step of history; returns the new state and what the screen confirmed. */
export async function editScene(db: Db, ops: ViewOp[], by: string, waitMs = 8000) {
  const p = await currentPresentation(db); need(p);
  const tree = treeOf(p); if (!tree.length) throw new NomadError("invalid", "A árvore de peças ainda não chegou do aparelho. Tente de novo em alguns segundos.");
  const before = viewOf(p), r = applyViewOps(before, ops, tree);
  if (r.errors.length && !r.done.length) throw new NomadError("invalid", r.errors.join(" "));
  const hist = { past: [...((p.history?.past ?? []) as unknown[]), before].slice(-HISTORY), future: [] };
  const rev = await writeView(db, p, r.view, hist);
  await audit(db, by, "spatial.edit", "ok", p.title, r.done.join("; ").slice(0, 300));
  return { revision: rev, done: r.done, errors: r.errors, state: describeView(r.view, tree), screen: await waitScreen(db, p.id, rev, waitMs) };
}
/** Undo, redo, or back to the original assembly (which can itself be undone). */
export async function sceneHistory(db: Db, action: "undo" | "redo" | "reset", by: string, waitMs = 8000) {
  const p = await currentPresentation(db); need(p);
  const past = [...((p.history?.past ?? []) as SceneView[])], future = [...((p.history?.future ?? []) as SceneView[])], cur = viewOf(p);
  let next: SceneView;
  if (action === "undo") { if (!past.length) return { ok: false, result: "Nada para desfazer." }; next = past.pop()!; future.push(cur); }
  else if (action === "redo") { if (!future.length) return { ok: false, result: "Nada para refazer." }; next = future.pop()!; past.push(cur); }
  else { next = emptyView(); past.push(cur); future.length = 0; }
  const rev = await writeView(db, p, next, { past: past.slice(-HISTORY), future: future.slice(-HISTORY) });
  await audit(db, by, "spatial.history", "ok", p.title, action);
  return { ok: true, revision: rev, state: describeView(next, treeOf(p)), screen: await waitScreen(db, p.id, rev, waitMs) };
}
/** Waits for the narrating device to say it shows this revision, with what it measured on screen. */
export async function waitScreen(db: Db, id: string, rev: number, ms: number) {
  const end = Date.now() + ms;
  for (;;) {
    const [r] = await db.select({ ack: spatialPresentations.viewAck }).from(spatialPresentations).where(eq(spatialPresentations.id, id));
    if (!r) return { confirmed: false, note: "A mesa foi fechada." };
    if (r.ack && r.ack.rev >= rev) return { confirmed: true, ...r.ack.report };
    if (Date.now() >= end) return { confirmed: false, note: "Nenhum aparelho confirmou ainda (a mesa 3D está aberta? o aparelho pode estar lento). O estado foi salvo e aparece quando abrir." };
    await new Promise((res) => setTimeout(res, 200));
  }
}
/** A device confirms what it shows (the narrating one, or any if none narrates). */
export async function ackScene(db: Db, id: string, device: string, rev: number, report: Record<string, unknown>) {
  const [p] = await db.select().from(spatialPresentations).where(eq(spatialPresentations.id, id));
  if (!p || (p.leader && leaderOnline(p) && p.leader !== device) || rev > p.viewRev) return { ok: false };
  await db.update(spatialPresentations).set({ viewAck: { rev, device, at: new Date().toISOString(), report } }).where(eq(spatialPresentations.id, id));
  return { ok: true };
}
/** The tree of a file the device opened (glTF nodes, STEP assembly): kept as the file says, never invented. */
export async function setSceneTree(db: Db, id: string, device: string, tree: ComponentNode[]) {
  const [p] = await db.select().from(spatialPresentations).where(eq(spatialPresentations.id, id));
  if (!p || (p.tree && (p.tree as unknown[]).length) || (p.leader && p.leader !== device)) return { ok: false };
  await db.update(spatialPresentations).set({ tree: tree.slice(0, 2000) }).where(eq(spatialPresentations.id, id));
  return { ok: true };
}
type Ask = { id: string; q: Record<string, unknown>; answer: Record<string, unknown> | null; at: string };
/** A measurement is made by the device that has the geometry (exact mesh positions in the file's units). */
export async function measureScene(db: Db, q: Record<string, unknown>, waitMs = 8000) {
  const p = await currentPresentation(db); need(p);
  const ask: Ask = { id: crypto.randomUUID(), q, answer: null, at: new Date().toISOString() };
  const asks = [...((p.asks ?? []) as Ask[]).filter((a) => Date.now() - Date.parse(a.at) < 60_000), ask].slice(-10);
  await db.update(spatialPresentations).set({ asks, updatedAt: new Date() }).where(eq(spatialPresentations.id, p.id));
  const end = Date.now() + waitMs;
  for (;;) {
    const [r] = await db.select({ asks: spatialPresentations.asks }).from(spatialPresentations).where(eq(spatialPresentations.id, p.id));
    const a = ((r?.asks ?? []) as Ask[]).find((x) => x.id === ask.id);
    if (a?.answer) return a.answer;
    if (!r || Date.now() >= end) return { ok: false, note: "Nenhum aparelho com a mesa aberta respondeu à medição." };
    await new Promise((res) => setTimeout(res, 200));
  }
}
export async function answerMeasure(db: Db, id: string, ask: string, answer: Record<string, unknown>) {
  const [p] = await db.select().from(spatialPresentations).where(eq(spatialPresentations.id, id)); if (!p) return { ok: false };
  const asks = ((p.asks ?? []) as Ask[]).map((a) => (a.id === ask && !a.answer ? { ...a, answer } : a));
  await db.update(spatialPresentations).set({ asks }).where(eq(spatialPresentations.id, id));
  return { ok: true };
}
