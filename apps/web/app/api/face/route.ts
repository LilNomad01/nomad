import { cookies } from "next/headers";
import { FaceDenied, enrollFace, faceEnrolled, faceLogin, removeFaces } from "@nomad/security";
import { COOKIE, db, failure, limiter, sameOrigin, user } from "../../../lib/server";

const DEVICE = "nomad_face";
const options = { httpOnly: true, sameSite: "strict" as const, secure: process.env.NODE_ENV === "production" };

export async function GET() {
  return Response.json({ enrolled: await faceEnrolled(db(), (await cookies()).get(DEVICE)?.value) });
}
export async function POST(req: Request) {
  if (!sameOrigin(req)) return Response.json({ error: "Origem inválida." }, { status: 403 });
  try {
    const body = await req.json();
    const jar = await cookies();
    if (body.type === "login") {
      limiter.check("face:login");
      try {
        // the session cookie is set only after the server confirmed the identity, never before
        const token = await faceLogin(db(), jar.get(DEVICE)?.value, body.descriptors ?? body.descriptor);
        jar.set(COOKIE, token, { ...options, path: "/", maxAge: 86400 });
        return Response.json({ ok: true, verdict: "confirmed" });
      } catch (e) {
        if (e instanceof FaceDenied) return Response.json({ error: e.message, verdict: e.verdict }, { status: 401 });
        throw e;
      }
    }
    const me = await user();
    if (!me) return Response.json({ error: "Sessão expirada. Entre novamente." }, { status: 401 });
    limiter.check(`face:enroll:${me.id}`);
    jar.set(DEVICE, await enrollFace(db(), me.id, body.password, body.descriptors, jar.get(DEVICE)?.value), { ...options, path: "/api/face", maxAge: 90 * 86400 });
    return Response.json({ ok: true });
  } catch (e) { return failure(e); }
}
export async function DELETE(req: Request) {
  if (!sameOrigin(req)) return new Response(null, { status: 403 });
  const me = await user();
  if (!me) return Response.json({ error: "Sessão expirada. Entre novamente." }, { status: 401 });
  await removeFaces(db(), me.id);
  (await cookies()).set(DEVICE, "", { ...options, path: "/api/face", maxAge: 0 });
  return Response.json({ ok: true });
}
