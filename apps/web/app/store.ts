/**
 * Browser storage that is never touched on the server: during server rendering `window` is missing, and Node's own
 * experimental localStorage would print a warning on every page. Small per-viewer preferences only.
 */
const ls = () => (typeof window === "undefined" ? null : (() => { try { return window.localStorage; } catch { return null; } })());
export const lsGet = (k: string) => { try { return ls()?.getItem(k) ?? null; } catch { return null; } };
export const lsSet = (k: string, v: string) => { try { ls()?.setItem(k, v); } catch {} };
export const lsDel = (k: string) => { try { ls()?.removeItem(k); } catch {} };
