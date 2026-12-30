/** Work that must not delay the reply. On Vercel: waitUntil from the request context; elsewhere: it just runs on. */
export function afterResponse(p: Promise<unknown>) {
  const ctx = (globalThis as { [k: symbol]: { get?: () => { waitUntil?: (p: Promise<unknown>) => void } } | undefined })[Symbol.for("@vercel/request-context")]?.get?.();
  if (ctx?.waitUntil) ctx.waitUntil(p.catch(() => null)); else void p.catch(() => null);
}

