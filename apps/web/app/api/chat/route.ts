import { after } from "next/server";
import { ringWake } from "../../../lib/wake";
import { and, desc, eq, gt, ne } from "drizzle-orm";
import { doCloudOrder, followPreparation, interruptDesktop, isPreparing, prepareComputer, pilotView, publish, queueDesktop, queuePilot, waitDesktop } from "@nomad/orchestrator";
import { artifacts, chatMessages, requests } from "@nomad/database";
import { desktopIntent, redact } from "@nomad/shared";
import { db, failure, guard, limiter } from "../../../lib/server";

export const maxDuration = 300;

/** Registers the request. Whoever is the brain (the Mac engine or an authorised agent) picks it up from the queue. */
export async function POST(req: Request) {
  const denied = await guard(req);
  if (denied) return denied;
  try {
    limiter.check("chat");
    const form = await req.formData();
    const message = redact(String(form.get("message") ?? "").trim().slice(0, 20_000));
    const files = form.getAll("files").filter((f): f is File => f instanceof File).slice(0, 4);
    if (!message && !files.length) return Response.json({ error: "Escreva uma mensagem." }, { status: 400 });
    // one id per turn, made by the screen that sent it: a network retry or a double send carries the same id and gets the
    // same request back; saying the same thing again is a new turn with a new id, so it is processed
    const nonce = String(form.get("nonce") ?? "");
    const turnKey = /^[0-9a-f-]{36}$/i.test(nonce) ? `turn:${nonce}` : null;
    if (turnKey) {
      const [same] = await db().select({ id: requests.id }).from(requests).where(eq(requests.idempotencyKey, turnKey)).limit(1);
      if (same) return Response.json({ id: same.id, duplicate: true });
    } else if (message && !files.length) {
      // old screens without a turn id: only a near-instant identical repeat (3 s) is taken as the same click
      const [same] = await db().select({ id: requests.id }).from(requests)
        .where(and(eq(requests.content, message), gt(requests.createdAt, new Date(Date.now() - 3_000)), ne(requests.status, "cancelled"))).limit(1);
      if (same) return Response.json({ id: same.id, duplicate: true });
    }
    // a plain order for the Mac ("abre a calculadora", "aumenta o volume", "para tudo") that reached the server (another
    // screen, an old app, a text from the phone): done here, the same way the app does it, without waiting for the GPT
    const quick = message && !files.length && !form.get("spatial") ? desktopIntent(message) : null;
    if (quick && quick.kind !== "view") return Response.json(await quickMac(quick, message, form.get("voice") === "1" ? "voice" : "app"));
    const projectId = String(form.get("projectId") || "") || null;
    const rows: (typeof artifacts.$inferInsert)[] = [];
    for (const file of files) {
      if (file.size > 3_000_000) return Response.json({ error: `${file.name} passa de 3 MB.` }, { status: 413 });
      const image = /^image\/(png|jpeg|webp|gif)$/.test(file.type);
      if (!image && !(/^text\/|json|csv|markdown/.test(file.type) || /\.(md|txt|csv|json|ts|tsx|js|py|html|css)$/i.test(file.name)))
        return Response.json({ error: `Formato ainda não suportado: ${file.name}. Envie imagem ou arquivo de texto.` }, { status: 415 });
      const content = image ? `data:${file.type};base64,${Buffer.from(await file.arrayBuffer()).toString("base64")}` : (await file.text()).slice(0, 60_000);
      rows.push({ name: file.name.slice(0, 200), mime: file.type || "text/plain", content, size: file.size, createdBy: "user", projectId });
    }
    const attachments = rows.length ? (await db().insert(artifacts).values(rows).returning({ id: artifacts.id })).map((r) => r.id) : [];
    let content = message || "Interprete o que estou mostrando.";
    // "voice" = a turn of a call: the brain answers in one or two spoken sentences, so it comes back faster
    const origin = form.get("voice") === "1" ? "voice" : "user";
    // a sentence cut in two by a pause: if the previous piece is still waiting (nobody took it), the new one replaces it
    // with the whole text, so the brain runs once on the full sentence instead of twice in a queue
    const replaces = String(form.get("replaces") || "");
    const merged = replaces && /^[0-9a-f-]{36}$/i.test(replaces)
      ? (await db().update(requests).set({ status: "cancelled", error: "Juntado à fala seguinte.", updatedAt: new Date() })
          .where(and(eq(requests.id, replaces), eq(requests.status, "pending"))).returning({ id: requests.id, content: requests.content }))[0] : undefined;
    const SPATIAL = /\n\n\[(Apresentação|Laboratório) 3D[\s\S]*$/;
    if (merged) { const prev = merged.content.replace(SPATIAL, "").trim(); content = content.startsWith(prev) ? content : `${prev} ${content}`; }
    // said during a 3D presentation: the brain gets where it is (step, part on screen), the conversation shows only the words
    // (the same for the 3D lab: the model, what is visible, selected, exploded, transparent)
    const spatial = String(form.get("spatial") ?? "").slice(0, 1600);
    const shown = content;
    if (spatial.startsWith("[Apresentação 3D") || spatial.startsWith("[Laboratório 3D")) content = `${content}\n\n${spatial}`;
    const inserted = await db().insert(requests).values({ content, attachments, projectId, origin, idempotencyKey: turnKey, workspace: String(form.get("workspace") || "") || null })
      .onConflictDoNothing({ target: requests.idempotencyKey }).returning({ id: requests.id, createdAt: requests.createdAt });
    // two copies of one turn racing: the loser returns the winner's request
    if (!inserted.length && turnKey) { const [w] = await db().select({ id: requests.id }).from(requests).where(eq(requests.idempotencyKey, turnKey)).limit(1); return Response.json({ id: w?.id, duplicate: true }); }
    const row = inserted[0];
    const line = rows.length ? `${shown}\n\nAnexos: ${rows.map((r) => r.name).join(", ")}` : shown;
    if (merged) await db().update(chatMessages).set({ content: line, requestId: row!.id }).where(eq(chatMessages.requestId, merged.id));
    else await db().insert(chatMessages).values({ role: "user", content: line, requestId: row!.id, channel: origin === "voice" ? "voice" : "app" });
    // tell the cloud coordinator (a dot, if subscribed); the text itself is read through claim_request
    // the screen gets its answer now; the cloud brain is told right after (same function, no wait for its HTTP ack)
    const evt: Record<string, unknown> = { request_id: row!.id, origin, has_attachments: attachments.length > 0, created_at: row!.createdAt.toISOString() };
    // in a call every model step costs seconds: the event already carries what was said and a short context, so the
    // brain can answer in ONE step (answer_request) instead of claim → read → answer
    if (origin === "voice" && !attachments.length) {
      const last = await db().select({ role: chatMessages.role, content: chatMessages.content }).from(chatMessages)
        .where(ne(chatMessages.requestId, row!.id)).orderBy(desc(chatMessages.createdAt)).limit(6).catch(() => []);
      Object.assign(evt, { fast: true, text: content.slice(0, 800), context: last.reverse().map((m) => `${m.role === "user" ? "dono" : "nomad"}: ${m.content.replace(/\s+/g, " ").slice(0, 220)}`) });
    }
    after(async () => { ringWake(); await publish(db(), "nomad.request.created", evt).catch((e) => console.error("[chat] publish", (e as Error).message)); });
    return Response.json({ id: row!.id, merged: !!merged });
  } catch (e) { return failure(e); }
}

/** The Mac order runs at once; the conversation keeps both lines and the real result (or the real refusal). */
async function quickMac(i: Exclude<ReturnType<typeof desktopIntent>, null>, said: string, channel: "voice" | "app") {
  let ok = false, text = "", computer: Record<string, unknown> | undefined;
  if (i.kind === "cloud") {
    // the computer in the cloud, named by him: done here, on the very session he watches; the GPT can go on from it
    try {
      const d = await doCloudOrder(db(), i.order, "chatgpt"), r = d.run;
      ok = d.ok; text = d.text;
      if (r) computer = { session_id: r.session_id, reused: r.reused, ...("url" in r ? { provider: r.provider, url: r.url, title: r.title, ms: r.ms } : {}) };
    } catch (e) {
      if (isPreparing(e) && i.order.op !== "stop") {
        try { text = (await prepareComputer(db(), { url: i.order.op === "video" ? `https://www.youtube.com/results?search_query=${encodeURIComponent(i.order.query)}` : i.order.url, label: i.order.label, by: "chatgpt" })).message; ok = true; after(() => followPreparation(db()).catch((x) => console.error("[chat] preparo", (x as Error).message))); }
        catch (x) { text = `Não consegui preparar o computador na nuvem: ${(x as Error).message.slice(0, 200)}`; }
      } else text = (e as Error).message.slice(0, 300);
    }
  }
  else if (i.kind === "stop") {
    const r = await interruptDesktop(db(), `owner:${channel}`);
    ok = !!r; text = r ? (r.interrupted ? `Interrompi ${r.interrupted === 1 ? "a ação" : `${r.interrupted} ações`} no Mac.` : "Nada estava rodando no Mac.") : "Nenhum Mac pareado.";
  } else if (i.kind === "pilot") {
    const q = await queuePilot(db(), i.input, `owner-${channel === "voice" ? "voice" : "text"}`, null, true);
    if (!q.ok || !("command_id" in q) || !q.command_id) text = q.result ?? "Não foi para o Mac.";
    else { const v = pilotView(await waitDesktop(db(), q.command_id, 40_000)); ok = v.ok; text = ok ? i.say : String(v.result ?? "O Mac ainda não respondeu."); }
  } else if (i.kind === "mac") {
    const q = await queueDesktop(db(), i.input, `owner-${channel === "voice" ? "voice" : "text"}`);
    if (!q.ok || !("command_id" in q) || !q.command_id) text = q.result ?? "Não foi para o Mac.";
    else if (q.status === "approval") text = `Precisa da sua aprovação no painel: ${q.summary}.`;
    else { const r = await waitDesktop(db(), q.command_id, 8000); ok = r?.status === "done"; text = r?.result ?? "O Mac ainda não respondeu."; }
  }
  const at = Date.now();
  await db().insert(chatMessages).values([{ role: "user", content: said, channel, createdAt: new Date(at - 1) }, { role: "nomad", content: text, channel, createdAt: new Date(at) }]);
  return { id: null, local: true, ok, result: text, ...(computer ? { computer } : {}) };
}
