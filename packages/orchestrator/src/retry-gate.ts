/** Limit opportunistic outbox checks per live server instance. New events bypass this gate. */
export function createRetryGate(intervalMs: number, now = Date.now) {
  let running = false, last = -Infinity;
  return async (check: () => Promise<number>): Promise<number> => {
    if (running || now() - last < intervalMs) return 0;
    running = true; last = now();
    try { return await check(); }
    catch (error) { last = -Infinity; throw error; }
    finally { running = false; }
  };
}
