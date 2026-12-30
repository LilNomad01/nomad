import { revalidateTag } from "next/cache";
/** Expires the engine's wake stamp: a resting Mac engine notices within seconds. */
export function ringWake() { try { revalidateTag("nomad-wake", { expire: 0 }); } catch { /* outside a request: nothing to expire */ } }
