/**
 * Hands-free lab: what the owner says becomes a command on the spot (or goes to the brain), and the one camera of the
 * app is shared (gestures and call) and closes only when the last user lets it go.
 */
import { afterEach, describe, expect, it } from "vitest";
import { CURRENT, parseLocal } from "../apps/web/app/lab/commands";
import { desktopIntent } from "../apps/web/app/desktop-intent";
import { isEcho, wakeGate } from "../apps/web/app/wake";
import { acquireCamera, cameraOpen } from "../apps/web/app/camera";

describe("comandos falados no laboratório", () => {
  it("entende as frases do dia a dia, com o nome do NOMAD e interjeições na frente", () => {
    expect(parseLocal("NOMAD, isola o mecanismo interno.")).toEqual({ action: "isolate", part: "mecanismo interno" });
    expect(parseLocal("Deixa a carcaça com 15% de opacidade.")).toEqual({ action: "opacity", part: "carcaca", value: 0.15 });
    expect(parseLocal("deixa a carcaça com 15 por cento de opacidade")).toEqual({ action: "opacity", part: "carcaca", value: 0.15 });
    expect(parseLocal("opacidade do bloco em 30%")).toEqual({ action: "opacity", part: "bloco", value: 0.3 });
    expect(parseLocal("Explode um pouco mais.")).toEqual({ action: "explode", delta: 0.3 });
    expect(parseLocal("junta um pouco")).toEqual({ action: "explode", delta: -0.3 });
    expect(parseLocal("Remonta tudo.")).toEqual({ action: "restore" });
    expect(parseLocal("Espera, isola a âncora.")).toEqual({ action: "isolate", part: "ancora" });
    expect(parseLocal("Deixa só as pontes visíveis.")).toEqual({ action: "isolate", part: "pontes" });
    expect(parseLocal("Liga o mecanismo.")).toEqual({ action: "mechanism", value: 1 });
    expect(parseLocal("Me explica essa engrenagem.")).toEqual({ action: "explain", part: "engrenagem" });
  });
  it("frases de apontar: essa peça, o restante, esse objeto (resolvidas pela peça em foco no laboratório)", () => {
    expect(parseLocal("NOMAD, exploda esse objeto.")).toEqual({ action: "explode", value: 1 });
    expect(parseLocal("Isole essa peça.")).toEqual({ action: "isolate", part: CURRENT });
    expect(parseLocal("Deixe o restante transparente.")).toEqual({ action: "opacity", all: true, except: [CURRENT], value: 0.18 });
    expect(parseLocal("deixa o resto a 20%")).toEqual({ action: "opacity", all: true, except: [CURRENT], value: 0.2 });
    expect(parseLocal("Remonte o objeto.")).toEqual({ action: "restore" });
    expect(parseLocal("Explique como esse motor funciona.")).toBeNull(); // the GPT explains, with the real scene
  });
  it("o que não é um comando simples fica para o GPT", () => {
    expect(parseLocal("Deixa o balanço e a âncora em destaque com o resto a 20%.")?.action).not.toBe("isolate");
    expect(parseLocal("por que o relógio atrasa no frio?")).toBeNull();
    expect(parseLocal("compara com o turbo")).toBeNull();
  });
});

describe("uma câmera só para o app inteiro", () => {
  const made: { stopped: boolean }[] = [];
  afterEach(() => { made.length = 0; });
  const fake = () => {
    Object.defineProperty(globalThis, "navigator", { configurable: true, value: { mediaDevices: { getUserMedia: async () => {
      const t = { stopped: false, readyState: "live", stop() { t.stopped = true; t.readyState = "ended"; } }; made.push(t);
      return { getTracks: () => [t], getVideoTracks: () => [t] };
    } } } });
  };
  it("gestos e ligação usam a mesma captura, que fecha quando o último solta", async () => {
    fake();
    const a = await acquireCamera({ facingMode: "user", width: 640, height: 480 });
    const b = await acquireCamera({ facingMode: "user" });
    expect(made).toHaveLength(1); expect(a.stream).toBe(b.stream);
    a.release(); expect(made[0]!.stopped).toBe(false); expect(cameraOpen()).toBe(true);
    b.release(); expect(made[0]!.stopped).toBe(true); expect(cameraOpen()).toBe(false);
    b.release(); expect(made).toHaveLength(1); // releasing twice changes nothing
  });
  it("trocar de lado fecha a câmera anterior antes de abrir a outra", async () => {
    fake();
    const a = await acquireCamera({ facingMode: "user" });
    const b = await acquireCamera({ facingMode: "environment" });
    expect(made).toHaveLength(2); expect(made[0]!.stopped).toBe(true);
    a.release(); b.release(); expect(made[1]!.stopped).toBe(true);
  });
});

