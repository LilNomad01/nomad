import { cookies } from "next/headers";
import { login, logout } from "@nomad/security";
import { COOKIE, db, failure, limiter, sameOrigin } from "../../../lib/server";

export async function POST(req: Request) {
  if (!sameOrigin(req)) return Response.json({ error: "Origem inválida." }, { status: 403 });
  try {
    const { email, password } = await req.json();
    limiter.check(`login:${String(email).toLowerCase()}`);
    const token = await login(db(), String(email), String(password));
    (await cookies()).set(COOKIE, token, { httpOnly: true, sameSite: "strict", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 7 * 86400 });
    return Response.json({ ok: true });
  } catch (e) { return failure(e); }
}
export async function DELETE(req: Request) {
  if (!sameOrigin(req)) return new Response(null, { status: 403 });
  const jar = await cookies();
  const t = jar.get(COOKIE)?.value;
  if (t) await logout(db(), t);
  jar.delete(COOKIE);
  return Response.json({ ok: true });
}
