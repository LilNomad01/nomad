import { events, settings } from "@nomad/database";
import { eq } from "drizzle-orm";
import { db, guard, limiter, user } from "../../../../lib/server";
export const dynamic = "force-dynamic";

/**
 * ElevenLabs text-to-speech. The key lives only in the server environment (ELEVENLABS_API_KEY);
 * the browser never sees it. Without a key the client falls back to the system voice.
 */
export async function POST(req: Request) {
  const denied = await guard(req);
  if (denied) return denied;
  const key = process.env.ELEVENLABS_API_KEY;
  if (!key) return Response.json({ error: "Voz da ElevenLabs não configurada." }, { status: 503 });
  const me = await user();
  try { limiter.check(`voice:${me?.id}`); } catch { return Response.json({ error: "Muitas falas seguidas." }, { status: 429 }); }
  const { text, voice: tryVoice, align } = (await req.json().catch(() => ({}))) as { text?: string; voice?: string; align?: boolean };
  const clean = String(text ?? "").trim().slice(0, 2500);
  if (!clean) return Response.json({ error: "Nada para falar." }, { status: 400 });
  // the voice picked in Settings → Voz wins; then the env; then the original choice
  // a voice being tried in Settings (short sample) overrides the saved one for this sentence only
  const picked = tryVoice && /^[A-Za-z0-9]{10,40}$/.test(tryVoice) ? tryVoice : await chosenVoice();
  const voice = picked || process.env.ELEVENLABS_VOICE_ID || "DYpTnojhyMHD94FH6bmF";
  // a voice ElevenLabs makes itself ("premade") works on every plan, including the free one
  const spare = process.env.ELEVENLABS_FALLBACK_VOICE_ID || "cjVigY5qzO86Huf0OWal";
  // a 3D presentation asks for the timing of each character (same voice, same credits), so the screen follows the words
  const speak = (id: string) => fetch(align
    ? `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(id)}/with-timestamps?output_format=mp3_44100_64`
    : `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(id)}/stream?output_format=mp3_44100_64&optimize_streaming_latency=3`, {
    method: "POST", signal: AbortSignal.timeout(30_000),
    headers: { "xi-api-key": key, "content-type": "application/json", accept: align ? "application/json" : "audio/mpeg" },
    body: JSON.stringify({ text: clean, model_id: process.env.ELEVENLABS_MODEL || "eleven_flash_v2_5", language_code: "pt", voice_settings: { stability: 0.45, similarity_boost: 0.8, style: 0.15, speed: 1.05 } }),
  }).catch(() => null);
  // after a 402 the chosen voice is skipped for a while, so each sentence does not pay for a refused try first
  const g = globalThis as { nomadVoiceRefusedAt?: number };
  const skip = !picked && voice !== spare && Date.now() - (g.nomadVoiceRefusedAt ?? 0) < 30 * 60_000;
  let res = await speak(skip ? spare : voice), note = skip ? "voz reserva da ElevenLabs: o plano gratuito não libera a voz escolhida pela API" : "";
  let detail = res && !res.ok ? await res.text().catch(() => "") : "";
  // 402 for a library voice = the plan does not allow it through the API: same ElevenLabs, with one of its own voices
  if (!skip && res?.status === 402 && !/quota/i.test(detail) && voice !== spare) {
    g.nomadVoiceRefusedAt = Date.now();
    res = await speak(spare);
    detail = res && !res.ok ? await res.text().catch(() => "") : "";
    if (res?.ok) note = "voz reserva da ElevenLabs: o plano gratuito não libera a voz escolhida pela API";
  }
  if (!res?.ok || !res.body) {
    // say why, in plain words, so the app never swaps to a worse voice without telling you
    const why = !res ? "sem conexão com a ElevenLabs" : res.status === 401 && !/quota/i.test(detail) ? "a ElevenLabs recusou a chave (inválida ou sem permissão de texto para fala)"
      : /quota|credits|character_limit/i.test(detail) || res.status === 429 ? "os créditos do mês da sua conta ElevenLabs acabaram (plano gratuito: 10 mil caracteres por mês)"
      : res.status === 402 ? "o plano da ElevenLabs não libera essa voz pela API" : res.status === 422 ? "a ElevenLabs recusou o texto ou a voz escolhida" : `ElevenLabs respondeu ${res.status}`;
    const g2 = globalThis as { nomadVoiceErrAt?: number };
    if (Date.now() - (g2.nomadVoiceErrAt ?? 0) > 10 * 60_000) { g2.nomadVoiceErrAt = Date.now(); await db().insert(events).values({ type: "voice.error", actor: "engine", payload: { error: why, status: res?.status ?? null } }).catch(() => {}); }
    return Response.json({ error: why }, { status: 502 });
  }
  if (align) {
    const j = (await res.json().catch(() => null)) as { audio_base64?: string; alignment?: { characters?: string[]; character_start_times_seconds?: number[] } } | null;
    if (!j?.audio_base64) return Response.json({ error: "A ElevenLabs não devolveu o áudio com os tempos." }, { status: 502 });
    return Response.json({ audio: j.audio_base64, alignment: { chars: j.alignment?.characters ?? [], starts: j.alignment?.character_start_times_seconds ?? [] }, note: note || undefined },
      { headers: { "cache-control": "no-store" } });
  }
  return new Response(res.body, { headers: { "content-type": "audio/mpeg", "cache-control": "no-store", ...(note ? { "x-voice-note": encodeURIComponent(note) } : {}) } });
}

/** Settings → Voz: cached 60 s so each sentence does not pay a query. */
async function chosenVoice(): Promise<string> {
  const g = globalThis as { nomadVoicePick?: { at: number; id: string } };
  if (g.nomadVoicePick && Date.now() - g.nomadVoicePick.at < 60_000) return g.nomadVoicePick.id;
  const [row] = await db().select().from(settings).where(eq(settings.key, "voice")).catch(() => []);
  const id = String((row?.value as any)?.id ?? "");
  g.nomadVoicePick = { at: Date.now(), id };
  return id;
}
