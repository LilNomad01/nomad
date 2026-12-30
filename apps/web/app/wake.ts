/**
 * Wake word and self-echo, for the open microphone of a conversation.
 *
 * Adapted from OpenUltron (src/ultron/ultron_desktop.py: _WAKE_PREFIX/_WAKE_ANY, is_echo, the follow-up window),
 * Copyright 2026 Nitish, itself derived from OpenJarvis (Stanford Hazy Research / Scaling Intelligence Lab);
 * Apache License 2.0 — see THIRD_PARTY_NOTICES.md. Rewritten here for the browser's speech recognizer and Portuguese.
 *
 * The idea kept from it: right after the NOMAD speaks (or after a command) the line stays open for a short
 * follow-up without the name; after that, only a sentence with "NOMAD" in it wakes it, so a TV, another person in
 * the room or the NOMAD's own voice do not become commands.
 */

const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9% ]/g, " ").replace(/\s+/g, " ").trim();

// how browsers' speech recognizers have written "NOMAD" in Portuguese; grow this list from what it actually hears
const NAME = "(nomad|nomade|nomads|nomadi|nomedi|no mad|no made|no made|no medi|nomed|nomar|lomad|nomat)";
const PREFIX = new RegExp(`^((ei|oi|ok|ola|e ai|alo|fala) )?${NAME}( por favor)? ?`);
const ANY = new RegExp(`(^| )${NAME}( |$)`);

/**
 * Takes the name (and a greeting before it) off the start of what was heard, keeping the rest exactly as said.
 * Matched on a per-letter copy without accents, so the cut lands at the same place in the original.
 */
const LEAD = new RegExp(`^[^a-z0-9]*((ei|oi|ok|ola|e ai|alo|fala)[^a-z0-9]+)?${NAME}([^a-z0-9]+por favor)?(?=[^a-z0-9]|$)[^a-z0-9]*`);
const TAIL = new RegExp(`[^a-z0-9]+${NAME}[^a-z0-9]*$`);
export function stripName(heard: string): string {
  const chars = [...heard], base = chars.map((c) => c.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().slice(0, 1) || " ").join("");
  const m = base.match(LEAD), from = m ? m[0].length : 0;
  // "abre o Spotify, NOMAD": the name at the end goes too
  const tail = base.slice(from).match(TAIL), to = tail ? chars.length - tail[0].length : chars.length;
  return chars.slice(from, Math.max(from, to)).join("").trim();
}
/** How long the line stays open without the name after the NOMAD answered or did something. */
export const FOLLOW_MS = 20_000;

export type Gate = { take: boolean; text: string; woke: boolean; why?: string };

/**
 * Decides one sentence heard on the open line. `required`: the owner turned the wake word on; `followUntil`: the
 * end of the follow-up window (no name needed before it).
 */
export function wakeGate(heard: string, o: { required: boolean; followUntil: number; now: number }): Gate {
  const t = norm(heard);
  const woke = ANY.test(t);
  // "NOMAD, isola a peça" → "isola a peça"; "isola a peça, NOMAD" keeps the words around the name
  const text = woke ? stripName(heard) : heard.trim();
  if (!o.required) return { take: true, text, woke };
  if (woke) return { take: true, text, woke: true };
  if (o.now < o.followUntil) return { take: true, text: heard.trim(), woke: false };
  return { take: false, text: "", woke: false, why: "sem a palavra NOMAD fora da conversa" };
}

const words = (s: string) => norm(s).split(" ").filter((w) => w.length > 2);
/**
 * The microphone caught the NOMAD's own words (OpenUltron's rule): at least 2 real words and 70% of them among what
 * it said in the last seconds. Catches a tail with a word changed by the recognizer, which an exact match misses.
 */
export function isEcho(heard: string, said: string[]): boolean {
  const w = words(heard), spoken = new Set(words(said.join(" ")));
  return w.length >= 2 && w.filter((x) => spoken.has(x)).length >= 0.7 * w.length;
}
