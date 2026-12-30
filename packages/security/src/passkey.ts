import { and, eq, gt, lt } from "drizzle-orm";
import { generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse } from "@simplewebauthn/server";
import { passkeys, sessions, users, webauthnChallenges, type Db } from "@nomad/database";
import { NomadError } from "@nomad/shared";
import { audit, newSecret, sha256, verifyPassword } from "./index";

/**
 * Passkeys: Touch ID / Face ID / Windows Hello unlock a private key kept by the device (or iCloud Keychain).
 * The server stores only the public key; a session exists only after the signature checks out. Stronger than the
 * camera check, and phishing-proof: the key works only on this site's address.
 */
export type Site = { rpId: string; origin: string };
const TTL = 5 * 60_000;
const b64 = (u: Uint8Array) => Buffer.from(u).toString("base64url");

async function saveChallenge(db: Db, challenge: string, kind: "register" | "login", userId: string | null) {
  await db.delete(webauthnChallenges).where(lt(webauthnChallenges.expiresAt, new Date()));
  await db.insert(webauthnChallenges).values({ challenge, kind, userId, expiresAt: new Date(Date.now() + TTL) });
}
/** A challenge is good once: it is deleted on use, so a captured answer cannot be replayed. */
async function takeChallenge(db: Db, challenge: string, kind: "register" | "login") {
  const [row] = await db.delete(webauthnChallenges).where(and(eq(webauthnChallenges.challenge, challenge), eq(webauthnChallenges.kind, kind), gt(webauthnChallenges.expiresAt, new Date()))).returning();
  if (!row) throw new NomadError("unauthorized", "Pedido expirado. Tente de novo.");
  return row;
}
const challengeOf = (response: any) => {
  try { return JSON.parse(Buffer.from(String(response?.response?.clientDataJSON ?? ""), "base64url").toString("utf8")).challenge as string; } catch { return ""; }
};

/** Adding a passkey needs the password again, like the face: an open session alone is not enough. */
export async function passkeyRegisterOptions(db: Db, site: Site, userId: string, password: string) {
  const [user] = await db.select().from(users).where(eq(users.id, userId));
  if (!user || !(await verifyPassword(password, user.passwordHash))) throw new NomadError("unauthorized", "Senha incorreta.");
  const mine = await db.select().from(passkeys).where(eq(passkeys.userId, userId));
  const options = await generateRegistrationOptions({
    rpName: "N.O.M.A.D.", rpID: site.rpId, userName: user.email, userID: new TextEncoder().encode(user.id),
    attestationType: "none", excludeCredentials: mine.map((p) => ({ id: p.credentialId, transports: p.transports as any })),
    authenticatorSelection: { residentKey: "required", userVerification: "required" },
  });
  await saveChallenge(db, options.challenge, "register", userId);
  return options;
}

export async function passkeyRegister(db: Db, site: Site, userId: string, response: any, name: string) {
  const ch = await takeChallenge(db, challengeOf(response), "register");
  if (ch.userId !== userId) throw new NomadError("unauthorized", "Pedido de outro usuário.");
  const v = await verifyRegistrationResponse({ response, expectedChallenge: ch.challenge, expectedOrigin: site.origin, expectedRPID: site.rpId, requireUserVerification: true });
  if (!v.verified || !v.registrationInfo) throw new NomadError("unauthorized", "O aparelho não confirmou a passkey.");
  const c = v.registrationInfo.credential;
  await db.insert(passkeys).values({ userId, credentialId: c.id, publicKey: b64(c.publicKey), counter: c.counter, transports: c.transports ?? [], name: name.slice(0, 60) || "Passkey" });
  const [user] = await db.select().from(users).where(eq(users.id, userId));
  await audit(db, user?.email ?? "owner", "passkey.add", "ok", "", name.slice(0, 60));
  return { ok: true };
}

export async function passkeyLoginOptions(db: Db, site: Site) {
  const options = await generateAuthenticationOptions({ rpID: site.rpId, userVerification: "required", allowCredentials: [] });
  await saveChallenge(db, options.challenge, "login", null);
  return options;
}

/** Returns a session token only after the device's signature verifies against the stored public key. */
export async function passkeyLogin(db: Db, site: Site, response: any) {
  const ch = await takeChallenge(db, challengeOf(response), "login");
  const [pk] = await db.select().from(passkeys).where(eq(passkeys.credentialId, String(response?.id ?? "")));
  if (!pk) { await audit(db, "desconhecido", "passkey.login", "denied", "", "passkey não cadastrada"); throw new NomadError("unauthorized", "Esta passkey não está cadastrada no NOMAD."); }
  const v = await verifyAuthenticationResponse({
    response, expectedChallenge: ch.challenge, expectedOrigin: site.origin, expectedRPID: site.rpId, requireUserVerification: true,
    credential: { id: pk.credentialId, publicKey: new Uint8Array(Buffer.from(pk.publicKey, "base64url")), counter: pk.counter, transports: pk.transports as any },
  });
  const [user] = await db.select().from(users).where(eq(users.id, pk.userId));
  if (!v.verified || !user) { await audit(db, user?.email ?? "desconhecido", "passkey.login", "denied", "", "assinatura inválida"); throw new NomadError("unauthorized", "A passkey não foi confirmada."); }
  await db.update(passkeys).set({ counter: v.authenticationInfo.newCounter, lastUsedAt: new Date() }).where(eq(passkeys.id, pk.id));
  const token = newSecret("ses");
  await db.insert(sessions).values({ tokenHash: sha256(token), userId: user.id, expiresAt: new Date(Date.now() + 864e5) });
  await audit(db, user.email, "passkey.login", "ok", "", pk.name);
  return token;
}

export async function listPasskeys(db: Db, userId: string) {
  return db.select({ id: passkeys.id, name: passkeys.name, createdAt: passkeys.createdAt, lastUsedAt: passkeys.lastUsedAt }).from(passkeys).where(eq(passkeys.userId, userId));
}
export async function removePasskey(db: Db, userId: string, id: string) {
  await db.delete(passkeys).where(and(eq(passkeys.id, id), eq(passkeys.userId, userId)));
}
export async function hasPasskeys(db: Db) {
  return (await db.select({ id: passkeys.id }).from(passkeys).limit(1)).length > 0;
}
