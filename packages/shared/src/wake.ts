import { createHash, timingSafeEqual } from "node:crypto";

/** The engine and the web app share DATABASE_URL already; the wake signal is keyed on it, so no new secret exists. */
export function wakeKey(databaseUrl = process.env.DATABASE_URL ?? "") {
  return databaseUrl ? createHash("sha256").update(`nomad-wake:${databaseUrl}`).digest("hex") : "";
}
export function wakeKeyOk(given: string | null) {
  const want = wakeKey();
  if (!want || !given || given.length !== want.length) return false;
  return timingSafeEqual(Buffer.from(given), Buffer.from(want));
}
