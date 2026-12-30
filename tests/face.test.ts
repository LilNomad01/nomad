import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { users } from "@nomad/database";
import { FACE_ATTEMPTS, FaceDenied, enrollFace, faceEnrolled, faceLogin, hashPassword, judgeFace, removeFaces, sessionUser } from "@nomad/security";
import { freshDb } from "./helpers";

// synthetic vectors: this checks the server rules, not how well a camera recognises anyone
const face = (seed: number) => Array.from({ length: 128 }, (_, i) => Math.sin(i * seed) * 0.1);

let c: Awaited<ReturnType<typeof freshDb>>, userId: string;
beforeAll(async () => {
  c = await freshDb();
  const [dono] = await c.db.insert(users).values({ email: "dono@exemplo.test", passwordHash: await hashPassword("senha-bem-comprida-1") }).returning();
  userId = dono!.id;
});
afterAll(() => c.close());

describe("desbloqueio por rosto", () => {
  it("cadastrar exige a senha", async () => {
    await expect(enrollFace(c.db, userId, "errada", [face(1), face(1), face(1)])).rejects.toThrow("Senha incorreta");
    await expect(enrollFace(c.db, userId, "senha-bem-comprida-1", [[1, 2], [3], [4]])).rejects.toThrow("incompleta");
  });
  it("só entra com o aparelho cadastrado e um rosto parecido", async () => {
    const device = await enrollFace(c.db, userId, "senha-bem-comprida-1", [face(1), face(1), face(1)]);
    await expect(faceLogin(c.db, undefined, face(1))).rejects.toThrow("desativado");
    await expect(faceLogin(c.db, "nmd_face_inventado", face(1))).rejects.toThrow("desativado");
    await expect(faceLogin(c.db, device, face(2))).rejects.toThrow("Identidade não reconhecida");
    expect((await sessionUser(c.db, await faceLogin(c.db, device, face(1))))?.id).toBe(userId);
  });
  it("trava depois de várias tentativas erradas, mesmo com o rosto certo depois", async () => {
    const device = await enrollFace(c.db, userId, "senha-bem-comprida-1", [face(1), face(1), face(1)]);
    for (let i = 0; i < FACE_ATTEMPTS; i++) await expect(faceLogin(c.db, device, face(3))).rejects.toThrow();
    await expect(faceLogin(c.db, device, face(1))).rejects.toThrow("desativado");
    expect(await faceEnrolled(c.db, device)).toBe(false);
  });
  it("detectar um rosto não é reconhecer: cada quadro precisa bater, e o meio-termo é inconclusivo e negado", async () => {
    // shift the owner's vector by a fixed distance d (each coordinate moves by d / sqrt(128))
    const near = (d: number) => face(1).map((v) => v + d / Math.sqrt(128));
    expect(judgeFace([face(1)], [near(0.2), near(0.25), near(0.3)]).verdict).toBe("confirmed");
    expect(judgeFace([face(1)], [face(2), face(3)]).verdict).toBe("not_recognized");
    // one good frame does not carry a stranger's frames
    expect(judgeFace([face(1)], [near(0.1), face(2)]).verdict).not.toBe("confirmed");
    // close but not clearly the owner (bad light, other person who looks alike): denied as inconclusive
    expect(judgeFace([face(1)], [near(0.52), near(0.55)]).verdict).toBe("inconclusive");
    const device = await enrollFace(c.db, userId, "senha-bem-comprida-1", [face(1), face(1), face(1)]);
    const denied = await faceLogin(c.db, device, [near(0.52), near(0.55)]).catch((e) => e);
    expect(denied).toBeInstanceOf(FaceDenied);
    expect(denied.verdict).toBe("inconclusive");
    expect((await sessionUser(c.db, await faceLogin(c.db, device, [near(0.1), near(0.15), near(0.2)])))?.id).toBe(userId);
  });
  it("apagar remove de todos os aparelhos", async () => {
    const device = await enrollFace(c.db, userId, "senha-bem-comprida-1", [face(1), face(1), face(1)]);
    await removeFaces(c.db, userId);
    expect(await faceEnrolled(c.db, device)).toBe(false);
  });
});
