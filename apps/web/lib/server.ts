import "server-only";
import { cookies } from "next/headers";
import { connect, type Connection } from "@nomad/database";
import { MemoryService } from "@nomad/memory";
import { RateLimiter, sessionUser } from "@nomad/security";

const g = globalThis as unknown as { nomadDb?: Connection; nomadLimiter?: RateLimiter };
export const db = () => (g.nomadDb ??= connect()).db;
export const limiter = (g.nomadLimiter ??= new RateLimiter(30));
export const memory = () => new MemoryService(db());

export const COOKIE = "nomad_session";
export const user = async () => sessionUser(db(), (await cookies()).get(COOKIE)?.value);

export function sameOrigin(req: Request) {
  const origin = req.headers.get("origin");
  return !origin || new URL(origin).host === req.headers.get("host");
}
export async function guard(req: Request) {
  if (req.method !== "GET" && !sameOrigin(req)) return Response.json({ error: "Origem inválida." }, { status: 403 });
  if (!(await user())) return Response.json({ error: "Sessão expirada. Entre novamente." }, { status: 401 });
  return null;
}
export const failure = (e: unknown) => {
  const err = e as { name?: string; message: string };
  console.error("[web]", err.message);
  return Response.json({ error: err.name === "NomadError" ? err.message : "Algo falhou no servidor. Veja o log para detalhes." }, { status: 400 });
};