describe("palavra de ativação e eco", () => {
  const off = { required: true, followUntil: 0, now: 1 };
  it("fora da conversa só passa com NOMAD; o nome sai do comando", () => {
    expect(wakeGate("NOMAD, isola o mecanismo interno.", off)).toMatchObject({ take: true, woke: true, text: "isola o mecanismo interno." });
    expect(wakeGate("ei nômade explode", off)).toMatchObject({ take: true, text: "explode" });
    expect(wakeGate("isola o bloco", off).take).toBe(false);
    expect(wakeGate("o nomadismo digital cresce", off).take).toBe(false);
    expect(wakeGate("NOMAD", off)).toMatchObject({ take: true, text: "" });
    // the cut keeps every word of the order, whatever comes after the name
    expect(wakeGate("NOMAD, mostra tudo.", off).text).toBe("mostra tudo.");
    expect(wakeGate("Nomad por favor, mostra tudo", off).text).toBe("mostra tudo");
    expect(wakeGate("abre o Spotify, NOMAD", off).text).toBe("abre o Spotify");
  });
  it("logo depois de uma resposta não precisa do nome; desligada, tudo passa", () => {
    expect(wakeGate("isola o bloco", { required: true, followUntil: 10, now: 5 }).take).toBe(true);
    expect(wakeGate("isola o bloco", { required: false, followUntil: 0, now: 5 }).take).toBe(true);
  });
  it("a própria voz do NOMAD captada pelo microfone não é o dono", () => {
    expect(isEcho("essa é a roda de escape no arquivo", ["Essa é a Roda de escape. No arquivo ela mede 4,9 mm"])).toBe(true);
    expect(isEcho("isola a âncora", ["Essa é a Roda de escape."])).toBe(false);
  });
});

describe("ordens para o Mac e o app", () => {
  it("as frases do dia a dia viram ações do executor (com as regras dele) ou navegação", () => {
    expect(desktopIntent("Abra o Spotify.")).toMatchObject({ kind: "mac", input: { action: "app_open", app: "Spotify" } });
    expect(desktopIntent("Coloque uma música.")).toMatchObject({ kind: "mac", input: { action: "media", media: "play" } });
    expect(desktopIntent("Abra meu projeto nomad.")).toMatchObject({ kind: "mac", input: { action: "project_open", project: "nomad" } });
    expect(desktopIntent("Mostre minha agenda.")).toMatchObject({ kind: "mac", input: { action: "app_open", app: "Calendar" } });
    expect(desktopIntent("Abra o Laboratório 3D.")).toMatchObject({ kind: "view", view: "Laboratório 3D" });
    expect(desktopIntent("Analise minha tela.")).toBeNull(); // the GPT does it (screen capture asks each time)
    expect(desktopIntent("abre o terminal")).toBeNull(); // no terminal by voice
    // the owner's tests: Calculadora, Safari, Spotify, volume, interrupt
    expect(desktopIntent("Abra a calculadora")).toMatchObject({ kind: "mac", input: { action: "app_open", app: "Calculator" } });
    expect(desktopIntent("NOMAD, abre o Safari.")).toMatchObject({ kind: "mac", input: { action: "app_open", app: "Safari" } });
    expect(desktopIntent("abre o spotify")).toMatchObject({ kind: "mac", input: { action: "app_open", app: "Spotify" } });
    expect(desktopIntent("coloca o volume em 30")).toMatchObject({ kind: "mac", input: { action: "volume_set", level: 30 } });
    expect(desktopIntent("volume no cinquenta por cento")).toMatchObject({ kind: "mac", input: { action: "volume_set", level: 50 } });
    expect(desktopIntent("aumenta o volume")).toMatchObject({ kind: "mac", input: { action: "volume_set", change: 10 } });
    expect(desktopIntent("abaixa o som um pouco")).toMatchObject({ kind: "mac", input: { action: "volume_set", change: -10 } });
    expect(desktopIntent("silencia o som")).toMatchObject({ kind: "mac", input: { action: "volume_set", mute: true } });
    expect(desktopIntent("para tudo")).toMatchObject({ kind: "stop" });
    expect(desktopIntent("cancela a operação")).toMatchObject({ kind: "stop" });
    expect(desktopIntent("interrompe o que você está fazendo")).toMatchObject({ kind: "stop" });
    expect(desktopIntent("para a música")).toMatchObject({ kind: "mac", input: { action: "media", media: "pause" } }); // not a stop
    expect(desktopIntent("para")).toBeNull(); // too short to stop anything by itself
    expect(desktopIntent("abre o safari e procura voos para lisboa")).toBeNull(); // a task for the GPT
    // inside the Calculator, by the Pilot: the expected display is computed here and checked on the Mac
    expect(desktopIntent("calcula 10 vezes 5 na calculadora")).toMatchObject({ kind: "pilot", input: { app: "Calculator", steps: [{ do: "open" }, { do: "press", keys: "escape" }, { do: "type", text: "10*5=" }, { do: "read", expect: "50" }] } });
    expect(desktopIntent("quanto é 12 mais 30")).toMatchObject({ kind: "pilot", input: { steps: expect.arrayContaining([{ do: "read", expect: "42" }]) } });
  });
});
