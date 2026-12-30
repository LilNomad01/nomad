import { settings } from "@nomad/database";
import { eq } from "drizzle-orm";
import { db, guard } from "../../../../lib/server";
export const dynamic = "force-dynamic";

/**
 * The voices the app's own ElevenLabs key can use, for Settings → Voz.
 * "premade" (made by ElevenLabs) and the account's own voices speak on every plan; a library voice
 * ("professional", shared by someone else) needs a paid plan through the API, so it is listed as such.
 */
export async function GET(req: Request) {
  const denied = await guard(req);
  if (denied) return denied;
  const key = process.env.ELEVENLABS_API_KEY;
  if (!key) return Response.json({ configured: false, voices: [], chosen: null });
  const [res, sub, row] = await Promise.all([
    fetch("https://api.elevenlabs.io/v1/voices", { headers: { "xi-api-key": key }, signal: AbortSignal.timeout(10_000) }).catch(() => null),
    fetch("https://api.elevenlabs.io/v1/user/subscription", { headers: { "xi-api-key": key }, signal: AbortSignal.timeout(10_000) }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
    db().select().from(settings).where(eq(settings.key, "voice")).then((r) => r[0]).catch(() => undefined),
  ]);
  if (!res?.ok) return Response.json({ configured: true, error: res ? `ElevenLabs respondeu ${res.status}` : "sem conexão com a ElevenLabs", voices: [], chosen: row?.value ?? null }, { status: 502 });
  const data = (await res.json()) as { voices: any[] };
  const free = !sub || /free/i.test(String(sub.tier ?? ""));
  const voices = data.voices.map((v) => {
    const own = ["premade", "cloned", "generated"].includes(v.category);
    return {
      id: v.voice_id as string, name: String(v.name).split(" - ")[0], category: v.category as string,
      gender: v.labels?.gender ?? null, age: v.labels?.age ?? null, accent: v.labels?.accent ?? null,
      style: v.labels?.description ?? v.labels?.descriptive ?? v.labels?.use_case ?? null,
      preview: v.preview_url ?? null,
      // honest: a library voice on the free plan is refused by the API (402), so it cannot be picked here
      usable: own || !free, why: own || !free ? null : "Voz da biblioteca: o plano gratuito não libera pela API",
    };
  }).sort((a, b) => Number(b.usable) - Number(a.usable) || Number(b.gender === "male") - Number(a.gender === "male") || a.name.localeCompare(b.name));
  return Response.json({ configured: true, plan: sub?.tier ?? null, voices, chosen: row?.value ?? null });
}
