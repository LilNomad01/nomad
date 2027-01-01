// Leave five-minute Neon auto-suspend a chance to kick in when a console is left open.
export const CONSOLE_IDLE_MS = 60_000;
export function shouldFollowConsole(hidden: boolean, busy: boolean, lastActivity: number, now: number) {
  return !hidden && (busy || now - lastActivity < CONSOLE_IDLE_MS);
}
