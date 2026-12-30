import { cookies } from "next/headers";
import { hasPasskeys, listPasskeys, passkeyLogin, passkeyLoginOptions, passkeyRegister, passkeyRegisterOptions, removePasskey, type Site } from "@nomad/security";
import { COOKIE, db, failure, limiter, sameOrigin, user } from "../../../lib/server";
export const dynamic = "force-dynamic";

const cookie = { httpOnly: true, sameSite: "strict" as const, secure: process.env.NODE_ENV === "production", path: "/", maxAge: 86400 };
/** The passkey is bound to the address the browser shows: the same host must sign and verify. */
const site = (req: Request): Site => {
  const host = req.headers.get("x-forwarded-host") ?? new URL(req.url).host;
  const proto = req.headers.get("x-forwarded-proto") ?? new URL(req.url).protocol.replace(":", "");
  return { rpId: host.split(":")[0]!, origin: `${proto}://${host}` };
};

export async function GET() {
  const me = await user();
  return Response.json({ available: await hasPasskeys(db()), mine: me ? await listPasskeys(db(), me.id) : [] });
}

export async function POST(req: Request) {
  if (!sameOrigin(req)) return Response.json({ error: "Origem inválida." }, { status: 403 });
  try {
    const body = await req.json();
    if (body.type === "login-options") { limiter.check("passkey:login"); return Response.json(await passkeyLoginOptions(db(), site(req))); }
    if (body.type === "login") {
      limiter.check("passkey:login");
      // the session cookie exists only after the signature was verified on the server
      const token = await passkeyLogin(db(), site(req), body.response);
      (await cookies()).set(COOKIE, token, cookie);
      return Response.json({ ok: true });
    }
    const me = await user();
    if (!me) return Response.json({ error: "Sessão expirada. Entre novamente." }, { status: 401 });
    limiter.check(`passkey:manage:${me.id}`);
    if (body.type === "register-options") return Response.json(await passkeyRegisterOptions(db(), site(req), me.id, String(body.password ?? "")));
    if (body.type === "register") return Response.json(await passkeyRegister(db(), site(req), me.id, body.response, String(body.name ?? "")));
    if (body.type === "remove") { await removePasskey(db(), me.id, String(body.id)); return Response.json({ ok: true }); }
    return Response.json({ error: "Pedido inválido." }, { status: 400 });
  } catch (e) {
    return failure(e);
  }
}
