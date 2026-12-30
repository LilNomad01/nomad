/* screen-relay 0.2.0 viewer, Apache-2.0, Copyright Vercel Labs. Modified by the NOMAD: see scripts/gen-computer-viewer.mjs */
"use strict";
var relayViewer = (() => {
  var __defProp = Object.defineProperty;
  var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
  var __getOwnPropNames = Object.getOwnPropertyNames;
  var __hasOwnProp = Object.prototype.hasOwnProperty;
  var __defNormalProp = (obj, key, value) => key in obj ? __defProp(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value;
  var __export = (target, all) => {
    for (var name in all)
      __defProp(target, name, { get: all[name], enumerable: true });
  };
  var __copyProps = (to, from, except, desc) => {
    if (from && typeof from === "object" || typeof from === "function") {
      for (let key of __getOwnPropNames(from))
        if (!__hasOwnProp.call(to, key) && key !== except)
          __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
    }
    return to;
  };
  var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);
  var __publicField = (obj, key, value) => __defNormalProp(obj, typeof key !== "symbol" ? key + "" : key, value);

  // viewer/main.ts
  var main_exports = {};
  __export(main_exports, {
    capsLock: () => capsLock,
    connect: () => connect,
    replaceAccess: () => replaceAccess,
    reset: () => reset,
    setScale: () => setScale,
    setViewOnly: () => setViewOnly,
    socket: () => socket,
    toggleMeta: () => toggleMeta,
    toggleSharp: () => toggleSharp,
    watchDpr: () => watchDpr
  });

  // src/protocol/errors.ts
  var ERROR_REASONS = {
    invalid_input: { class: "usage", code: "INVALID_ARGUMENT", exitCode: 2 },
    invalid_option: { class: "usage", code: "INVALID_ARGUMENT", exitCode: 2 },
    unknown_command: { class: "usage", code: "INVALID_ARGUMENT", exitCode: 2 },
    missing_input: { class: "missing_input", code: "INVALID_ARGUMENT", exitCode: 2 },
    missing_command: { class: "missing_input", code: "INVALID_ARGUMENT", exitCode: 2 },
    not_found: { class: "not_found", code: "NOT_FOUND", exitCode: 1 },
    not_running: { class: "not_found", code: "NOT_FOUND", exitCode: 1 },
    already_running: { class: "conflict", code: "BUSY", exitCode: 1 },
    port_in_use: { class: "conflict", code: "BUSY", exitCode: 1 },
    busy: { class: "conflict", code: "BUSY", exitCode: 1 },
    control_taken: { class: "conflict", code: "BUSY", exitCode: 1 },
    unreachable: { class: "network", code: "NETWORK_ERROR", exitCode: 1 },
    timeout: { class: "network", code: "TIMEOUT", exitCode: 1 },
    disconnected: { class: "network", code: "DISCONNECTED", exitCode: 1 },
    unauthorized: { class: "permission", code: "UNAUTHORIZED", exitCode: 1 },
    forbidden: { class: "permission", code: "UNAUTHORIZED", exitCode: 1 },
    unsupported_input: { class: "platform", code: "UNSUPPORTED", exitCode: 1 },
    unsupported_platform: { class: "platform", code: "UNSUPPORTED", exitCode: 1 },
    clipboard_unavailable: { class: "platform", code: "UNSUPPORTED", exitCode: 1 },
    audio_unavailable: { class: "platform", code: "UNSUPPORTED", exitCode: 1 },
    missing_dependency: { class: "platform", code: "UNSUPPORTED", exitCode: 1 },
    component_failed: { class: "platform", code: "HTTP_ERROR", exitCode: 1 },
    spawn_failed: { class: "platform", code: "IO_ERROR", exitCode: 1 },
    io_error: { class: "platform", code: "IO_ERROR", exitCode: 1 },
    protocol_error: { class: "platform", code: "PROTOCOL_ERROR", exitCode: 1 },
    invalid_config: { class: "config", code: "CONFIG_ERROR", exitCode: 1 },
    internal: { class: "bug", code: "INTERNAL", exitCode: 1 },
    canceled: { class: "canceled", code: "CANCELED", exitCode: 130 }
  };
  var LEGACY_REASONS = {
    INVALID_ARGUMENT: "invalid_input",
    NOT_FOUND: "not_found",
    BUSY: "busy",
    NETWORK_ERROR: "unreachable",
    TIMEOUT: "timeout",
    DISCONNECTED: "disconnected",
    UNAUTHORIZED: "unauthorized",
    UNSUPPORTED: "unsupported_input",
    HTTP_ERROR: "component_failed",
    IO_ERROR: "io_error",
    PROTOCOL_ERROR: "protocol_error",
    CONFIG_ERROR: "invalid_config",
    INTERNAL: "internal",
    CANCELED: "canceled"
  };
  var RelayError = class extends Error {
    constructor(reason, message, options = {}) {
      super(message);
      __publicField(this, "code");
      __publicField(this, "reason");
      __publicField(this, "class");
      __publicField(this, "exitCode");
      __publicField(this, "hint");
      __publicField(this, "data");
      __publicField(this, "next");
      __publicField(this, "status");
      __publicField(this, "label");
      this.name = "RelayError";
      this.reason = Object.hasOwn(ERROR_REASONS, reason) ? reason : Object.hasOwn(LEGACY_REASONS, reason) ? LEGACY_REASONS[reason] : "internal";
      const definition = ERROR_REASONS[this.reason];
      this.code = definition.code;
      this.class = definition.class;
      this.exitCode = definition.exitCode;
      const details = typeof options === "string" ? { hint: options } : options;
      this.hint = details.hint;
      this.data = details.data;
      this.next = details.next;
      this.label = details.label;
      this.status = details.status ?? "error";
    }
  };

  // src/protocol/index.ts
  var MAGIC = 1314081841;
  var VERSION = 1;
  var HEADER_SIZE = 20;
  var INPUT_SIZE = 16;
  var MAX_BYTES_IN_FLIGHT = 8388608;
  var SUBPROTOCOL = "nsl1";
  var CLOSE_TAKEN = 4001;
  var CLOSE_BUSY = 4003;
  var MESSAGE_TYPES = { frame: 1, ack: 2, input: 3, controlReady: 4, inputResponse: 5, cursor: 6, clipboard: 7, audio: 8, mic: 9, audioState: 10, trackMask: 11 };
  var INPUT_TYPES = { keyDown: 1, keyUp: 2, pointerMove: 3, buttonDown: 4, buttonUp: 5, wheel: 6, releaseAll: 7, text: 8 };
  var AUDIO_FLAG_PCM = 1;
  var AUDIO_STATE_OUTPUT = 1;
  var AUDIO_STATE_MIC = 2;
  var AUDIO_STATE_MIC_DEMAND = 4;
  var AUDIO_STATE_LOOPBACK_MIX = 8;
  var AUDIO_STATE_BG_CONTINUE = 16;
  var AUDIO_STATE_AEC = 32;
  var AUDIO_STATE_NS = 64;
  var AUDIO_STATE_AGC = 128;
  var TRACK_VIDEO = 1;
  var TRACK_AUDIO = 2;
  var TRACK_RELEASE_INPUT = 4;
  var MAX_MIC_BYTES = 3840;
  var MAX_TYPE = MESSAGE_TYPES.trackMask;
  var MAX_PAYLOAD = MAX_BYTES_IN_FLIGHT + 12;
  function integer(value, min, max, name) {
    if (!Number.isInteger(value) || value < min || value > max) throw new RelayError("invalid_input", `Invalid ${name}`);
    return value;
  }
  function coordinate(value, name) {
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 1) throw new RelayError("invalid_input", `Invalid ${name}`);
    return Math.round(value * 65535);
  }
  function encodeInputRecord(event) {
    if (!event || typeof event !== "object" || !Object.hasOwn(INPUT_TYPES, event.type)) throw new RelayError("invalid_input", "Unknown input type");
    const bytes = new Uint8Array(INPUT_SIZE);
    const view = new DataView(bytes.buffer);
    view.setUint8(0, INPUT_TYPES[event.type]);
    const buttons2 = integer(event.buttons ?? 0, 0, 31, "buttons");
    const modifiers2 = integer(event.modifiers ?? 0, 0, 255, "modifiers");
    if ((event.type === "releaseAll" || event.type === "text") && (buttons2 || modifiers2)) throw new RelayError("invalid_input", "Release and text events require zero masks");
    view.setUint16(12, buttons2);
    view.setUint16(14, modifiers2);
    if (event.type === "pointerMove" || event.type === "buttonDown" || event.type === "buttonUp" || event.type === "wheel") {
      view.setUint16(8, coordinate(event.x, "x"));
      view.setUint16(10, coordinate(event.y, "y"));
    }
    if (event.type === "keyDown" || event.type === "keyUp") view.setUint16(2, integer(event.key, 0, 231, "key"));
    if (event.type === "buttonDown" || event.type === "buttonUp") view.setUint16(2, integer(event.button, 1, 3, "button"));
    if (event.type === "wheel") {
      if (event.axis !== "vertical" && event.axis !== "horizontal") throw new RelayError("invalid_input", "Invalid wheel axis");
      const delta = integer(event.delta, -1200, 1200, "wheel delta");
      if (delta % 120) throw new RelayError("invalid_input", "Wheel delta must be a multiple of 120");
      view.setUint16(2, event.axis === "horizontal" ? 1 : 0);
      view.setInt32(4, delta);
    }
    if (event.type === "text") {
      const codepoint = integer(event.codepoint, 1, 1114111, "Unicode scalar");
      if (codepoint >= 55296 && codepoint <= 57343) throw new RelayError("invalid_input", "Invalid Unicode scalar");
      view.setInt32(4, codepoint);
      view.setUint16(8, 0);
      view.setUint16(10, 0);
    }
    return bytes;
  }
  function maxFlags(type) {
    return type === MESSAGE_TYPES.frame || type === MESSAGE_TYPES.audio || type === MESSAGE_TYPES.mic ? 1 : 0;
  }
  function header(type, generation2, sequence2, size, flags = 0) {
    integer(type, 1, MAX_TYPE, "message type");
    integer(generation2, 1, 4294967295, "generation");
    integer(sequence2, 0, 4294967295, "sequence");
    integer(size, 0, MAX_PAYLOAD, "payload length");
    integer(flags, 0, maxFlags(type), "flags");
    const bytes = new Uint8Array(HEADER_SIZE + size);
    const view = new DataView(bytes.buffer);
    view.setUint32(0, MAGIC);
    view.setUint8(4, VERSION);
    view.setUint8(5, type);
    view.setUint16(6, flags);
    view.setUint32(8, generation2);
    view.setUint32(12, sequence2);
    view.setUint32(16, size);
    return bytes;
  }
  function encodeInput(event, generation2, sequence2) {
    const bytes = header(MESSAGE_TYPES.input, generation2, sequence2, INPUT_SIZE);
    bytes.set(encodeInputRecord(event), HEADER_SIZE);
    return bytes;
  }
  function encodeAck(generation2, sequence2, viewerWaitMs) {
    if (viewerWaitMs === void 0) return header(MESSAGE_TYPES.ack, generation2, sequence2, 0);
    const bytes = header(MESSAGE_TYPES.ack, generation2, sequence2, 4);
    const micros = Number.isFinite(viewerWaitMs) ? Math.min(4294967295, Math.max(0, Math.round(viewerWaitMs * 1e3))) : 0;
    new DataView(bytes.buffer).setUint32(HEADER_SIZE, micros);
    return bytes;
  }
  function encodeAudioMic(data, generation2, sequence2, pcm = false) {
    if (!(data instanceof Uint8Array) || data.byteLength < 1 || data.byteLength > MAX_MIC_BYTES) throw new RelayError("invalid_input", "Invalid mic audio");
    if (pcm && data.byteLength % 2) throw new RelayError("invalid_input", "PCM mic audio must be an even number of bytes");
    const bytes = header(MESSAGE_TYPES.mic, generation2, sequence2, data.byteLength, pcm ? AUDIO_FLAG_PCM : 0);
    bytes.set(data, HEADER_SIZE);
    return bytes;
  }
  function encodeTrackMask(mask, generation2) {
    if (!mask || typeof mask !== "object" || typeof mask.video !== "boolean" || typeof mask.audio !== "boolean" || mask.releaseInput !== void 0 && typeof mask.releaseInput !== "boolean") throw new RelayError("invalid_input", "Invalid track mask");
    const bytes = header(MESSAGE_TYPES.trackMask, generation2, 0, 1);
    new DataView(bytes.buffer).setUint8(HEADER_SIZE, (mask.video ? TRACK_VIDEO : 0) | (mask.audio ? TRACK_AUDIO : 0) | (mask.releaseInput ? TRACK_RELEASE_INPUT : 0));
    return bytes;
  }
  function parseHeader(bytes) {
    const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    if (data.byteLength < HEADER_SIZE || data.byteLength > HEADER_SIZE + MAX_PAYLOAD) throw new RelayError("protocol_error", "Invalid message length");
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const type = view.getUint8(5), flags = view.getUint16(6), generation2 = view.getUint32(8);
    if (view.getUint32(0) !== MAGIC || view.getUint8(4) !== VERSION || type < 1 || type > MAX_TYPE || flags > maxFlags(type) || !generation2 || view.getUint32(16) !== data.byteLength - HEADER_SIZE) {
      throw new RelayError("protocol_error", "Invalid message envelope");
    }
    return { type, flags, generation: generation2, sequence: view.getUint32(12), payloadLength: view.getUint32(16) };
  }
  function parseMessage(bytes) {
    const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const { type, flags, generation: generation2, sequence: sequence2, payloadLength: size } = parseHeader(data);
    const view = new DataView(data.buffer, data.byteOffset + HEADER_SIZE, size);
    const invalid = (what) => new RelayError("protocol_error", `Invalid ${what}`);
    if (type === MESSAGE_TYPES.frame) {
      if (size < 13 || !sequence2) throw invalid("frame header");
      const width = view.getUint16(0), height = view.getUint16(2), timestamp = view.getBigUint64(4);
      if (!width || !height || timestamp > BigInt(Number.MAX_SAFE_INTEGER)) throw invalid("frame header");
      return { type: "frame", generation: generation2, sequence: sequence2, keyframe: flags === 1, width, height, timestamp: Number(timestamp), data: data.subarray(HEADER_SIZE + 12) };
    }
    if (type === MESSAGE_TYPES.cursor) {
      if (size < 8 || sequence2) throw invalid("cursor envelope");
      const width = view.getUint16(0), height = view.getUint16(2), hotX = view.getUint16(4), hotY = view.getUint16(6);
      if (width > 256 || height > 256 || size !== 8 + width * height * 4 || (width && height ? hotX >= width || hotY >= height : width || height || hotX || hotY)) throw invalid("cursor image");
      return { type: "cursor", generation: generation2, width, height, hotX, hotY, pixels: new Uint8ClampedArray(data.buffer, data.byteOffset + HEADER_SIZE + 8, size - 8) };
    }
    if (type === MESSAGE_TYPES.controlReady) {
      if (size !== 4 || sequence2 || !view.getUint16(0) || !view.getUint16(2)) throw invalid("ready message");
      return { type: "controlReady", generation: generation2, width: view.getUint16(0), height: view.getUint16(2) };
    }
    if (type === MESSAGE_TYPES.inputResponse) {
      if (size !== 1 || !sequence2 || view.getUint8(0) > 2) throw invalid("input response");
      return { type: "inputResponse", generation: generation2, sequence: sequence2, status: view.getUint8(0) };
    }
    if (type === MESSAGE_TYPES.clipboard) {
      if (size || sequence2) throw invalid("clipboard notice");
      return { type: "clipboard", generation: generation2 };
    }
    if (type === MESSAGE_TYPES.audio) {
      if (size <= 8 || !sequence2 || flags === AUDIO_FLAG_PCM && (size - 8) % 4) throw invalid("audio message");
      const timestamp = view.getBigUint64(0);
      if (timestamp > BigInt(Number.MAX_SAFE_INTEGER)) throw invalid("audio message");
      return {
        type: "audio",
        generation: generation2,
        sequence: sequence2,
        format: flags === AUDIO_FLAG_PCM ? "pcm-s16le" : "opus",
        timestamp: Number(timestamp),
        data: data.subarray(HEADER_SIZE + 8)
      };
    }
    if (type === MESSAGE_TYPES.audioState) {
      if (size !== 3 || sequence2) throw invalid("audio state");
      const state = view.getUint8(0);
      return {
        type: "audioState",
        generation: generation2,
        output: (state & AUDIO_STATE_OUTPUT) !== 0,
        microphone: (state & AUDIO_STATE_MIC) !== 0,
        micDemanded: (state & AUDIO_STATE_MIC_DEMAND) !== 0,
        loopbackMix: (state & AUDIO_STATE_LOOPBACK_MIX) !== 0,
        backgroundContinue: (state & AUDIO_STATE_BG_CONTINUE) !== 0,
        echoCancellation: (state & AUDIO_STATE_AEC) !== 0,
        noiseSuppression: (state & AUDIO_STATE_NS) !== 0,
        autoGainControl: (state & AUDIO_STATE_AGC) !== 0,
        revision: view.getUint16(1)
      };
    }
    throw invalid("message type");
  }
  function h264Codec(bytes) {
    for (let i = 0; i + 7 < bytes.length; i++) {
      let n = 0;
      if (bytes[i] === 0 && bytes[i + 1] === 0 && bytes[i + 2] === 1) n = i + 3;
      else if (bytes[i] === 0 && bytes[i + 1] === 0 && bytes[i + 2] === 0 && bytes[i + 3] === 1) n = i + 4;
      if (n && n + 3 < bytes.length && (bytes[n] & 31) === 7) {
        return `avc1.${[bytes[n + 1], bytes[n + 2], bytes[n + 3]].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
      }
    }
    throw new RelayError("protocol_error", "Keyframe is missing SPS");
  }
  function parseSocketTarget(path) {
    if (path === "/control") return { socket: "control", clipboard: false, audio: null, video: true };
    if (path === "/stream") return { socket: "stream", clipboard: false, audio: null, video: true };
    if (typeof path !== "string" || !path.startsWith("/stream?")) return null;
    const flags = path.slice("/stream?".length);
    if (!flags) return null;
    const ranks = { "view=1": 0, "take=1": 1, "clipboard=1": 2, "audio=1": 3, "audio=pcm": 3, "video=0": 4 };
    const seen = /* @__PURE__ */ new Set();
    let last = -1;
    for (const flag of flags.split("&")) {
      if (!Object.hasOwn(ranks, flag) || ranks[flag] <= last) return null;
      last = ranks[flag];
      seen.add(flag);
    }
    const view = seen.has("view=1"), take = seen.has("take=1"), clipboard2 = seen.has("clipboard=1"), video2 = !seen.has("video=0");
    const audio2 = seen.has("audio=pcm") ? "pcm" : seen.has("audio=1") ? "opus" : null;
    if (view && take || view && clipboard2 || !video2 && !audio2) return null;
    return { socket: view ? "watch" : take ? "take" : "stream", clipboard: clipboard2, audio: audio2, video: video2 };
  }
  function streamPath(options = {}) {
    if (typeof options !== "object" || options === null) throw new RelayError("invalid_input", "Invalid stream options");
    const { view, take, clipboard: clipboard2, audio: audio2, video: video2 } = options;
    for (const [name, value] of [["view", view], ["take", take], ["clipboard", clipboard2], ["video", video2]]) {
      if (value !== void 0 && typeof value !== "boolean") throw new RelayError("invalid_input", `Invalid stream option ${name}`);
    }
    if (audio2 !== void 0 && audio2 !== "opus" && audio2 !== "pcm") throw new RelayError("invalid_input", "Invalid stream audio");
    if (view && take) throw new RelayError("invalid_input", "View and take cannot be combined");
    if (view && clipboard2) throw new RelayError("invalid_input", "View and clipboard cannot be combined");
    if (video2 === false && audio2 === void 0) throw new RelayError("invalid_input", "Audio is required when video is disabled");
    const flags = [];
    if (view) flags.push("view=1");
    if (take) flags.push("take=1");
    if (clipboard2) flags.push("clipboard=1");
    if (audio2 !== void 0) flags.push(audio2 === "opus" ? "audio=1" : "audio=pcm");
    if (video2 === false) flags.push("video=0");
    return flags.length ? `/stream?${flags.join("&")}` : "/stream";
  }
  function socketTarget(origin, path, token) {
    if (parseSocketTarget(path) === null) throw new RelayError("invalid_input", "Invalid socket path");
    const url = new URL(path, origin);
    url.protocol = origin.protocol === "https:" ? "wss:" : "ws:";
    return { url, protocols: token ? [SUBPROTOCOL, `bearer.${token}`] : [SUBPROTOCOL] };
  }
  var HID_KEYS = {};
  function assignKeys(first, names) {
    names.forEach((name, index) => {
      HID_KEYS[name] = first + index;
    });
  }
  assignKeys(4, Array.from({ length: 26 }, (_, index) => `Key${String.fromCharCode(65 + index)}`));
  assignKeys(30, "Digit1 Digit2 Digit3 Digit4 Digit5 Digit6 Digit7 Digit8 Digit9 Digit0".split(" "));
  assignKeys(40, "Enter Escape Backspace Tab Space Minus Equal BracketLeft BracketRight Backslash".split(" "));
  assignKeys(51, "Semicolon Quote Backquote Comma Period Slash CapsLock".split(" "));
  assignKeys(58, Array.from({ length: 12 }, (_, index) => `F${index + 1}`));
  assignKeys(70, "PrintScreen ScrollLock Pause Insert Home PageUp Delete End PageDown ArrowRight ArrowLeft ArrowDown ArrowUp NumLock".split(" "));
  assignKeys(84, "NumpadDivide NumpadMultiply NumpadSubtract NumpadAdd NumpadEnter Numpad1 Numpad2 Numpad3 Numpad4 Numpad5 Numpad6 Numpad7 Numpad8 Numpad9 Numpad0 NumpadDecimal".split(" "));
  HID_KEYS.IntlBackslash = 100;
  HID_KEYS.ContextMenu = 101;
  assignKeys(104, Array.from({ length: 12 }, (_, index) => `F${index + 13}`));
  assignKeys(224, "ControlLeft ShiftLeft AltLeft MetaLeft ControlRight ShiftRight AltRight MetaRight".split(" "));
  Object.freeze(HID_KEYS);
  var MODIFIERS = Object.freeze({ ctrl: 224, control: 224, shift: 225, alt: 226, super: 227, meta: 227, cmd: 227, win: 227 });
  var NAMED_KEYS = Object.freeze({
    ...Object.fromEntries(Object.entries(HID_KEYS).filter(([name]) => !name.startsWith("Key") && !name.startsWith("Digit")).map(([name, code]) => [name.toLowerCase(), code])),
    return: 40,
    esc: 41,
    right: 79,
    left: 80,
    down: 81,
    up: 82,
    menu: 101
  });
  function isLoopback(hostname) {
    return hostname === "localhost" || hostname === "127.0.0.1";
  }
  function validToken(token) {
    return typeof token === "string" && /^[0-9a-f]{64}$/.test(token);
  }

  // viewer/audio-state.ts
  var MIC_GRACE_MS = 2e3;
  var MIC_SETTING_KEYS = ["deviceId", "echoCancellation", "noiseSuppression", "autoGainControl"];
  var BASE_SETTINGS = {
    output: "auto",
    volume: 1,
    deviceId: "",
    mic: "on",
    background: "host",
    echoCancellation: "host",
    noiseSuppression: "host",
    autoGainControl: "host"
  };
  function initialAudio(init) {
    const model = {
      codec: init.codec,
      page: init.page,
      input: init.input,
      link: "none",
      permission: init.permission ?? "prompt",
      micAuthorized: false,
      autoplay: "unknown",
      host: null,
      settings: { ...BASE_SETTINGS, ...init.settings },
      out: { state: "unavailable", reason: "connecting" },
      mic: { state: "unavailable", reason: "connecting" },
      video: { state: "active" },
      nextRequestId: 1
    };
    return settle(model, model.out).model;
  }
  function reduceAudio(model, event) {
    const effects = [];
    const applied = applyEvent(model, event, effects);
    if (applied === null) return { model, effects: [] };
    const settled = settle(applied, model.out);
    return { model: settled.model, effects: [...effects, ...settled.effects] };
  }
  function effectiveSettings(model) {
    const host = model.host;
    const background = model.settings.background !== "host" ? model.settings.background : host === null || host.backgroundContinue ? "continue" : "pause";
    return {
      background,
      echoCancellation: resolveOverride(model.settings.echoCancellation, host?.echoCancellation),
      noiseSuppression: resolveOverride(model.settings.noiseSuppression, host?.noiseSuppression),
      autoGainControl: resolveOverride(model.settings.autoGainControl, host?.autoGainControl)
    };
  }
  function micConstraints(model) {
    const settings = effectiveSettings(model);
    const constraints = {
      channelCount: 1,
      sampleRate: 48e3,
      echoCancellation: settings.echoCancellation,
      noiseSuppression: settings.noiseSuppression,
      autoGainControl: settings.autoGainControl
    };
    if (model.settings.deviceId !== "") constraints.deviceId = { exact: model.settings.deviceId };
    return constraints;
  }
  function audible(model) {
    return model.out.state === "buffering" || model.out.state === "playing";
  }
  function micOpen(model) {
    return isOpen(model.mic);
  }
  function micSending(model) {
    return model.mic.state === "live" && model.mic.link === "attached";
  }
  function isOpen(mic) {
    return mic.state === "live" || mic.state === "muted";
  }
  function stopIfOpen(mic, effects) {
    if (isOpen(mic)) effects.push({ type: "stop-mic", requestId: mic.requestId });
  }
  function stop(mic, next, effects) {
    stopIfOpen(mic, effects);
    return next;
  }
  function audioView(model) {
    const status2 = model.video.state === "suspended" ? "Video paused while hidden \xB7 audio continues" : model.video.state === "resuming" ? "Resuming video\u2026" : null;
    return { output: outputView(model.out), mic: micView(model), status: status2 };
  }
  function resolveOverride(override, host) {
    if (override === "on") return true;
    if (override === "off") return false;
    return host ?? true;
  }
  function controlling(model) {
    return model.input === "controlling" && !(model.video.state === "suspended" && model.video.input === "released");
  }
  function wanted(model) {
    return model.host !== null && model.host.microphone && model.host.micDemanded && controlling(model);
  }
  function trackMask(video2, releaseInput = false) {
    return { type: "track-mask", mask: { video: video2, audio: true, releaseInput } };
  }
  function settle(model, previous) {
    const effects = [];
    const out = settleOut(model);
    if (out.state === "buffering" && previous.state !== "buffering" && previous.state !== "playing") effects.push({ type: "start-output" });
    const base = { ...model, out };
    let nextRequestId = model.nextRequestId;
    const allocate = () => nextRequestId++;
    let video2 = base.video;
    let mic = settleMic({ ...base, video: video2 }, base.mic, allocate, effects);
    if (video2.state === "suspended" && video2.input === "kept" && mic.state !== "live") {
      video2 = { state: "suspended", input: "released" };
      if (base.host !== null) effects.push(trackMask(false, true));
      mic = settleMic({ ...base, video: video2 }, mic, allocate, effects);
    }
    return { model: { ...base, mic, video: video2, nextRequestId }, effects };
  }
  function settleMic(model, mic, allocate, effects) {
    let current = mic;
    for (let pass = 0; pass < 4; pass++) {
      const next = stepMic(model, current, allocate, effects);
      if (next === current) break;
      current = next;
    }
    return current;
  }
  function settleOut(model) {
    if (model.codec === "none") return { state: "unavailable", reason: "unsupported" };
    const host = model.host;
    if (host === null) return { state: "unavailable", reason: "connecting" };
    if (!host.output) return { state: "unavailable", reason: "host" };
    if (model.out.state === "failed") return model.out;
    if (model.settings.output === "muted") return { state: "off", cause: "user" };
    if (model.settings.output === "auto" && host.loopbackMix && model.page === "loopback") return { state: "off", cause: "loopback" };
    if (model.autoplay === "blocked") return { state: "locked" };
    return model.out.state === "playing" ? { state: "playing" } : { state: "buffering" };
  }
  function stepMic(model, mic, allocate, effects) {
    const host = model.host;
    if (model.codec === "none") {
      if (mic.state === "unavailable" && mic.reason === "unsupported") return mic;
      return stop(mic, { state: "unavailable", reason: "unsupported" }, effects);
    }
    if (model.settings.mic === "blocked") {
      if (mic.state === "blocked" && mic.by === "user") return mic;
      return stop(mic, { state: "blocked", by: "user" }, effects);
    }
    if (isOpen(mic) && mic.link === "grace") {
      if (!controlling(model)) return stop(mic, { state: "idle" }, effects);
      if (host === null) return mic;
      if (!host.microphone) return stop(mic, { state: "unavailable", reason: "host" }, effects);
      if (wanted(model)) return { ...mic, link: "attached" };
      return stop(mic, { state: "idle" }, effects);
    }
    if (host === null) {
      if (mic.state === "blocked" || mic.state === "unavailable" && mic.reason === "connecting") return mic;
      return stop(mic, { state: "unavailable", reason: "connecting" }, effects);
    }
    if (!host.microphone) {
      if (mic.state === "unavailable" && mic.reason === "host") return mic;
      return stop(mic, { state: "unavailable", reason: "host" }, effects);
    }
    if (mic.state === "unavailable") return { state: "idle" };
    if (mic.state === "idle") {
      if (!wanted(model)) return mic;
      if (model.permission === "denied") return { state: "blocked", by: "permission" };
      if (model.micAuthorized && model.permission === "granted") return openMic(model, allocate(), effects);
      return { state: "permission-needed" };
    }
    if (mic.state === "permission-needed") {
      if (!wanted(model)) return { state: "idle" };
      if (model.permission === "denied") return { state: "blocked", by: "permission" };
      if (model.micAuthorized && model.permission === "granted") return openMic(model, allocate(), effects);
      return mic;
    }
    if (mic.state === "opening") return wanted(model) ? mic : { state: "idle" };
    if (isOpen(mic)) {
      if (wanted(model)) return mic;
      return stop(mic, { state: "idle" }, effects);
    }
    if (mic.state === "blocked" && mic.by === "permission" && model.permission !== "denied") return { state: "idle" };
    if (mic.state === "failed" && !wanted(model)) return { state: "idle" };
    return mic;
  }
  function openMic(model, requestId, effects) {
    effects.push({ type: "open-mic", requestId, constraints: micConstraints(model) });
    return { state: "opening", requestId };
  }
  function requestMic(model, effects) {
    const requestId = model.nextRequestId;
    return { ...model, mic: openMic(model, requestId, effects), nextRequestId: requestId + 1 };
  }
  function applyEvent(model, event, effects) {
    switch (event.type) {
      case "host": {
        const { type, link, ...host } = event;
        const fresh = model.host === null || model.host.generation !== host.generation;
        let out = model.out;
        if (out.state === "failed" && fresh) out = { state: "buffering" };
        if (fresh && model.video.state === "suspended") effects.push(trackMask(false, model.video.input === "released"));
        if (fresh && model.video.state === "resuming") effects.push(trackMask(true));
        return { ...model, host, link, out };
      }
      case "link": {
        if (event.link === "closed") {
          if (model.link === "fallback") return null;
          return { ...model, host: null, link: "none" };
        }
        if (event.link === "rtc") return { ...model, link: "rtc" };
        let mic = model.mic;
        if (isOpen(mic) && mic.link === "attached") {
          effects.push({ type: "start-grace", requestId: mic.requestId, ms: MIC_GRACE_MS });
          mic = { ...mic, link: "grace" };
        } else if (mic.state === "opening" || mic.state === "permission-needed") mic = { state: "idle" };
        return { ...model, host: null, link: "fallback", mic };
      }
      case "input":
        return { ...model, input: event.input };
      case "permission":
        return { ...model, permission: event.permission };
      case "autoplay":
        return { ...model, autoplay: event.autoplay };
      case "gesture":
        return { ...model, autoplay: "allowed" };
      case "playout":
        return model.out.state === "buffering" || model.out.state === "playing" ? { ...model, out: { state: event.level } } : model;
      case "output-failed":
        return { ...model, out: { state: "failed", reason: event.reason } };
      case "output": {
        const settings = { ...model.settings, output: event.choice };
        const out = model.out.state === "failed" && event.choice === "on" ? { state: "buffering" } : model.out;
        return { ...model, settings, out };
      }
      case "settings": {
        const settings = { ...model.settings, ...event.settings };
        settings.volume = Math.min(1, Math.max(0, settings.volume));
        const changed = MIC_SETTING_KEYS.some((key) => {
          const value = event.settings[key];
          return value !== void 0 && value !== model.settings[key];
        });
        const mic = model.mic;
        if (!changed || !isOpen(mic)) return { ...model, settings };
        stopIfOpen(mic, effects);
        return requestMic({ ...model, settings }, effects);
      }
      case "mic-allow":
        return model.mic.state === "permission-needed" ? requestMic({ ...model, micAuthorized: true }, effects) : model;
      case "session-reset": {
        stopIfOpen(model.mic, effects);
        return {
          ...model,
          link: "none",
          host: null,
          micAuthorized: false,
          mic: { state: "unavailable", reason: "connecting" },
          video: { state: "active" }
        };
      }
      case "mic-retry":
        return model.mic.state === "failed" ? { ...model, mic: { state: "idle" } } : model;
      case "mic-opened": {
        const mic = model.mic;
        if (mic.state === "opening" && mic.requestId === event.requestId) {
          const opened = model.settings.mic === "muted" ? { state: "muted", requestId: mic.requestId, link: "attached" } : { state: "live", requestId: mic.requestId, link: "attached" };
          return { ...model, permission: "granted", mic: opened };
        }
        effects.push({ type: "stop-mic", requestId: event.requestId });
        return { ...model, permission: "granted" };
      }
      case "mic-denied": {
        const mic = model.mic;
        const blocked = mic.state === "opening" && mic.requestId === event.requestId;
        return { ...model, permission: "denied", mic: blocked ? { state: "blocked", by: "permission" } : mic };
      }
      case "mic-error": {
        const mic = model.mic;
        return mic.state === "opening" && mic.requestId === event.requestId ? { ...model, mic: { state: "failed", reason: event.reason } } : model;
      }
      case "mic-mute": {
        if (model.settings.mic === "blocked") return model;
        const settings = { ...model.settings, mic: "muted" };
        const mic = model.mic.state === "live" ? { ...model.mic, state: "muted" } : model.mic;
        return { ...model, settings, mic };
      }
      case "mic-unmute": {
        if (model.settings.mic === "blocked") return model;
        const settings = { ...model.settings, mic: "on" };
        const mic = model.mic.state === "muted" ? { ...model.mic, state: "live" } : model.mic;
        return { ...model, settings, mic };
      }
      case "mic-block": {
        const settings = { ...model.settings, mic: "blocked" };
        const mic = model.mic;
        if (isOpen(mic)) return { ...model, settings, mic: stop(mic, { state: "blocked", by: "user" }, effects) };
        return { ...model, settings, mic: { state: "blocked", by: "user" } };
      }
      case "mic-unblock": {
        if (model.settings.mic !== "blocked" && !(model.mic.state === "blocked" && model.mic.by === "user")) return model;
        const settings = { ...model.settings, mic: "on" };
        return { ...model, settings, mic: { state: "idle" } };
      }
      case "mic-grace-expired": {
        const mic = model.mic;
        if (!isOpen(mic) || mic.link !== "grace" || mic.requestId !== event.requestId) return model;
        return { ...model, mic: stop(mic, { state: "idle" }, effects) };
      }
      case "mic-ended": {
        const mic = model.mic;
        if (!isOpen(mic) || mic.requestId !== event.requestId) return model;
        return { ...model, mic: stop(mic, { state: "failed", reason: "the microphone stopped" }, effects) };
      }
      case "hidden": {
        if (model.video.state === "suspended") return model;
        const live = model.mic.state === "live";
        if (effectiveSettings(model).background === "continue" && model.host !== null && (audible(model) || live)) {
          effects.push({ type: "release-input" });
          effects.push(trackMask(false, !live));
          return { ...model, video: { state: "suspended", input: live ? "kept" : "released" } };
        }
        effects.push({ type: "teardown" });
        return { ...model, video: { state: "active" } };
      }
      case "visible": {
        if (model.video.state === "suspended") {
          if (model.host !== null) {
            effects.push(trackMask(true));
            return { ...model, video: { state: "resuming" } };
          }
          if (model.link === "fallback") return { ...model, video: { state: "resuming" } };
          effects.push({ type: "reconnect" });
          return { ...model, video: { state: "active" } };
        }
        if (model.video.state === "active") effects.push({ type: "reconnect" });
        return model;
      }
      case "video-resumed":
        return model.video.state === "resuming" ? { ...model, video: { state: "active" } } : model;
    }
  }
  function outputView(out) {
    switch (out.state) {
      case "unavailable": {
        const reason = out.reason === "connecting" ? "Waiting for the stream" : out.reason === "unsupported" ? "This browser cannot play stream audio" : "Desktop audio is off on this host";
        return { reason, controls: "disabled", muted: "muted", pill: "none" };
      }
      case "off":
        return out.cause === "user" ? { reason: "", controls: "enabled", muted: "muted", pill: "none" } : { reason: "Muted to avoid echo on this computer", controls: "enabled", muted: "muted", pill: "unmute" };
      case "locked":
        return { reason: "Click anywhere to turn on audio", controls: "enabled", muted: "muted", pill: "unlock" };
      case "failed":
        return { reason: `Audio failed: ${out.reason}`, controls: "enabled", muted: "muted", pill: "none" };
      case "buffering":
      case "playing":
        return { reason: "", controls: "enabled", muted: "unmuted", pill: "none" };
    }
  }
  function micView(model) {
    const base = { label: "Microphone", reason: "", controls: "enabled", indicator: "none", pill: "none", mute: "mute", block: "block" };
    const mic = model.mic;
    switch (mic.state) {
      case "unavailable":
        return {
          ...base,
          controls: "disabled",
          reason: mic.reason === "connecting" ? "Waiting for the stream" : mic.reason === "unsupported" ? "This browser cannot send microphone audio" : "The microphone is off on this host"
        };
      case "blocked":
        return { ...base, label: "Microphone blocked", reason: mic.by === "permission" ? "Microphone permission is denied in this browser" : "", block: "unblock" };
      case "idle":
        return { ...base, label: "Microphone off", reason: controlling(model) ? "Turns on when a remote app uses the microphone" : "Only the viewer in control can use the microphone" };
      case "permission-needed":
        return { ...base, label: "Microphone requested", reason: "A remote app wants your microphone", pill: "allow" };
      case "opening":
        return { ...base, label: "Opening microphone\u2026" };
      case "live":
        return { ...base, label: "Microphone live", indicator: "live" };
      case "muted":
        return { ...base, label: "Microphone muted", indicator: "muted", mute: "unmute" };
      case "failed":
        return { ...base, label: "Microphone failed", reason: mic.reason, pill: "retry" };
    }
  }

  // viewer/main.ts
  var keys = HID_KEYS;
  var canvas = document.querySelector("#screen");
  var ctx = canvas.getContext("2d");
  var status = document.querySelector("#status");
  var cursor = document.querySelector("#cursor");
  var cursorContext = cursor.getContext("2d");
  var video = document.querySelector("#video");
  var clipboardSink = document.querySelector("#clipboard-sink");
  function parseTransport(value) {
    return value === "ws" || value === "rtc" || value === "rtc-only" ? value : "auto";
  }
  // NOMAD: which computer to watch; read once and never kept in the address bar
  var NOMAD_COMPUTER = (() => {
    const u = new URL(new URLSearchParams(location.hash.slice(1)).get("host") || "https://invalid.invalid");
    const sandbox = u.protocol === "https:" && /^[a-z0-9-]+\.vercel\.run$/.test(u.host);
    const here = isLoopback(location.hostname) && isLoopback(u.hostname);
    if (!sandbox && !here) throw new Error("Computador desconhecido");
    return u;
  })();
  var transportParam = new URLSearchParams(location.hash.slice(1)).get("transport");
  var transportMode = parseTransport(transportParam);
  var rtcFallback = transportMode === "rtc";
  var transport = { state: "ws-connecting" };
  var accessToken = "";
  var access = "owner";
  var trustedPage = location.protocol === "https:" || isLoopback(location.hostname);
  {
    const fragmentToken = new URLSearchParams(location.hash.slice(1)).get("token");
    const fragmentScope = new URLSearchParams(location.hash.slice(1)).get("scope");
    access = fragmentScope === "watch" ? "watch" : fragmentScope === "control" ? "control" : "owner";
    if (fragmentToken !== null) {
      history.replaceState(null, "", location.pathname + location.search);
      if (validToken(fragmentToken) && trustedPage) accessToken = document.querySelector("#access-token").value = fragmentToken;
    }
  }
  var cursorAvailable = false;
  var cursorHotX = 0;
  var cursorHotY = 0;
  var pointerPosition;
  function renderCursor() {
    const pointer = cursorAvailable && ready ? "none" : "default";
    canvas.style.cursor = isRtcActive() ? "default" : pointer;
    video.style.cursor = isRtcActive() ? pointer : "default";
    const [r, w, h] = isRtcActive() ? videoRect() : [canvas.getBoundingClientRect(), canvas.width, canvas.height];
    const p = pointerPosition;
    cursor.hidden = !cursorAvailable || !ready || !p || p.pointerType === "touch" || !(w > 0) || !(h > 0) || p.clientX < r.left || p.clientX >= r.left + r.width || p.clientY < r.top || p.clientY >= r.top + r.height;
    if (cursor.hidden) return;
    const sx = r.width / w, sy = r.height / h;
    cursor.style.width = `${cursor.width * sx}px`;
    cursor.style.height = `${cursor.height * sy}px`;
    cursor.style.left = `${p.clientX - cursorHotX * sx}px`;
    cursor.style.top = `${p.clientY - cursorHotY * sy}px`;
  }
  function receiveCursor({ generation: gen, width, height, hotX, hotY, pixels }) {
    if (!gen || gen !== currentGeneration()) throw new Error("Invalid cursor envelope");
    cursorAvailable = width > 0;
    cursorHotX = hotX;
    cursorHotY = hotY;
    cursor.width = width || 1;
    cursor.height = height || 1;
    if (cursorAvailable) cursorContext.putImageData(new ImageData(pixels, width, height), 0, 0);
    renderCursor();
  }
  var stats = window.nativeStats = {
    received: 0,
    drawn: 0,
    superseded: 0,
    holdMs: 0,
    bytes: 0,
    decodeerrors: 0,
    outstanding: 0,
    pendingBytes: 0,
    pendingHighWater: 0
  };
  var reconnectMode = "automatic";
  var socket;
  var decoder;
  var retryTimer;
  var deadline;
  var frameHandle = 0;
  var drawnThisFrame = false;
  var transportBroken = false;
  var generation = 0;
  var sequence = 0;
  var lastTimestamp = -1;
  var ready = false;
  var retry = 0;
  var epoch = 0;
  var takeRequested = false;
  var backlogSince = null;
  var lastCatchUp = -Infinity;
  var CLOCK_WINDOW_MS = 5e3;
  var JITTER_WINDOW_MS = 2e3;
  var JITTER_QUANTILE = 0.95;
  var MAX_HOLD_MS = 100;
  var HOLD_DECAY = 0.05;
  var CLOCK_JUMP_MS = 500;
  var samples = [];
  var lows = [];
  var holdMs = 0;
  var lastPresentAt = -1;
  var rafIntervalMs = 0;
  var lastCaptureTimestamp = -1;
  var captureIntervalMs = 0;
  var buttons = 0;
  var modifiers = 0;
  var x = 0;
  var y = 0;
  var viewOnly = access === "watch";
  var capsLock = false;
  var metaAsCtrl = stored("relay.metaCtrl") === null ? macos() : stored("relay.metaCtrl") === "1";
  var pending = /* @__PURE__ */ new Map();
  var decoded = [];
  var held = /* @__PURE__ */ new Set();
  var latched = /* @__PURE__ */ new Map();
  var clamp = (value, low, high) => Math.max(low, Math.min(high, value));
  var setStatus = (message) => setText(status, message);
  function liveLabel() {
    return viewOnly ? "Live \xB7 view only" : "Live \xB7 you have control";
  }
  function macos() {
    const platform = globalThis.navigator?.userAgentData?.platform || globalThis.navigator?.platform || "";
    return platform === "macOS" || platform === "MacIntel";
  }
  var SWAP_META_CONTROL = { 224: 227, 227: 224, 228: 231, 231: 228 };
  function mapKey(code) {
    return metaAsCtrl ? SWAP_META_CONTROL[code] ?? code : code;
  }
  function setModifier(code, down) {
    if (code < 224 || code > 231) return;
    modifiers = down ? modifiers | 1 << code - 224 : modifiers & ~(1 << code - 224);
  }
  function syncCaps(event) {
    if (viewOnly) return;
    const local = event.getModifierState("CapsLock");
    if (local === capsLock) return;
    if (sendInput({ type: "keyDown", key: keys.CapsLock }) && sendInput({ type: "keyUp", key: keys.CapsLock })) capsLock = local;
  }
  function clearLatched() {
    for (const button of latched.values()) button.setAttribute("aria-pressed", "false");
    latched.clear();
  }
  function releaseLatched() {
    for (const code of latched.keys()) releaseKey(code);
    clearLatched();
  }
  var authHeaders = () => accessToken ? { Authorization: `Bearer ${accessToken}` } : {};
  var paste = { state: "idle" };
  var clipboardAvailable = false;
  var focusingSink = false;
  var pasteId = 0;
  var MAX_PASTE_INPUT = 256;
  var COPY_OBSERVATION_MS = 500;
  var PASTE_CAPTURE_MS = 80;
  var READ_TEXT_TIMEOUT_MS = 1e3;
  var clipboard = { state: "idle" };
  var lastSyncedText = null;
  var lastHostText = null;
  var clipboardEpoch = 0;
  var clipboardRevision = 0;
  var clipboardPullId = 0;
  var hostWriteChain = Promise.resolve();
  var hostWriteToken = 0;
  var completedHostWriteToken = 0;
  function settleAwaitingCopy(changed) {
    if (clipboard.state !== "awaiting-copy") return;
    clearTimeout(clipboard.timer);
    clipboard.resolve(changed);
    clipboard = { state: "idle" };
  }
  function shouldUploadLocalPaste(localText) {
    if (!localText) return false;
    switch (clipboard.state) {
      case "idle":
      case "awaiting-copy":
        return true;
      case "pulling":
        return false;
      case "remote-pending-local":
        return clipboard.blurredSince || lastHostText !== null && localText !== lastHostText;
    }
  }
  async function readRemoteClipboard() {
    const response = await fetch("/clipboard", { cache: "no-store", redirect: "error", headers: authHeaders(), signal: AbortSignal.timeout(5e3) });
    const data = response.ok ? await response.json() : null;
    return typeof data?.text === "string" ? data.text : null;
  }
  async function writeRemoteClipboard(local) {
    const current = clipboardEpoch, previous = clipboard, pullId = clipboardPullId, revision = clipboardRevision;
    const text = local.replace(/\r\n/g, "\n");
    const response = await fetch("/clipboard", { method: "POST", cache: "no-store", redirect: "error", headers: { ...authHeaders(), "Content-Type": "text/plain;charset=utf-8" }, body: text, signal: AbortSignal.timeout(5e3) });
    if (!response.ok || current !== clipboardEpoch) return false;
    if (pullId === clipboardPullId && revision === clipboardRevision) {
      lastSyncedText = text;
      lastHostText = text;
      if (clipboard === previous && clipboard.state !== "awaiting-copy") clipboard = { state: "idle" };
    }
    return true;
  }
  function writeHostClipboard(text) {
    const token = ++hostWriteToken, currentEpoch = clipboardEpoch, pending2 = clipboard;
    const write = async () => {
      if (currentEpoch !== clipboardEpoch || clipboard !== pending2) throw new Error("superseded");
      await navigator.clipboard.writeText(text);
    };
    const result = (token === completedHostWriteToken + 1 ? write() : hostWriteChain.then(write)).finally(() => {
      completedHostWriteToken = token;
    });
    hostWriteChain = result.catch(() => {
    });
    return result;
  }
  async function pullRemoteClipboard(manual = false) {
    settleAwaitingCopy(!manual);
    const pullId = ++clipboardPullId, currentEpoch = clipboardEpoch;
    clipboard = { state: "pulling", id: pullId, manual };
    const isCurrent = () => currentEpoch === clipboardEpoch && clipboard.state === "pulling" && clipboard.id === pullId;
    let text = null;
    try {
      text = await readRemoteClipboard();
      if (!isCurrent()) {
        if (manual) throw new Error("superseded");
        return;
      }
      if (!manual && !document.hasFocus()) {
        clipboard = { state: "remote-pending-local", remoteText: text || null, blurredSince: true };
        return;
      }
      if (text === null) throw new Error("unavailable");
      if (!manual && (text === "" || text === lastSyncedText)) {
        clipboard = { state: "idle" };
        return;
      }
      await writeHostClipboard(text);
      if (!isCurrent()) {
        if (manual) throw new Error("superseded");
        return;
      }
      lastSyncedText = lastHostText = text;
      clipboard = { state: "idle" };
    } catch (error) {
      if (isCurrent()) clipboard = { state: "remote-pending-local", remoteText: text || null, blurredSince: !document.hasFocus() };
      throw error;
    }
  }
  function remoteClipboardChanged(gen) {
    const active = currentGeneration();
    if (!active || gen !== active) return;
    clipboardRevision++;
    settleAwaitingCopy(true);
    if (document.hasFocus() && navigator.clipboard?.writeText) pullRemoteClipboard().catch(() => {
    });
    else clipboard = { state: "remote-pending-local", remoteText: null, blurredSince: !document.hasFocus() };
  }
  function retryPendingRemoteCopy() {
    if (clipboard.state !== "remote-pending-local" || clipboard.blurredSince || !clipboard.remoteText || !document.hasFocus() || !navigator.clipboard?.writeText) return;
    const pending2 = clipboard, text = clipboard.remoteText, currentEpoch = clipboardEpoch;
    writeHostClipboard(text).then(() => {
      if (currentEpoch !== clipboardEpoch || clipboard !== pending2) return;
      lastSyncedText = lastHostText = text;
      clipboard = { state: "idle" };
    }, () => {
    });
  }
  function expectRemoteCopy() {
    if (clipboard.state === "awaiting-copy") {
      clearTimeout(clipboard.timer);
      const intent = clipboard, generation2 = ++intent.generation;
      intent.timer = setTimeout(() => {
        if (clipboard === intent && intent.generation === generation2) settleAwaitingCopy(false);
      }, COPY_OBSERVATION_MS);
    } else if (clipboard.state === "idle") {
      let resolve;
      const result = new Promise((done) => {
        resolve = done;
      });
      clipboard = { state: "awaiting-copy", generation: 1, result, resolve, timer: setTimeout(() => settleAwaitingCopy(false), COPY_OBSERVATION_MS) };
    }
  }
  function focusSink() {
    if (!clipboardSink) return;
    focusingSink = true;
    clipboardSink.value = "";
    clipboardSink.focus?.({ preventScroll: true });
    focusingSink = false;
  }
  function restoreCanvasFocus(focusCanvas = true) {
    if (!clipboardSink) return;
    clipboardSink.value = "";
    if (!focusCanvas || document.activeElement !== clipboardSink) return;
    focusingSink = true;
    (isRtcActive() ? video : canvas).focus?.({ preventScroll: true });
    focusingSink = false;
  }
  function finishPaste(current, replay) {
    if (paste !== current) return;
    if (current.state === "capturing") clearTimeout(current.timer);
    restoreCanvasFocus();
    paste = { state: "idle" };
    if (!inputOpen() || viewOnly) return;
    if (replay) {
      const { key, buttons: buttons2, modifiers: modifiers2, synthesizedMod } = current;
      const sendKey = (type, code, mods = modifiers2) => transmit({ type, key: code, buttons: buttons2, modifiers: mods });
      if (synthesizedMod !== null) sendKey("keyDown", synthesizedMod);
      sendKey("keyDown", key);
      sendKey("keyUp", key);
      if (synthesizedMod !== null) sendKey("keyUp", synthesizedMod, modifiers2 & ~(1 << synthesizedMod - 224));
    }
    for (const record of current.queue) transmit(record);
    if (!replay) setStatus("Could not send the clipboard");
  }
  function isPasteShortcut(e) {
    return e.code === "KeyV" && !e.altKey && (e.ctrlKey || e.metaKey);
  }
  function pasteModifierFor(e) {
    return mapKey(e.metaKey ? keys.MetaLeft : keys.ControlLeft);
  }
  function holdBackPaste(e, key) {
    if (!inputOpen() || viewOnly || !clipboardAvailable || paste.state !== "idle" || !isPasteShortcut(e)) return false;
    syncCaps(e);
    const modCode = pasteModifierFor(e);
    const modHeld = held.has(modCode) || held.has(modCode + 4) || latched.has(modCode) || latched.has(modCode + 4);
    const synthesizedMod = modHeld ? null : modCode;
    const pasteModifiers = synthesizedMod === null ? modifiers : modifiers | 1 << synthesizedMod - 224;
    focusSink();
    const capturing = {
      state: "capturing",
      id: ++pasteId,
      key,
      buttons,
      modifiers: pasteModifiers,
      synthesizedMod,
      revision: clipboardRevision,
      queue: [],
      timer: setTimeout(() => fallbackCapturePaste(capturing), PASTE_CAPTURE_MS)
    };
    paste = capturing;
    releaseLatched();
    return true;
  }
  function beginPasteUpload({ id, key, buttons: buttons2, modifiers: modifiers2, synthesizedMod, queue }) {
    return paste = { state: "uploading", id, key, buttons: buttons2, modifiers: modifiers2, synthesizedMod, queue };
  }
  async function fallbackCapturePaste(current) {
    if (paste !== current) return;
    restoreCanvasFocus();
    if (typeof navigator.clipboard?.readText !== "function") {
      commitCapturedPaste(current, "", current.revision);
      return;
    }
    const uploading = beginPasteUpload(current);
    let timer, text = "";
    try {
      text = await Promise.race([
        navigator.clipboard.readText(),
        new Promise((resolve) => {
          timer = setTimeout(() => resolve(""), READ_TEXT_TIMEOUT_MS);
        })
      ]);
    } catch {
      text = "";
    } finally {
      clearTimeout(timer);
    }
    commitCapturedPaste(uploading, text || "", current.revision);
  }
  function commitCapturedPaste(current, localText, revision) {
    if (paste !== current) return;
    const uploading = current.state === "capturing" ? beginPasteUpload(current) : current;
    const intent = clipboard.state === "awaiting-copy" ? clipboard : null;
    const proceed = () => {
      if (paste !== uploading) return;
      if (revision !== clipboardRevision || !shouldUploadLocalPaste(localText)) {
        finishPaste(uploading, true);
        return;
      }
      writeRemoteClipboard(localText).then((ok) => finishPaste(uploading, ok), () => finishPaste(uploading, false));
    };
    if (intent) intent.result.then((changed) => {
      if (paste !== uploading) return;
      if (changed) finishPaste(uploading, true);
      else proceed();
    });
    else proceed();
  }
  document.addEventListener("paste", (e) => {
    if (paste.state !== "capturing") return;
    const current = paste;
    clearTimeout(current.timer);
    e.preventDefault();
    restoreCanvasFocus();
    const text = e.clipboardData?.getData("text/plain") ?? "";
    commitCapturedPaste(current, text, current.revision);
  });
  function inputOpen() {
    return isRtcActive() ? channel?.readyState === "open" : ready && socket?.readyState === WebSocket.OPEN;
  }
  function transmit(record) {
    if (isRtcActive()) channel.send(encodeInputRecord(record));
    else socket.send(encodeInput(record, generation, 0));
  }
  function sendInput(event) {
    if (!inputOpen() || viewOnly && event.type !== "releaseAll") return false;
    const record = { ...event, buttons, modifiers };
    if (paste.state === "idle") transmit(record);
    else if (paste.queue.length < MAX_PASTE_INPUT) paste.queue.push(record);
    else {
      release();
      setStatus("Paste cancelled \xB7 too much input queued");
      return false;
    }
    return true;
  }
  function holdKey(code) {
    setModifier(code, true);
    if (sendInput({ type: "keyDown", key: code })) return true;
    setModifier(code, false);
    return false;
  }
  function releaseKey(code) {
    setModifier(code, false);
    sendInput({ type: "keyUp", key: code });
  }
  function dropLatch(code) {
    const button = latched.get(code);
    if (!button) return false;
    latched.delete(code);
    button.setAttribute("aria-pressed", "false");
    releaseKey(code);
    return true;
  }
  function release() {
    if (paste.state === "capturing") clearTimeout(paste.timer);
    restoreCanvasFocus(false);
    clipboardEpoch++;
    lastSyncedText = null;
    settleAwaitingCopy(false);
    if (clipboard.state === "pulling") clipboard = { state: "remote-pending-local", remoteText: null, blurredSince: true };
    else if (clipboard.state === "remote-pending-local") clipboard = { ...clipboard, blurredSince: true };
    paste = { state: "idle" };
    buttons = modifiers = 0;
    if (ready) sendInput({ type: "releaseAll" });
    held.clear();
    clearLatched();
  }
  function reset() {
    release();
    ready = false;
    cursorAvailable = false;
    cursor.width = cursor.height = 1;
    renderCursor();
    clearTimeout(deadline);
    cancelAnimationFrame(frameHandle);
    frameHandle = 0;
    drawnThisFrame = false;
    backlogSince = null;
    lastCatchUp = -Infinity;
    samples = [];
    lows = [];
    holdMs = stats.holdMs = 0;
    lastPresentAt = -1;
    rafIntervalMs = 0;
    lastCaptureTimestamp = -1;
    captureIntervalMs = 0;
    pending.clear();
    for (const item of decoded) item.frame.close();
    decoded.length = 0;
    stats.outstanding = 0;
    stats.pendingBytes = 0;
    generation = 0;
    capsLock = false;
    sequence = 0;
    lastTimestamp = -1;
    if (decoder && decoder.state !== "closed") decoder.close();
    decoder = void 0;
  }
  function fail(message) {
    stats.decodeerrors++;
    setStatus(message);
    const old = socket;
    reset();
    if (old && old.readyState < WebSocket.CLOSING) old.close();
  }
  function watchPending(current) {
    if (audio.video.state !== "active") return;
    clearTimeout(deadline);
    const oldest = pending.values().next().value;
    if (oldest) {
      deadline = setTimeout(() => {
        if (current === epoch && audio.video.state === "active") fail("Decoder timed out; reconnecting");
      }, Math.max(0, oldest.arrived + 5e3 - performance.now()));
    }
  }
  function observeArrival(timestamp, arrivedMs) {
    const offset = arrivedMs - timestamp / 1e3, last = samples.at(-1);
    if (last && Math.abs(offset - last.offset) > CLOCK_JUMP_MS) {
      samples = [];
      lows = [];
      holdMs = 0;
    }
    if (timestamp > 0 && lastCaptureTimestamp > 0) {
      const captureDt = (timestamp - lastCaptureTimestamp) / 1e3;
      if (captureDt > 0.5 && captureDt <= 100) {
        captureIntervalMs = captureIntervalMs ? captureIntervalMs * 0.8 + captureDt * 0.2 : captureDt;
      }
    }
    if (timestamp > 0) lastCaptureTimestamp = timestamp;
    const previous = samples.at(-1)?.time ?? arrivedMs, sample = { time: arrivedMs, offset, late: 0 };
    samples.push(sample);
    while (lows.length && lows[lows.length - 1].offset >= offset) lows.pop();
    lows.push(sample);
    while (samples[0].time < arrivedMs - CLOCK_WINDOW_MS) {
      if (lows[0] === samples[0]) lows.shift();
      samples.shift();
    }
    const base = lows[0].offset, recent = [];
    sample.late = offset - base;
    for (let i = samples.length - 1; i >= 0 && samples[i].time >= arrivedMs - JITTER_WINDOW_MS; i--) recent.push(samples[i].late);
    recent.sort((a, b) => a - b);
    const target = Math.min(MAX_HOLD_MS, recent[Math.floor(JITTER_QUANTILE * (recent.length - 1))]);
    holdMs = target >= holdMs ? target : Math.max(target, holdMs - (arrivedMs - previous) * HOLD_DECAY);
    stats.holdMs = holdMs;
    return base;
  }
  function isDue(item, now) {
    return item.timestamp / 1e3 + item.base + holdMs <= now + 1e-6;
  }
  function dueCount(now) {
    let count = 0;
    while (count < decoded.length && isDue(decoded[count], now)) count++;
    return count;
  }
  function schedulePresent() {
    if (!frameHandle) frameHandle = requestAnimationFrame(present);
  }
  function ackFrame(item) {
    try {
      if (socket?.readyState !== WebSocket.OPEN) throw new Error("Connection closed before ACK");
      socket.send(encodeAck(item.gen, item.seq, performance.now() - item.arrived));
      return true;
    } catch (error) {
      fail(`ACK failed: ${error.message}`);
      return false;
    }
  }
  function retireDecoded() {
    if (transportBroken || socket?.readyState !== WebSocket.OPEN) return;
    for (const item of decoded) if (!ackFrame(item)) break;
  }
  function draw(item) {
    try {
      if (item.gen !== generation) throw new Error("Stale decoded frame");
      ctx.drawImage(item.frame, 0, 0, canvas.width, canvas.height);
    } catch (error) {
      item.frame.close();
      fail(`Draw failed: ${error.message}`);
      return false;
    }
    item.frame.close();
    stats.drawn++;
    const wasReady = ready;
    ready = true;
    if (!wasReady) renderCursor();
    retry = 0;
    setStatus(liveLabel());
    drawnThisFrame = true;
    return ackFrame(item);
  }
  function presenterPhase(due, draws, backlogMs, sinceCatchUpMs, headOverstayMs) {
    if (due <= 2) return "idle";
    if (due > 12 || headOverstayMs > 200) return "overrun";
    if (due - draws <= 2) return "idle";
    return backlogMs < 500 || sinceCatchUpMs < 250 ? "backlog" : "catchUp";
  }
  function trimDecoded(now, draws = 0) {
    let due = dueCount(now);
    const phase = presenterPhase(
      due,
      draws,
      now - (backlogSince ?? now),
      now - lastCatchUp,
      decoded.length ? now - decoded[0].arrived - holdMs : 0
    );
    if (phase === "idle") {
      backlogSince = null;
      return true;
    }
    backlogSince ?? (backlogSince = now);
    if (phase === "backlog") return true;
    do {
      const dropped = decoded.shift();
      dropped.frame.close();
      stats.superseded++;
      due--;
      if (!ackFrame(dropped)) return false;
    } while (phase === "overrun" && due > 2);
    if (due <= 2) backlogSince = null;
    if (phase === "catchUp") lastCatchUp = now;
    return true;
  }
  function presentDecoded(item) {
    const now = performance.now(), immediate = !decoded.length && !drawnThisFrame && !oversampled();
    decoded.push(item);
    if (!trimDecoded(now)) return false;
    if (immediate && isDue(decoded[0], now) && !draw(decoded.shift())) return false;
    schedulePresent();
    return true;
  }
  function oversampled() {
    return rafIntervalMs > 0 && captureIntervalMs > 0 && captureIntervalMs < rafIntervalMs * 0.85;
  }
  function present() {
    frameHandle = 0;
    drawnThisFrame = false;
    const now = performance.now();
    if (lastPresentAt >= 0) {
      const rafDt = now - lastPresentAt;
      if (rafDt >= 3 && rafDt <= 50) {
        rafIntervalMs = rafIntervalMs ? rafIntervalMs * 0.8 + rafDt * 0.2 : rafDt;
      }
    }
    lastPresentAt = now;
    if (oversampled()) {
      let due = dueCount(now);
      while (due > 1) {
        const dropped = decoded.shift();
        dropped.frame.close();
        stats.superseded++;
        due--;
        if (!ackFrame(dropped)) return;
      }
      backlogSince = null;
    } else if (!trimDecoded(now, 1)) return;
    let drew = false;
    if (decoded.length && isDue(decoded[0], now)) {
      if (!draw(decoded.shift())) return;
      drew = true;
    }
    if (drew || decoded.length) schedulePresent();
  }
  var RTC_STAT_FIELDS = [
    "framesDecoded",
    "framesDropped",
    "framesReceived",
    "packetsLost",
    "nackCount",
    "pliCount",
    "jitter",
    "totalDecodeTime",
    "frameWidth",
    "frameHeight",
    "framesPerSecond",
    "jitterBufferDelay",
    "jitterBufferEmittedCount"
  ];
  var RTC_GRACE_MS = 4e3;
  var pc;
  var channel;
  var eventsChannel;
  var rtcSession;
  var rtcGraceTimer;
  var rtcReceived;
  var rtcDecoded;
  var rtcSamplingPeer;
  var videoFrameHandle = 0;
  var rtcWidth = 0;
  var rtcHeight = 0;
  var RTC_PROBE_TIMEOUT_MS = 8e3;
  var RTC_ACK_INTERVAL_MS = 16;
  var liveEvents;
  var probe;
  var probeAttempted = false;
  var rtcOffered = false;
  var fellBackToWs = false;
  var fellBackToReason = "";
  var probeNote = "";
  function isRtcActive() {
    return transport.state === "rtc-connecting" || transport.state === "rtc-live";
  }
  function currentGeneration() {
    if (isRtcActive() && liveEvents) return liveEvents.generation || (audio.link === "rtc" ? audio.host?.generation ?? 0 : 0);
    return generation || (audio.link === "ws" ? audio.host?.generation ?? 0 : 0);
  }
  async function rtcConfig() {
    const response = await fetch("/rtc/config", {
      cache: "no-store",
      redirect: "error",
      headers: authHeaders(),
      signal: AbortSignal.timeout(5e3)
    });
    return response.ok ? await response.json() : null;
  }
  function parseFrameMark(data) {
    if (data.byteLength !== HEADER_SIZE) return null;
    const view = new DataView(data);
    const generation2 = view.getUint32(8), sequence2 = view.getUint32(12);
    if (view.getUint32(0) !== MAGIC || view.getUint8(4) !== VERSION || view.getUint8(5) !== MESSAGE_TYPES.frame || view.getUint32(16) !== 0 || !generation2 || !sequence2) return null;
    return { generation: generation2, sequence: sequence2 };
  }
  function flushRtcAck(events) {
    const mark = events.mark;
    if (!mark || events.channel.readyState !== "open") return;
    try {
      events.channel.send(encodeAck(mark.generation, mark.sequence, performance.now() - mark.arrived));
    } catch (error) {
    }
  }
  function scheduleRtcAck(events) {
    if (events.scheduled) return;
    events.scheduled = true;
    if (events.live && !video.hidden && typeof video.requestVideoFrameCallback === "function") {
      video.requestVideoFrameCallback(() => {
        events.scheduled = false;
        flushRtcAck(events);
      });
      return;
    }
    setTimeout(() => {
      events.scheduled = false;
      flushRtcAck(events);
    }, RTC_ACK_INTERVAL_MS);
  }
  function receiveEvents(events, data) {
    const mark = parseFrameMark(data);
    if (mark) {
      events.generation = mark.generation;
      events.mark = { ...mark, arrived: performance.now() };
      scheduleRtcAck(events);
      if (events.live && audio.video.state === "resuming") {
        dispatchAudio({ type: "video-resumed" });
        setStatus(`${liveLabel()} \xB7 WebRTC`);
      }
      return;
    }
    let message;
    try {
      message = parseMessage(data);
    } catch (error) {
      return;
    }
    if (message.type === "audioState") {
      if (!events.generation) events.generation = message.generation;
      if (events.live) receiveAudioMessage(message, "rtc");
      else events.audioState = message;
      return;
    }
    if (message.type === "cursor") {
      if (!events.live) {
        events.cursor = message;
        return;
      }
      try {
        receiveCursor(message);
      } catch (error) {
      }
      return;
    }
    if (message.type !== "clipboard") return;
    if (!events.live) {
      events.clipboard = true;
      return;
    }
    remoteClipboardChanged(message.generation);
  }
  function createPeer(config, live) {
    const peer = new RTCPeerConnection({ iceServers: config.iceServers ?? [] });
    const transceiver = peer.addTransceiver("video", { direction: "recvonly" });
    const codecs = RTCRtpReceiver.getCapabilities?.("video")?.codecs;
    if (codecs && transceiver.setCodecPreferences) {
      const rank = (codec) => codec.mimeType.toLowerCase() !== "video/h264" || !/packetization-mode=1/.test(codec.sdpFmtpLine ?? "") ? 2 : /profile-level-id=42e01f/i.test(codec.sdpFmtpLine ?? "") ? 0 : 1;
      transceiver.setCodecPreferences([...codecs].sort((a, b) => rank(a) - rank(b)));
    }
    const receiver = transceiver.receiver;
    if ("jitterBufferTarget" in receiver) receiver.jitterBufferTarget = 0;
    if ("playoutDelayHint" in receiver) receiver.playoutDelayHint = 0;
    const input = peer.createDataChannel("input", { ordered: true });
    input.binaryType = "arraybuffer";
    const events = { channel: peer.createDataChannel("events", { ordered: true }), live, generation: 0, clipboard: false, scheduled: false };
    events.channel.binaryType = "arraybuffer";
    events.channel.onmessage = (e) => {
      if (e.data instanceof ArrayBuffer) receiveEvents(events, e.data);
    };
    const audioTransceiver = streamAudio() ? peer.addTransceiver("audio", { direction: viewOnly ? "recvonly" : "sendrecv" }) : void 0;
    return { peer, input, events, audioTransceiver };
  }
  function opusOffer(sdp) {
    const types = new Set([...sdp.matchAll(/^a=rtpmap:(\d+) opus\/48000\/2\r?$/gim)].map((match) => match[1]));
    if (!types.size) return sdp;
    const tuned = /* @__PURE__ */ new Set();
    const lines = sdp.split("\r\n").map((line) => {
      const fmtp = /^a=fmtp:(\d+) (.*)$/.exec(line);
      if (!fmtp || !types.has(fmtp[1])) return line;
      tuned.add(fmtp[1]);
      const params = fmtp[2].split(";").map((param) => param.trim()).filter((param) => param && !/^(useinbandfec|stereo)=/i.test(param));
      return `a=fmtp:${fmtp[1]} ${[...params, "stereo=1"].join(";")}`;
    });
    return lines.flatMap((line) => {
      const rtpmap = /^a=rtpmap:(\d+) opus\/48000\/2$/i.exec(line);
      return rtpmap && !tuned.has(rtpmap[1]) ? [line, `a=fmtp:${rtpmap[1]} stereo=1`] : [line];
    }).join("\r\n");
  }
  async function negotiate(peer) {
    const offer = await peer.createOffer();
    await peer.setLocalDescription({ type: offer.type, sdp: opusOffer(offer.sdp ?? "") });
    await new Promise((done) => {
      if (peer.iceGatheringState === "complete") {
        done();
        return;
      }
      const timer = setTimeout(done, 2e3);
      peer.addEventListener("icegatheringstatechange", () => {
        if (peer.iceGatheringState !== "complete") return;
        clearTimeout(timer);
        done();
      });
    });
    const answer = await fetch(viewOnly ? "/rtc?view=1" : "/rtc", {
      method: "POST",
      cache: "no-store",
      redirect: "error",
      body: peer.localDescription.sdp,
      headers: { "content-type": "application/sdp", ...authHeaders() },
      signal: AbortSignal.timeout(1e4)
    });
    if (!answer.ok) throw new Error((await answer.json().catch(() => null))?.error ?? `HTTP ${answer.status}`);
    const locationHeader = answer.headers.get("location");
    const session = locationHeader ? new URL(locationHeader, location.href).href : "/rtc/session";
    try {
      await peer.setRemoteDescription({ type: "answer", sdp: await answer.text() });
    } catch (error) {
      void deleteRtc(session);
      throw error;
    }
    return session;
  }
  function bindRtcSession(peer, fallback, owner) {
    peer.onconnectionstatechange = () => {
      if (owner !== epoch || pc !== peer) return;
      const state = peer.connectionState;
      if (state === "connected") {
        clearTimeout(rtcGraceTimer);
        transport = { state: "rtc-live", fallback };
        return;
      }
      if (state === "failed") {
        failRtc(`connection ${state}`, fallback);
        return;
      }
      if (state !== "disconnected") return;
      if (!ready) {
        failRtc(`connection ${state}`, fallback);
        return;
      }
      clearTimeout(rtcGraceTimer);
      rtcGraceTimer = setTimeout(() => {
        if (owner === epoch && pc === peer && peer.connectionState !== "connected") failRtc(`connection ${peer.connectionState}`, fallback);
      }, RTC_GRACE_MS);
    };
  }
  function videoRect() {
    const box = video.getBoundingClientRect(), w = video.videoWidth, h = video.videoHeight;
    const scale = w && h ? Math.min(box.width / w, box.height / h) : 0;
    return [{ left: box.left + (box.width - w * scale) / 2, top: box.top + (box.height - h * scale) / 2, width: w * scale, height: h * scale }, w, h];
  }
  function presentsFrames() {
    return typeof video.requestVideoFrameCallback === "function";
  }
  function countPresentedFrames() {
    if (videoFrameHandle || video.hidden || !isRtcActive() || !presentsFrames()) return;
    videoFrameHandle = video.requestVideoFrameCallback(() => {
      videoFrameHandle = 0;
      if (video.hidden || !isRtcActive()) return;
      stats.drawn++;
      countPresentedFrames();
    });
  }
  function stopPresentedFrames() {
    if (videoFrameHandle) video.cancelVideoFrameCallback?.(videoFrameHandle);
    videoFrameHandle = 0;
  }
  async function sampleRtc() {
    const peer = pc;
    if (!peer || rtcSamplingPeer === peer) return;
    rtcSamplingPeer = peer;
    try {
      const reports = await peer.getStats();
      if (pc !== peer) return;
      let received, decoded2;
      reports.forEach((report) => {
        if (report.type !== "inbound-rtp" || (report.kind ?? report.mediaType) !== "video" || report.isRemote) return;
        if (Number.isFinite(report.bytesReceived)) received = report.bytesReceived;
        if (Number.isFinite(report.framesDecoded)) decoded2 = report.framesDecoded;
        if (report.frameWidth > 0 && report.frameHeight > 0) {
          rtcWidth = report.frameWidth;
          rtcHeight = report.frameHeight;
        }
      });
      if (received !== void 0) {
        if (rtcReceived !== void 0 && received >= rtcReceived) stats.bytes += received - rtcReceived;
        rtcReceived = received;
      }
      if (!presentsFrames() && !video.paused && decoded2 !== void 0) {
        if (rtcDecoded !== void 0 && decoded2 >= rtcDecoded) stats.drawn += decoded2 - rtcDecoded;
        rtcDecoded = decoded2;
      }
    } catch (error) {
    } finally {
      if (rtcSamplingPeer === peer) rtcSamplingPeer = void 0;
    }
  }
  function deleteRtc(session) {
    return fetch(session, { method: "DELETE", cache: "no-store", redirect: "error", keepalive: true, headers: authHeaders() }).then(() => {
    }, () => {
    });
  }
  function endRtc() {
    clearTimeout(rtcGraceTimer);
    const peer = pc;
    pc = void 0;
    channel = void 0;
    eventsChannel = void 0;
    liveEvents = void 0;
    peer?.close();
    stopPresentedFrames();
    rtcReceived = rtcDecoded = void 0;
    rtcSamplingPeer = void 0;
    rtcWidth = rtcHeight = 0;
    const session = rtcSession;
    rtcSession = void 0;
    video.srcObject = null;
    rtcAudioTransceiver = void 0;
    if (peer) detachRtcAudio(peer);
    return session ? deleteRtc(session) : void 0;
  }
  function fallbackToWs(reason) {
    if (fellBackToWs) return;
    fellBackToWs = true;
    fellBackToReason = reason;
    const owner = ++epoch;
    transport = { state: "rtc-fallback-ws", reason };
    dispatchAudio({ type: "link", link: "fallback" });
    const pendingDelete = endRtc();
    if (!pendingDelete) {
      reset();
      connectWs();
      return;
    }
    let done = false;
    const finish = () => {
      if (done || owner !== epoch) return;
      done = true;
      clearTimeout(guard);
      reset();
      connectWs();
    };
    const guard = setTimeout(finish, 1e3);
    pendingDelete.then(finish);
  }
  function failRtc(reason, fallback = rtcFallback) {
    if (fallback) {
      fallbackToWs(reason);
      return;
    }
    epoch++;
    endRtc();
    video.hidden = true;
    canvas.hidden = false;
    transport = { state: "rtc-failed", reason };
    dispatchAudio({ type: "link", link: "closed" });
    setStatus(`WebRTC failed: ${reason}`);
  }
  function connectRtc() {
    if (reconnectMode === "grant-ended") return;
    clearTimeout(retryTimer);
    abandonProbe("the viewer connected WebRTC directly");
    epoch++;
    const current = epoch;
    endRtc();
    reset();
    canvas.hidden = true;
    video.hidden = false;
    transport = { state: "rtc-connecting", fallback: rtcFallback };
    dispatchAudio({ type: "link", link: "closed" });
    setStatus("Connecting\u2026 \xB7 WebRTC");
    loadCapabilities();
    connectWhenAudioReady(current, () => void openRtc(current));
  }
  async function openRtc(current) {
    try {
      const config = await rtcConfig();
      if (current !== epoch) return;
      if (!config?.enabled) throw new Error("the engine does not offer WebRTC");
      const { peer, input, events, audioTransceiver } = createPeer(config, true);
      pc = peer;
      channel = input;
      eventsChannel = events.channel;
      liveEvents = events;
      rtcAudioTransceiver = audioTransceiver;
      routeMic();
      peer.ontrack = (e) => {
        if (current !== epoch) return;
        if (e.track.kind === "audio") attachRtcAudio(peer, e.track);
        else video.srcObject = e.streams[0] ?? new MediaStream([e.track]);
      };
      bindRtcSession(peer, rtcFallback, current);
      const session = await negotiate(peer);
      if (current !== epoch) {
        deleteRtc(session);
        return;
      }
      rtcSession = session;
    } catch (error) {
      if (current !== epoch) return;
      failRtc(error.message);
    }
  }
  function canProbeRtc() {
    return transportMode === "auto" && !probeAttempted && !fellBackToWs;
  }
  function maybeProbeRtc() {
    if (!canProbeRtc() || !rtcOffered || probe || audio.video.state !== "active") return;
    if (transport.state !== "ws-live" || transport.rtcProbe !== "idle") return;
    probeRtcUpgrade();
  }
  function abandonProbe(reason) {
    const attempt = probe;
    if (!attempt) return;
    probe = void 0;
    attempt.done = true;
    probeNote = reason;
    clearTimeout(attempt.timer);
    if (attempt.pc) {
      attempt.pc.onconnectionstatechange = null;
      attempt.pc.close();
    }
    if (attempt.session) deleteRtc(attempt.session);
    if (attempt.attached && !pc) video.srcObject = null;
    if (attempt.pc) detachRtcAudio(attempt.pc);
    if (transport.state === "ws-live") transport = { state: "ws-live", rtcProbe: "unavailable" };
  }
  function tryCutOver(attempt) {
    const events = attempt.events;
    if (probe !== attempt || attempt.done || !attempt.connected || !attempt.presenting || !attempt.pc || !events || !attempt.session) return;
    attempt.done = true;
    probe = void 0;
    probeNote = "";
    clearTimeout(attempt.timer);
    retireDecoded();
    reset();
    epoch++;
    clearTimeout(retryTimer);
    const ws = socket;
    socket = void 0;
    if (ws && ws.readyState < WebSocket.CLOSING) ws.close();
    pc = attempt.pc;
    channel = attempt.input;
    eventsChannel = events.channel;
    liveEvents = events;
    events.live = true;
    rtcSession = attempt.session;
    rtcAudioTransceiver = attempt.audioTransceiver;
    generation = events.generation;
    ready = true;
    video.hidden = false;
    canvas.hidden = true;
    transport = { state: "rtc-live", fallback: true };
    if (events.audioState) receiveAudioMessage(events.audioState, "rtc");
    else dispatchAudio({ type: "link", link: "rtc" });
    crossFadeToRtc();
    countPresentedFrames();
    void sampleRtc();
    bindRtcSession(attempt.pc, true, epoch);
    setStatus(`${liveLabel()} \xB7 WebRTC`);
    if (events.cursor) {
      try {
        receiveCursor(events.cursor);
      } catch (error) {
        renderCursor();
      }
    } else {
      renderCursor();
    }
    if (events.clipboard) remoteClipboardChanged(events.generation);
  }
  async function probeRtcUpgrade() {
    if (!canProbeRtc() || probe || !rtcOffered) return;
    if (transport.state !== "ws-live" || transport.rtcProbe !== "idle") return;
    probeAttempted = true;
    transport = { state: "ws-live", rtcProbe: "probing" };
    const current = epoch;
    const attempt = { timer: void 0, connected: false, presenting: false, attached: false, done: false };
    probe = attempt;
    attempt.timer = setTimeout(() => {
      if (probe === attempt) abandonProbe("timed out");
    }, RTC_PROBE_TIMEOUT_MS);
    try {
      const config = await rtcConfig();
      if (probe !== attempt) return;
      if (current !== epoch) {
        abandonProbe("the stream reconnected");
        return;
      }
      if (!config?.enabled) {
        abandonProbe("the engine does not offer WebRTC");
        return;
      }
      const { peer, input, events, audioTransceiver } = createPeer(config, false);
      attempt.pc = peer;
      attempt.input = input;
      attempt.events = events;
      attempt.audioTransceiver = audioTransceiver;
      routeMic();
      peer.ontrack = (e) => {
        if (probe !== attempt) return;
        if (e.track.kind === "audio") {
          attachRtcAudio(peer, e.track);
          return;
        }
        attempt.attached = true;
        video.srcObject = e.streams[0] ?? new MediaStream([e.track]);
      };
      peer.onconnectionstatechange = () => {
        if (probe !== attempt) return;
        if (peer.connectionState === "connected") attempt.connected = true;
        if (peer.connectionState === "failed") {
          abandonProbe(`connection ${peer.connectionState}`);
          return;
        }
        tryCutOver(attempt);
      };
      const session = await negotiate(peer);
      if (probe !== attempt) {
        deleteRtc(session);
        return;
      }
      attempt.session = session;
      tryCutOver(attempt);
    } catch (error) {
      if (probe === attempt) abandonProbe(error.message);
    }
  }
  video.addEventListener("playing", () => {
    const attempt = probe;
    if (attempt) {
      attempt.presenting = true;
      tryCutOver(attempt);
      return;
    }
    if (!isRtcActive()) return;
    ready = true;
    transport = { state: "rtc-live", fallback: rtcFallback };
    countPresentedFrames();
    void sampleRtc();
    setStatus(`${liveLabel()} \xB7 WebRTC`);
  });
  window.addEventListener("pagehide", () => {
    abandonProbe("the page went away");
    endRtc();
  });
  async function rtcStatsSnapshot() {
    const result = { connectionState: pc?.connectionState ?? "closed", transportState: transport.state, transportMode, transport, probe: probeNote || null };
    const reports = await pc?.getStats();
    reports?.forEach((report) => {
      if (report.type === "inbound-rtp" && report.kind === "video") {
        for (const field of RTC_STAT_FIELDS) result[field] = report[field];
        result.mimeType = reports.get(report.codecId)?.mimeType;
      }
      if (report.type === "candidate-pair" && (report.selected || report.nominated && report.state === "succeeded")) {
        result.currentRoundTripTime = report.currentRoundTripTime;
        result.localCandidateType = reports.get(report.localCandidateId)?.candidateType;
        result.remoteCandidateType = reports.get(report.remoteCandidateId)?.candidateType;
      }
    });
    return result;
  }
  window.__relayRtcStats = rtcStatsSnapshot;
  var OPUS_DECODER = { codec: "opus", sampleRate: 48e3, numberOfChannels: 2 };
  var OPUS_ENCODER = { codec: "opus", sampleRate: 48e3, numberOfChannels: 1, opus: { format: "opus", frameDuration: 2e4 } };
  var CROSS_FADE_MS = 15;
  var AUTOPLAY_CHECK_MS = 300;
  var MIC_QUEUE_FRAMES = 6;
  var MIC_ENCODE_QUEUE_LIMIT = 3;
  var VIDEO_RESUME_MS = 5e3;
  var audioElement = document.querySelector("#audio");
  var audioPill = document.querySelector("#audio-pill");
  var micPill = document.querySelector("#mic-pill");
  var micIndicator = document.querySelector("#mic-indicator");
  var micIndicatorLabel = document.querySelector("#mic-indicator-label");
  var audioMute = document.querySelector("#audio-mute");
  var audioVolume = document.querySelector("#audio-volume");
  var audioReason = document.querySelector("#audio-reason");
  var audioBackground = document.querySelector("#audio-background");
  var micStatus = document.querySelector("#mic-status");
  var micReason = document.querySelector("#mic-reason");
  var micMute = document.querySelector("#mic-mute");
  var micBlock = document.querySelector("#mic-block");
  var micDevice = document.querySelector("#mic-device");
  var micProcessing = [
    [document.querySelector("#mic-aec"), "echoCancellation"],
    [document.querySelector("#mic-ns"), "noiseSuppression"],
    [document.querySelector("#mic-agc"), "autoGainControl"]
  ];
  var audioCodec = typeof AudioContext === "function" && typeof AudioWorkletNode === "function" ? void 0 : "none";
  var micFormat = "pcm";
  var audioSupport = audioCodec === void 0 ? probeAudio() : void 0;
  var pendingAudioConnection;
  var audio = newAudioModel();
  async function probeAudio() {
    const check = (codec, config) => codec?.isConfigSupported ? codec.isConfigSupported(config).then((result) => result?.supported === true ? "yes" : "no", () => "no") : Promise.resolve("no");
    const [output, input] = await Promise.all([check(globalThis.AudioDecoder, OPUS_DECODER), check(globalThis.AudioEncoder, OPUS_ENCODER)]);
    micFormat = input === "yes" ? "opus" : "pcm";
    audioCodec = output === "yes" ? "opus" : "pcm";
    audio = newAudioModel(audio);
    renderAudio();
  }
  function newAudioModel(previous) {
    return initialAudio({
      codec: audioCodec ?? "pcm",
      page: isLoopback(location.hostname) ? "loopback" : "remote",
      input: viewOnly ? "viewing" : "controlling",
      permission: previous?.permission,
      settings: previous?.settings ?? storedAudioSettings()
    });
  }
  function streamAudio() {
    return audioCodec === "opus" || audioCodec === "pcm" ? audioCodec : void 0;
  }
  function storedAudioSettings() {
    const settings = {};
    const volume = stored("relay.audio.volume");
    if (volume !== null && Number.isFinite(Number(volume))) settings.volume = clamp(Number(volume), 0, 1);
    const device = stored("relay.audio.device");
    if (device) settings.deviceId = device;
    const background = stored("relay.audio.background");
    if (background === "continue" || background === "pause") settings.background = background;
    for (const [key, name] of [["echoCancellation", "aec"], ["noiseSuppression", "ns"], ["autoGainControl", "agc"]]) {
      const value = stored(`relay.audio.${name}`);
      if (value === "on" || value === "off") settings[key] = value;
    }
    return settings;
  }
  function storeAudioSettings(settings) {
    store("relay.audio.volume", String(settings.volume));
    store("relay.audio.device", settings.deviceId);
    store("relay.audio.background", settings.background);
    store("relay.audio.aec", settings.echoCancellation);
    store("relay.audio.ns", settings.noiseSuppression);
    store("relay.audio.agc", settings.autoGainControl);
  }
  function dispatchAudio(event) {
    const result = reduceAudio(audio, event);
    audio = result.model;
    renderAudio();
    for (const effect of result.effects) runAudioEffect(effect);
  }
  function runAudioEffect(effect) {
    switch (effect.type) {
      case "open-mic":
        openMic2(effect.requestId, effect.constraints);
        return;
      case "stop-mic":
        stopMic(effect.requestId);
        return;
      case "start-grace":
        setTimeout(() => dispatchAudio({ type: "mic-grace-expired", requestId: effect.requestId }), effect.ms);
        return;
      case "start-output":
        startOutput();
        return;
      case "track-mask":
        sendTrackMask(effect.mask);
        return;
      case "release-input":
        release();
        return;
      case "teardown":
        pauseHidden();
        return;
      case "reconnect":
        retry = 0;
        connect();
        return;
    }
  }
  function changeAudioSettings(settings) {
    dispatchAudio({ type: "settings", settings });
    storeAudioSettings(audio.settings);
  }
  var graph;
  var playout;
  var opusDecoder;
  var workletState = "idle";
  function ensureGraph() {
    if (graph) return graph;
    try {
      const context = new AudioContext({ sampleRate: 48e3, latencyHint: "interactive" });
      const gain = context.createGain();
      gain.gain.value = 0;
      gain.connect(context.destination);
      context.onstatechange = () => {
        if (context.state === "running" && audio.autoplay !== "allowed") dispatchAudio({ type: "autoplay", autoplay: "allowed" });
      };
      const created = { context, gain, target: 0, ready: loadPlayout(context, gain) };
      created.ready.catch(() => {
      });
      graph = created;
      renderAudio();
      return created;
    } catch (error) {
      dispatchAudio({ type: "output-failed", reason: error?.message || "no audio context" });
      return void 0;
    }
  }
  async function loadPlayout(context, gain) {
    workletState = "loading";
    const url = URL.createObjectURL(new Blob(['"use strict";\n(() => {\n  var __defProp = Object.defineProperty;\n  var __defNormalProp = (obj, key, value) => key in obj ? __defProp(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value;\n  var __publicField = (obj, key, value) => __defNormalProp(obj, typeof key !== "symbol" ? key + "" : key, value);\n\n  // viewer/audio-worklet.ts\n  var PLAYOUT_TARGET_MS = 60;\n  var PLAYOUT_CAP_MS = 150;\n  var RAMP_MS = 2.5;\n  var PlayoutRing = class {\n    constructor(rate) {\n      __publicField(this, "channels");\n      __publicField(this, "capacity");\n      __publicField(this, "target");\n      __publicField(this, "ramp");\n      __publicField(this, "readIndex", 0);\n      __publicField(this, "writeIndex", 0);\n      __publicField(this, "count", 0);\n      __publicField(this, "currentLevel", "buffering");\n      __publicField(this, "gain", 0);\n      __publicField(this, "underrunCount", 0);\n      __publicField(this, "droppedCount", 0);\n      this.capacity = Math.round(rate * PLAYOUT_CAP_MS / 1e3);\n      this.target = Math.round(rate * PLAYOUT_TARGET_MS / 1e3);\n      this.ramp = Math.max(1, Math.round(rate * RAMP_MS / 1e3));\n      this.channels = [new Float32Array(this.capacity), new Float32Array(this.capacity)];\n    }\n    get level() {\n      return this.currentLevel;\n    }\n    get buffered() {\n      return this.count;\n    }\n    get underruns() {\n      return this.underrunCount;\n    }\n    get dropped() {\n      return this.droppedCount;\n    }\n    push(left, right) {\n      let offset = 0;\n      let length = Math.min(left.length, right.length);\n      if (this.count + length > this.capacity) {\n        const drop = this.count + length - this.target;\n        const fromStored = Math.min(drop, this.count);\n        this.readIndex = (this.readIndex + fromStored) % this.capacity;\n        this.count -= fromStored;\n        const fromChunk = Math.min(drop - fromStored, length);\n        offset = fromChunk;\n        length -= fromChunk;\n        this.droppedCount += fromStored + fromChunk;\n      }\n      for (let i = 0; i < length; i += 1) {\n        const slot = (this.writeIndex + i) % this.capacity;\n        this.channels[0][slot] = left[offset + i];\n        this.channels[1][slot] = right[offset + i];\n      }\n      this.writeIndex = (this.writeIndex + length) % this.capacity;\n      this.count += length;\n    }\n    pull(left, right) {\n      const frames = Math.min(left.length, right.length);\n      if (this.currentLevel === "buffering") {\n        if (this.count < this.target) {\n          left.fill(0, 0, frames);\n          right.fill(0, 0, frames);\n          return;\n        }\n        this.currentLevel = "playing";\n        this.gain = 0;\n      }\n      const available = this.count;\n      const copied = Math.min(frames, available);\n      for (let i = 0; i < copied; i += 1) {\n        const slot = (this.readIndex + i) % this.capacity;\n        left[i] = this.channels[0][slot] * this.gain;\n        right[i] = this.channels[1][slot] * this.gain;\n        this.gain = Math.min(1, this.gain + 1 / this.ramp);\n      }\n      this.readIndex = (this.readIndex + copied) % this.capacity;\n      this.count -= copied;\n      if (available < frames) {\n        const fade = Math.min(copied, this.ramp);\n        for (let i = 0; i < fade; i += 1) {\n          const factor = (fade - i - 1) / fade;\n          left[copied - fade + i] *= factor;\n          right[copied - fade + i] *= factor;\n        }\n        left.fill(0, copied, frames);\n        right.fill(0, copied, frames);\n        this.underrunCount += 1;\n        this.currentLevel = "buffering";\n        this.gain = 0;\n      }\n    }\n    flush() {\n      this.readIndex = 0;\n      this.writeIndex = 0;\n      this.count = 0;\n      this.currentLevel = "buffering";\n      this.gain = 0;\n    }\n  };\n  var MicChunker = class {\n    constructor(frameSize) {\n      __publicField(this, "frameSize", frameSize);\n      __publicField(this, "frame");\n      __publicField(this, "filled", 0);\n      this.frame = new Float32Array(frameSize);\n    }\n    push(channels) {\n      const frames = [];\n      if (!channels.length) return frames;\n      let length = channels[0].length;\n      for (let channel = 1; channel < channels.length; channel += 1) length = Math.min(length, channels[channel].length);\n      const scale = 1 / channels.length;\n      let offset = 0;\n      while (offset < length) {\n        const take = Math.min(length - offset, this.frameSize - this.filled);\n        for (let i = 0; i < take; i += 1) {\n          let sum = 0;\n          for (let channel = 0; channel < channels.length; channel += 1) sum += channels[channel][offset + i];\n          this.frame[this.filled + i] = sum * scale;\n        }\n        this.filled += take;\n        offset += take;\n        if (this.filled === this.frameSize) {\n          frames.push(this.frame.slice());\n          this.filled = 0;\n        }\n      }\n      return frames;\n    }\n  };\n  var RelayPlayoutProcessor = class extends AudioWorkletProcessor {\n    constructor() {\n      super();\n      __publicField(this, "ring");\n      __publicField(this, "scratch", new Float32Array(128));\n      __publicField(this, "lastLevel");\n      this.ring = new PlayoutRing(sampleRate);\n      this.lastLevel = this.ring.level;\n      this.port.onmessage = (event) => {\n        const message = event.data;\n        if (message.type === "frame") this.ring.push(message.left, message.right);\n        else if (message.type === "flush") this.ring.flush();\n      };\n    }\n    process(_inputs, outputs) {\n      const output = outputs[0];\n      if (output && output.length) {\n        const left = output[0];\n        let right = output[1];\n        if (!right) {\n          if (this.scratch.length < left.length) this.scratch = new Float32Array(left.length);\n          right = this.scratch.subarray(0, left.length);\n        }\n        this.ring.pull(left, right);\n      }\n      if (this.ring.level !== this.lastLevel) {\n        this.lastLevel = this.ring.level;\n        this.port.postMessage({\n          type: "level",\n          level: this.ring.level,\n          underruns: this.ring.underruns,\n          dropped: this.ring.dropped,\n          bufferedMs: this.ring.buffered / sampleRate * 1e3\n        });\n      }\n      return true;\n    }\n  };\n  var RelayCaptureProcessor = class extends AudioWorkletProcessor {\n    constructor() {\n      super(...arguments);\n      __publicField(this, "chunker", new MicChunker(Math.round(sampleRate / 50)));\n    }\n    process(inputs) {\n      const input = inputs[0];\n      if (input && input.length) {\n        for (const samples of this.chunker.push(input)) this.port.postMessage({ type: "mic", samples }, [samples.buffer]);\n      }\n      return true;\n    }\n  };\n  registerProcessor("relay-playout", RelayPlayoutProcessor);\n  registerProcessor("relay-capture", RelayCaptureProcessor);\n})();\n'], { type: "text/javascript" }));
    try {
      await context.audioWorklet.addModule(url);
      const node = new AudioWorkletNode(context, "relay-playout", { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2] });
      node.port.onmessage = (e) => {
        if (e.data?.type !== "level" || playout !== node) return;
        dispatchAudio({ type: "playout", level: e.data.level });
      };
      node.connect(gain);
      playout = node;
      workletState = "ready";
      return node;
    } catch (error) {
      workletState = "failed";
      dispatchAudio({ type: "output-failed", reason: "the audio worklet did not load" });
      throw error;
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  function startOutput() {
    const current = ensureGraph();
    if (!current) return;
    if (current.context.state !== "running") {
      current.context.resume().catch(() => {
      });
      setTimeout(() => {
        if (graph === current && current.context.state !== "running" && audible(audio)) dispatchAudio({ type: "autoplay", autoplay: "blocked" });
      }, AUTOPLAY_CHECK_MS);
    }
    playRtcAudio();
  }
  function rampGain(current, value) {
    if (current.target === value) return;
    current.target = value;
    const param = current.gain.gain, now = current.context.currentTime;
    param.cancelScheduledValues(now);
    param.setValueAtTime(param.value, now);
    param.linearRampToValueAtTime(value, now + CROSS_FADE_MS / 1e3);
  }
  function receiveAudioMessage(message, link) {
    try {
      if (message.type === "audioState") receiveAudioState(message, link);
      else receiveAudio(message);
    } catch (error) {
      failAudio(error?.message || String(error));
    }
  }
  function failAudio(reason) {
    try {
      clearAudioStream("close-first");
      dispatchAudio({ type: "output-failed", reason });
    } catch (error) {
    }
  }
  function receiveAudio(message) {
    if (!audible(audio) || isRtcActive() || !playout) return;
    if (message.format === "pcm-s16le") {
      const frames = message.data.byteLength >> 2, view = new DataView(message.data.buffer, message.data.byteOffset, frames * 4);
      const left = new Float32Array(frames), right = new Float32Array(frames);
      for (let i = 0; i < frames; i++) {
        left[i] = view.getInt16(i * 4, true) / 32768;
        right[i] = view.getInt16(i * 4 + 2, true) / 32768;
      }
      postPlayout(left, right);
      return;
    }
    if (!opusDecoder || opusDecoder.state === "closed") opusDecoder = createOpusDecoder();
    opusDecoder.decode(new EncodedAudioChunk({ type: "key", timestamp: message.timestamp, data: message.data }));
  }
  function createOpusDecoder() {
    const decoder2 = new AudioDecoder({
      output(data) {
        try {
          if (decoder2 !== opusDecoder) return;
          const left = new Float32Array(data.numberOfFrames), right = new Float32Array(data.numberOfFrames);
          data.copyTo(left, { planeIndex: 0, format: "f32-planar" });
          if (data.numberOfChannels > 1) data.copyTo(right, { planeIndex: 1, format: "f32-planar" });
          else right.set(left);
          postPlayout(left, right);
        } finally {
          data.close();
        }
      },
      error(error) {
        if (opusDecoder === decoder2) failAudio(error?.message || "the Opus decoder failed");
      }
    });
    decoder2.configure(OPUS_DECODER);
    return decoder2;
  }
  function postPlayout(left, right) {
    playout?.port.postMessage({ type: "frame", left, right }, [left.buffer, right.buffer]);
  }
  function flushPlayout() {
    playout?.port.postMessage({ type: "flush" });
  }
  function clearAudioStream(order) {
    if (order === "flush-first") flushPlayout();
    const decoder2 = opusDecoder;
    if (order === "close-first") opusDecoder = void 0;
    if (decoder2 && decoder2.state !== "closed") decoder2.close();
    if (order === "close-first") flushPlayout();
    else opusDecoder = void 0;
  }
  function resetAudioStream() {
    clearAudioStream("flush-first");
    micSequence = 0;
  }
  function receiveAudioState(message, link) {
    if (audio.host?.generation !== message.generation) micSequence = 0;
    const { type, ...snapshot } = message;
    dispatchAudio({ type: "host", link, ...snapshot });
  }
  function sendTrackMask(mask) {
    const host = audio.host;
    if (!host) return;
    try {
      if (isRtcActive()) {
        if (eventsChannel?.readyState === "open") eventsChannel.send(encodeTrackMask(mask, liveEvents?.generation || host.generation));
      } else if (socket?.readyState === WebSocket.OPEN) {
        socket.send(encodeTrackMask(mask, host.generation));
        watchVideoResume(mask);
      }
    } catch (error) {
    }
  }
  function watchVideoResume(mask) {
    clearTimeout(deadline);
    if (!mask.video) return;
    const owner = epoch;
    deadline = setTimeout(() => {
      if (owner === epoch && audio.video.state === "resuming") fail("Video did not resume; reconnecting");
    }, VIDEO_RESUME_MS);
  }
  var micTracks = /* @__PURE__ */ new Map();
  var micCapture;
  var micSequence = 0;
  var senderTracks = /* @__PURE__ */ new WeakMap();
  function openMic2(requestId, constraints) {
    const devices = globalThis.navigator?.mediaDevices;
    if (!devices?.getUserMedia) {
      dispatchAudio({ type: "mic-error", requestId, reason: "this browser cannot open a microphone here" });
      return;
    }
    let request;
    try {
      request = devices.getUserMedia({ audio: constraints, video: false });
    } catch (error) {
      dispatchAudio({ type: "mic-error", requestId, reason: error?.message || String(error) });
      return;
    }
    request.then((stream) => {
      const [track] = stream.getAudioTracks();
      for (const other of stream.getTracks()) if (other !== track) other.stop();
      if (!track) {
        dispatchAudio({ type: "mic-error", requestId, reason: "no microphone track" });
        return;
      }
      micTracks.set(requestId, track);
      track.addEventListener("ended", () => dispatchAudio({ type: "mic-ended", requestId }));
      dispatchAudio({ type: "mic-opened", requestId });
      refreshDevices();
    }, (error) => {
      const denied = error?.name === "NotAllowedError" || error?.name === "SecurityError";
      dispatchAudio(denied ? { type: "mic-denied", requestId } : { type: "mic-error", requestId, reason: error?.message || String(error) });
    });
  }
  function stopMic(requestId) {
    const track = micTracks.get(requestId);
    micTracks.delete(requestId);
    if (micCapture && micCapture.track === track) stopCapture();
    track?.stop();
    routeMic();
  }
  function sendingTrack() {
    const mic = audio.mic;
    return mic.state === "live" && mic.link === "attached" ? micTracks.get(mic.requestId) ?? null : null;
  }
  function routeMic() {
    const track = sendingTrack(), wsTrack = track && !isRtcActive() ? track : null;
    if (micCapture && micCapture.track !== wsTrack) stopCapture();
    if (wsTrack && !micCapture) startCapture(wsTrack);
    syncSender(rtcAudioTransceiver, track);
    syncSender(probe?.audioTransceiver, track);
  }
  function syncSender(transceiver, track) {
    const sender = transceiver?.sender;
    if (!sender || transceiver.direction !== "sendrecv" || (senderTracks.get(sender) ?? null) === track) return;
    senderTracks.set(sender, track);
    sender.replaceTrack(track).catch(() => {
    });
  }
  function startCapture(track) {
    const current = ensureGraph();
    if (!current) return;
    const capture = { track, timestamp: 0 };
    micCapture = capture;
    current.ready.then(() => {
      if (micCapture !== capture) return;
      try {
        capture.source = new MediaStreamAudioSourceNode(current.context, { mediaStream: new MediaStream([track]) });
        capture.node = new AudioWorkletNode(current.context, "relay-capture", { numberOfInputs: 1, numberOfOutputs: 1 });
        capture.node.port.onmessage = (e) => {
          if (micCapture === capture && e.data?.type === "mic") sendMic(capture, e.data.samples);
        };
        capture.source.connect(capture.node);
        capture.node.connect(current.context.destination);
        if (micFormat === "opus") capture.encoder = createMicEncoder();
      } catch (error) {
        if (micCapture === capture) stopCapture();
      }
    }, () => {
    });
  }
  function createMicEncoder() {
    try {
      const encoder = new AudioEncoder({
        output(chunk) {
          const bytes = new Uint8Array(chunk.byteLength);
          chunk.copyTo(bytes);
          sendMicPacket(bytes, "opus");
        },
        error() {
          if (micCapture?.encoder === encoder) micCapture.encoder = void 0;
        }
      });
      encoder.configure(OPUS_ENCODER);
      return encoder;
    } catch (error) {
      return void 0;
    }
  }
  function stopCapture() {
    const capture = micCapture;
    micCapture = void 0;
    if (!capture) return;
    if (capture.node) capture.node.port.onmessage = null;
    capture.source?.disconnect();
    capture.node?.disconnect();
    if (capture.encoder && capture.encoder.state !== "closed") capture.encoder.close();
  }
  function sendMic(capture, samples2) {
    if (!micSending(audio) || isRtcActive()) return;
    const encoder = capture.encoder;
    if (!encoder) {
      const bytes = new Uint8Array(samples2.length * 2), view = new DataView(bytes.buffer);
      for (let i = 0; i < samples2.length; i++) view.setInt16(i * 2, Math.round(clamp(samples2[i], -1, 1) * 32767), true);
      sendMicPacket(bytes, "pcm");
      return;
    }
    if (encoder.encodeQueueSize >= MIC_ENCODE_QUEUE_LIMIT) return;
    try {
      const data = new AudioData({ format: "f32-planar", sampleRate: 48e3, numberOfFrames: samples2.length, numberOfChannels: 1, timestamp: capture.timestamp, data: samples2 });
      capture.timestamp += Math.round(samples2.length * 1e6 / 48e3);
      encoder.encode(data);
      data.close();
    } catch (error) {
      capture.encoder = void 0;
      if (encoder.state !== "closed") encoder.close();
    }
  }
  function sendMicPacket(bytes, format) {
    const host = audio.host;
    if (!host || !micSending(audio) || isRtcActive() || socket?.readyState !== WebSocket.OPEN) return;
    const sequence2 = micSequence >= 4294967295 ? 1 : micSequence + 1;
    const packet = encodeAudioMic(bytes, host.generation, sequence2, format === "pcm");
    if (socket.bufferedAmount > packet.byteLength * MIC_QUEUE_FRAMES) return;
    micSequence = sequence2;
    try {
      socket.send(packet);
    } catch (error) {
    }
  }
  var rtcAudioTransceiver;
  var rtcAudioPeer;
  var rtcFade = 1;
  function attachRtcAudio(peer, track) {
    rtcAudioPeer = peer;
    audioElement.srcObject = new MediaStream([track]);
    renderAudio();
    playRtcAudio();
  }
  function detachRtcAudio(peer) {
    if (rtcAudioPeer !== peer) return;
    rtcAudioPeer = void 0;
    audioElement.srcObject = null;
  }
  function playRtcAudio() {
    if (!audioElement.srcObject || typeof audioElement.play !== "function") return;
    audioElement.play().catch((error) => {
      if (error?.name === "NotAllowedError" && audible(audio)) dispatchAudio({ type: "autoplay", autoplay: "blocked" });
    });
  }
  function crossFadeToRtc() {
    rtcFade = 0;
    renderAudio();
    for (let step = 1; step <= 3; step++) {
      setTimeout(() => {
        rtcFade = step / 3;
        audioElement.volume = clamp(audio.settings.volume * rtcFade, 0, 1);
      }, CROSS_FADE_MS * step / 3);
    }
    setTimeout(() => {
      if (isRtcActive()) flushPlayout();
    }, CROSS_FADE_MS * 2);
  }
  audioElement.addEventListener("playing", () => {
    if (isRtcActive() && audible(audio)) dispatchAudio({ type: "playout", level: "playing" });
  });
  audioElement.addEventListener("pause", () => {
    if (isRtcActive() && audible(audio)) playRtcAudio();
  });
  function setText(element, text) {
    if (element.textContent !== text) element.textContent = text;
  }
  function renderAudio() {
    const view = audioView(audio), settings = effectiveSettings(audio), volume = audio.settings.volume;
    if (graph) rampGain(graph, audible(audio) && !isRtcActive() ? volume : 0);
    audioElement.muted = !(audible(audio) && isRtcActive());
    audioElement.volume = clamp(volume * rtcFade, 0, 1);
    audioPill.hidden = view.output.pill === "none";
    setText(audioPill, view.output.pill === "unmute" ? "Unmute desktop audio" : "Turn on audio");
    micPill.hidden = view.mic.pill === "none";
    setText(micPill, view.mic.pill === "retry" ? "Retry microphone" : "Allow microphone");
    micIndicator.hidden = view.mic.indicator === "none";
    micIndicator.setAttribute("data-state", view.mic.indicator);
    setText(micIndicatorLabel, view.mic.indicator === "muted" ? "Mic muted" : "Mic live");
    const outputDisabled = view.output.controls === "disabled", micDisabled = view.mic.controls === "disabled";
    audioMute.disabled = outputDisabled;
    audioMute.setAttribute("aria-pressed", String(view.output.muted === "muted"));
    setText(audioMute, view.output.muted === "muted" ? "Unmute" : "Mute");
    audioVolume.disabled = outputDisabled;
    audioVolume.value = String(Math.round(volume * 100));
    setText(audioReason, view.output.reason);
    audioBackground.checked = settings.background === "continue";
    setText(micStatus, view.mic.label);
    setText(micReason, view.mic.reason);
    micMute.disabled = micDisabled || !micOpen(audio);
    micMute.setAttribute("aria-pressed", String(view.mic.mute === "unmute"));
    setText(micMute, view.mic.mute === "unmute" ? "Unmute mic" : "Mute mic");
    micBlock.disabled = micDisabled;
    micBlock.setAttribute("aria-pressed", String(view.mic.block === "unblock"));
    setText(micBlock, view.mic.block === "unblock" ? "Unblock mic" : "Block mic");
    micDevice.disabled = micDisabled;
    micDevice.value = audio.settings.deviceId;
    for (const [input, key] of micProcessing) {
      input.checked = settings[key];
      input.disabled = micDisabled;
    }
    routeMic();
  }
  function refreshDevices() {
    const devices = globalThis.navigator?.mediaDevices;
    devices?.enumerateDevices?.().then((list) => {
      const options = [new Option("Default microphone", "")];
      list.filter((device) => device.kind === "audioinput" && device.deviceId && device.deviceId !== "default").forEach((device, index) => options.push(new Option(device.label || `Microphone ${index + 1}`, device.deviceId)));
      micDevice.replaceChildren(...options);
      micDevice.value = audio.settings.deviceId;
    }, () => {
    });
  }
  function watchMicPermission() {
    const permissions = globalThis.navigator?.permissions;
    permissions?.query?.({ name: "microphone" }).then((status2) => {
      const apply = () => dispatchAudio({ type: "permission", permission: status2.state === "granted" ? "granted" : status2.state === "denied" ? "denied" : "prompt" });
      apply();
      status2.onchange = apply;
    }, () => {
    });
  }
  function pauseHidden() {
    release();
    epoch++;
    retireDecoded();
    if (socket) socket.close();
    abandonProbe("the page was hidden");
    endRtc();
    reset();
    clearTimeout(retryTimer);
    resetAudioStream();
    dispatchAudio({ type: "link", link: "closed" });
    if (reconnectMode === "automatic") setStatus("Paused while hidden");
  }
  window.__relayAudio = () => ({ model: audio, worklet: workletState });
  function connectWhenAudioReady(owner, open) {
    if (audioCodec === void 0) pendingAudioConnection = { epoch: owner, open };
    else open();
  }
  function connect() {
    if ((transportMode === "rtc" || transportMode === "rtc-only") && !fellBackToWs) {
      connectRtc();
      return;
    }
    connectWs();
  }
  function connectWs() {
    endRtc();
    video.hidden = true;
    canvas.hidden = false;
    if (reconnectMode === "grant-ended") return;
    reconnectMode = "automatic";
    clearTimeout(retryTimer);
    abandonProbe("the WebSocket stream restarted");
    epoch++;
    const current = epoch;
    if (socket && socket.readyState < WebSocket.CLOSING) {
      release();
      retireDecoded();
      socket.close();
    }
    reset();
    resetAudioStream();
    dispatchAudio({ type: "link", link: "closed" });
    transport = fellBackToWs ? { state: "rtc-fallback-ws", reason: fellBackToReason } : { state: "ws-connecting" };
    setStatus("Connecting\u2026");
    connectWhenAudioReady(current, () => openWs(current));
  }
  function openWs(current) {
    const withVideo = audio.video.state === "active" || !streamAudio();
    if (withVideo && (!("VideoDecoder" in window) || !("EncodedVideoChunk" in window))) {
      setStatus("WebCodecs unavailable in this browser");
      return;
    }
    const sync = access === "owner";
    const path = streamPath({
      view: viewOnly,
      take: !viewOnly && takeRequested,
      clipboard: !viewOnly && sync,
      audio: streamAudio(),
      video: withVideo ? void 0 : false
    });
    takeRequested = false;
    const target = socketTarget(NOMAD_COMPUTER, path, accessToken);
    socket = new WebSocket(target.url, target.protocols);
    transportBroken = false;
    loadCapabilities();
    const ws = socket;
    ws.binaryType = "arraybuffer";
    let opened = false;
    ws.onopen = () => {
      opened = true;
      if (current !== epoch) return;
      if (!fellBackToWs) {
        transport = { state: "ws-live", rtcProbe: canProbeRtc() ? "idle" : "unavailable" };
        maybeProbeRtc();
      }
      if (audio.video.state !== "active") {
        setStatus(audioView(audio).status ?? "Waiting for frame\u2026");
        return;
      }
      setStatus("Waiting for frame\u2026");
      deadline = setTimeout(() => {
        if (current === epoch) fail("First frame timed out; reconnecting");
      }, 5e3);
    };
    ws.onmessage = (e) => {
      if (current !== epoch || ws.readyState !== WebSocket.OPEN) return;
      try {
        if (!(e.data instanceof ArrayBuffer)) throw new Error("Invalid frame length");
        const message = parseMessage(e.data);
        if (message.type === "cursor") {
          receiveCursor(message);
          return;
        }
        if (message.type === "clipboard") {
          remoteClipboardChanged(message.generation);
          return;
        }
        if (message.type === "audioState" || message.type === "audio") {
          receiveAudioMessage(message, "ws");
          return;
        }
        if (message.type !== "frame") throw new Error("Invalid frame header");
        const { generation: gen, sequence: seq, keyframe, width, height, timestamp, data } = message;
        if (keyframe && audio.video.state === "resuming") dispatchAudio({ type: "video-resumed" });
        if (generation && gen < generation) throw new Error("Stale generation");
        if (gen !== generation) {
          reset();
          generation = gen;
          if (!keyframe || seq !== 1) {
            throw new Error("Generation must start with a keyframe");
          }
        }
        if (seq !== sequence + 1 || timestamp <= lastTimestamp || pending.size >= 360 || stats.pendingBytes + data.byteLength > MAX_BYTES_IN_FLIGHT) throw new Error("Unexpected frame sequence or queue limit");
        sequence = seq;
        lastTimestamp = timestamp;
        stats.received++;
        stats.bytes += data.byteLength;
        const arrived = performance.now();
        pending.set(timestamp, { gen, seq, bytes: data.byteLength, arrived, timestamp, base: observeArrival(timestamp, arrived) });
        stats.outstanding = pending.size;
        stats.pendingBytes += data.byteLength;
        stats.pendingHighWater = Math.max(stats.pendingHighWater, pending.size);
        watchPending(current);
        if (!decoder) {
          if (canvas.width !== width || canvas.height !== height) {
            canvas.width = width;
            canvas.height = height;
            canvas.style.setProperty("--w", String(width));
            canvas.style.setProperty("--h", String(height));
            syncSize();
          }
          const config = { codec: h264Codec(data), codedWidth: width, codedHeight: height, optimizeForLatency: true };
          const instance = new VideoDecoder({
            output(frame) {
              let retained = false;
              try {
                if (current !== epoch || decoder !== instance) return;
                const item = pending.get(frame.timestamp);
                if (!item || item.gen !== generation) {
                  throw new Error("Unexpected decoded frame");
                }
                retained = true;
                pending.delete(frame.timestamp);
                stats.pendingBytes -= item.bytes;
                stats.outstanding = pending.size;
                item.frame = frame;
                if (!presentDecoded(item)) return;
                watchPending(current);
              } catch (error) {
                fail(`Draw failed: ${error.message}`);
              } finally {
                if (!retained) frame.close();
              }
            },
            error(error) {
              if (current === epoch && decoder === instance) fail(`Decode failed: ${error.message}`);
            }
          });
          decoder = instance;
          decoder.configure(config);
        }
        decoder.decode(
          new EncodedVideoChunk({ type: keyframe ? "key" : "delta", timestamp, data })
        );
      } catch (error) {
        if (current === epoch) fail(error.message);
      }
    };
    ws.onerror = () => {
      if (current !== epoch || !(opened || ready)) return;
      transportBroken = true;
      setStatus("Connection error");
    };
    ws.onclose = (e) => {
      if (current !== epoch) return;
      reset();
      resetAudioStream();
      dispatchAudio({ type: "link", link: "closed" });
      if (access !== "owner" && e.code === 1008 && e.reason === "grant ended") {
        reconnectMode = "grant-ended";
        setStatus("Viewer link expired or was revoked");
        return;
      }
      if (e.code === CLOSE_TAKEN || e.code === CLOSE_BUSY) retry = 0;
      if ((!opened || e.code === CLOSE_TAKEN || e.code === CLOSE_BUSY) && !viewOnly) {
        viewOnly = true;
        applyControl();
        if (e.code === CLOSE_BUSY) {
          setStatus("Control busy \xB7 connecting view-only");
          connect();
          return;
        }
      }
      if (document.hidden && audio.video.state !== "suspended") {
        setStatus("Paused while hidden");
        return;
      }
      if (retry >= 5) {
        setStatus(status.textContent + " \xB7 reconnect manually");
        return;
      }
      const delay = Math.min(1e3 * 2 ** retry++, 8e3);
      if (e.code === CLOSE_TAKEN) setStatus("Control changed \xB7 reconnecting view-only");
      setStatus(status.textContent + ` \xB7 retrying in ${delay / 1e3}s`);
      retryTimer = setTimeout(connect, delay);
      checkAccess(current);
    };
  }
  function position(e) {
    pointerPosition = { clientX: e.clientX, clientY: e.clientY, pointerType: e.pointerType };
    renderCursor();
    const [r, w, h] = isRtcActive() ? videoRect() : [canvas.getBoundingClientRect(), canvas.width, canvas.height];
    if (r.width <= 0 || r.height <= 0) return;
    const px = clamp(Math.floor((e.clientX - r.left) * w / r.width), 0, w - 1);
    const py = clamp(Math.floor((e.clientY - r.top) * h / r.height), 0, h - 1);
    x = px / (w - 1);
    y = py / (h - 1);
  }
  function handleKeyDown(e) {
    if (!isPasteShortcut(e)) retryPendingRemoteCopy();
    const code = mapKey(keys[e.code]);
    if (!code) return;
    if (paste.state !== "idle" && e.repeat && e.code === "KeyV" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      return;
    }
    if (!e.repeat && holdBackPaste(e, code)) return;
    e.preventDefault();
    syncCaps(e);
    if (e.code === "CapsLock") return;
    if (e.repeat || held.has(code)) return;
    if (!holdKey(code)) return;
    if (clipboardAvailable && !e.altKey && (e.ctrlKey || e.metaKey) && (e.code === "KeyC" || e.code === "KeyX")) {
      expectRemoteCopy();
    }
    held.add(code);
    if (code < 224) releaseLatched();
  }
  function handleKeyUp(e) {
    const code = mapKey(keys[e.code]);
    if (!code) return;
    e.preventDefault();
    syncCaps(e);
    if (e.code === "CapsLock") return;
    if (!held.delete(code)) return;
    if (!dropLatch(code)) releaseKey(code);
  }
  if (clipboardSink) {
    clipboardSink.addEventListener("keydown", handleKeyDown);
    clipboardSink.addEventListener("keyup", handleKeyUp);
    clipboardSink.addEventListener("blur", (e) => {
      if (focusingSink || document.activeElement === canvas || document.activeElement === video || e.relatedTarget === canvas || e.relatedTarget === video) return;
      release();
    });
  }
  var buttonMap = { 0: 1, 1: 2, 2: 3 };
  var WHEEL_LINES_PER_NOTCH = 3;
  var WHEEL_PIXELS_PER_NOTCH = 100;
  var wheelRemainder = [0, 0];
  function wheelNotches(e, axis) {
    const legacy = axis ? e.wheelDeltaX : e.wheelDeltaY;
    if (typeof legacy === "number" && legacy !== 0) return -legacy / 120;
    const delta = axis ? e.deltaX : e.deltaY;
    if (e.deltaMode === 1) return delta / WHEEL_LINES_PER_NOTCH;
    if (e.deltaMode === 2) return delta;
    return delta / WHEEL_PIXELS_PER_NOTCH;
  }
  function focusSurface() {
    (isRtcActive() ? video : canvas).focus();
  }
  function bindSurface(surface) {
    surface.addEventListener("keydown", handleKeyDown);
    surface.addEventListener("keyup", handleKeyUp);
    surface.addEventListener("pointermove", (e) => {
      position(e);
      sendInput({ type: "pointerMove", x, y });
    });
    surface.addEventListener("pointerleave", () => {
      pointerPosition = null;
      renderCursor();
    });
    surface.addEventListener("pointerdown", (e) => {
      const button = buttonMap[e.button];
      if (!button) return;
      e.preventDefault();
      showPanel(null);
      surface.focus();
      retryPendingRemoteCopy();
      position(e);
      buttons |= 1 << button - 1;
      surface.setPointerCapture(e.pointerId);
      sendInput({ type: "buttonDown", button, x, y });
    });
    surface.addEventListener("pointerup", (e) => {
      const button = buttonMap[e.button];
      if (!button) return;
      e.preventDefault();
      position(e);
      buttons &= ~(1 << button - 1);
      sendInput({ type: "buttonUp", button, x, y });
      if (!buttons && surface.hasPointerCapture(e.pointerId)) {
        surface.releasePointerCapture(e.pointerId);
      }
    });
    surface.addEventListener("pointercancel", release);
    surface.addEventListener("lostpointercapture", () => {
      if (buttons) release();
    });
    surface.addEventListener("contextmenu", (e) => e.preventDefault());
    surface.addEventListener("wheel", (e) => {
      e.preventDefault();
      position(e);
      for (const axis of [0, 1]) {
        if (!(axis ? e.deltaX : e.deltaY)) continue;
        const notches = wheelNotches(e, axis);
        if (Math.sign(notches) !== Math.sign(wheelRemainder[axis])) wheelRemainder[axis] = 0;
        wheelRemainder[axis] += notches;
        const whole = Math.trunc(wheelRemainder[axis]);
        if (!whole) continue;
        wheelRemainder[axis] -= whole;
        sendInput({ type: "wheel", axis: axis ? "horizontal" : "vertical", delta: clamp(whole * 120, -1200, 1200), x, y });
      }
    }, { passive: false });
    surface.addEventListener("blur", () => {
      if (focusingSink || clipboardSink && document.activeElement === clipboardSink) return;
      release();
    });
    surface.addEventListener("focus", renderCursor);
  }
  bindSurface(canvas);
  bindSurface(video);
  new ResizeObserver(renderCursor).observe(canvas);
  window.addEventListener("scroll", renderCursor, { passive: true });
  window.addEventListener("blur", () => {
    release();
    pointerPosition = null;
    renderCursor();
  });
  var METRICS_UNAVAILABLE = "Cgroup CPU (one core): unavailable \xB7 Cgroup RAM: unavailable";
  var hudTimer;
  var hudGeneration = 0;
  var metricsRequest;
  var configuredFps = 0;
  var activeEncoder = "";
  var activeTransferTier = null;
  function transportLabel() {
    return isRtcActive() ? "WebRTC" : "WS";
  }
  function hudText(fps, mbps, metrics) {
    const live = isRtcActive();
    const width = live ? video.videoWidth || rtcWidth || canvas.width : canvas.width;
    const height = live ? video.videoHeight || rtcHeight || canvas.height : canvas.height;
    const encoder = [activeEncoder, activeTransferTier === null ? "" : `tier ${activeTransferTier}`].filter(Boolean).join(" \xB7 ");
    const stream = `Stream ${width}x${height}${configuredFps ? ` @ ${configuredFps} fps` : ""}${encoder ? ` \xB7 ${encoder}` : ""} \xB7 ${transportLabel()}`;
    return `${stream} \xB7 Drawn FPS: ${fps.toFixed(1)} \xB7 Stream Mbps: ${mbps.toFixed(2)} \xB7 ${metrics}`;
  }
  function loadCapabilities() {
    if (access !== "owner") return;
    fetch("/capabilities", { cache: "no-store", redirect: "error", headers: authHeaders() }).then((response) => response.ok ? response.json() : null).then((data) => {
      if (Number.isFinite(data?.fps) && data.fps > 0) configuredFps = data.fps;
      if (typeof data?.encoder === "string") activeEncoder = data.encoder;
      if (typeof data?.transfer_tier === "string" || typeof data?.transfer_tier === "number") activeTransferTier = data.transfer_tier;
      clipboardAvailable = data?.clipboard === true;
      rtcOffered = data?.rtc === true;
      applyControl();
      maybeProbeRtc();
    }).catch(() => {
    });
  }
  function startHud() {
    clearInterval(hudTimer);
    const gen = ++hudGeneration;
    let previousTime = performance.now(), previousDrawn = stats.drawn, previousBytes = stats.bytes, previousCpu, previousCpuTime = 0, metrics = METRICS_UNAVAILABLE;
    hudTimer = setInterval(async () => {
      if (isRtcActive()) {
        await sampleRtc();
        if (gen !== hudGeneration || document.hidden) return;
      }
      const now = performance.now(), seconds = Math.max((now - previousTime) / 1e3, 1e-3);
      const fps = (stats.drawn - previousDrawn) / seconds;
      const mbps = (stats.bytes - previousBytes) * 8 / seconds / 1e6;
      document.querySelector("#hud").textContent = hudText(fps, mbps, metrics);
      previousTime = now;
      previousDrawn = stats.drawn;
      previousBytes = stats.bytes;
      if (access === "owner" && !metricsRequest && !document.querySelector("#stats").hidden) {
        const controller = metricsRequest = new AbortController();
        const timer = setTimeout(() => controller.abort(), 2e3);
        fetch("/metrics", { cache: "no-store", signal: controller.signal, redirect: "error", headers: authHeaders() }).then((response) => {
          if (!response.ok) throw new Error("Metrics unavailable");
          return response.json();
        }).then((data) => {
          const time = performance.now();
          if (![data.usage_usec, data.memory_current, data.inactive_file].every((n) => Number.isFinite(n) && n >= 0)) {
            throw new Error("Invalid metrics");
          }
          const cpu = previousCpu !== void 0 && data.usage_usec >= previousCpu && time > previousCpuTime ? `${((data.usage_usec - previousCpu) / ((time - previousCpuTime) * 1e3) * 100).toFixed(1)}%` : "unavailable";
          const ram = (Math.max(0, data.memory_current - data.inactive_file) / 1048576).toFixed(1);
          metrics = `Cgroup CPU (one core): ${cpu} \xB7 Cgroup RAM: ${ram} MiB`;
          previousCpu = data.usage_usec;
          previousCpuTime = time;
        }).catch(() => {
          metrics = METRICS_UNAVAILABLE;
          previousCpu = void 0;
        }).finally(() => {
          clearTimeout(timer);
          if (metricsRequest === controller) metricsRequest = null;
        });
      }
    }, 1e3);
  }
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      hudGeneration++;
      clearInterval(hudTimer);
      metricsRequest?.abort();
      metricsRequest = null;
      document.querySelector("#hud").textContent = hudText(0, 0, METRICS_UNAVAILABLE);
      dispatchAudio({ type: "hidden" });
      if (audio.video.state !== "suspended") return;
      clearTimeout(deadline);
      abandonProbe("the page was hidden");
      setStatus(audioView(audio).status);
    } else {
      startHud();
      dispatchAudio({ type: "visible" });
      if (audio.video.state === "resuming") setStatus(audioView(audio).status);
    }
  });
  function checkAccess(current) {
    if (access !== "owner") return;
    fetch("/capabilities", { cache: "no-store", redirect: "error", headers: authHeaders() }).then((response) => {
      if (response.status !== 401 || current !== epoch) return;
      clearTimeout(retryTimer);
      setStatus(accessToken ? "Access token rejected" : "Access token required");
      setExpanded(true);
      showPanel("connection", true);
      document.querySelector("#access-token").focus();
    }).catch(() => {
    });
  }
  function stored(key) {
    try {
      return localStorage.getItem(key);
    } catch (error) {
      return null;
    }
  }
  function store(key, value) {
    try {
      localStorage.setItem(key, value);
    } catch (error) {
    }
  }
  var scaleButtons = {
    fit: document.querySelector('[data-scale="fit"]'),
    actual: document.querySelector('[data-scale="actual"]'),
    sharp: document.querySelector('[data-scale="sharp"]')
  };
  var scaleMode = stored("relay.scale") === "actual" ? "actual" : "fit";
  var sharpPixels = stored("relay.sharp") === "1";
  var dprQuery;
  function syncSize() {
    if (scaleMode !== "actual") {
      canvas.style.width = canvas.style.height = "";
      return;
    }
    const ratio = window.devicePixelRatio || 1;
    canvas.style.width = `${canvas.width / ratio}px`;
    canvas.style.height = `${canvas.height / ratio}px`;
  }
  function applyScale() {
    document.body.classList.toggle("actual", scaleMode === "actual");
    canvas.style.imageRendering = sharpPixels ? "pixelated" : "";
    scaleButtons.fit.setAttribute("aria-pressed", String(scaleMode === "fit"));
    scaleButtons.actual.setAttribute("aria-pressed", String(scaleMode === "actual"));
    scaleButtons.sharp.setAttribute("aria-pressed", String(sharpPixels));
    syncSize();
    renderCursor();
  }
  function setScale(mode) {
    scaleMode = mode === "actual" ? "actual" : "fit";
    store("relay.scale", scaleMode);
    applyScale();
  }
  function toggleSharp() {
    sharpPixels = !sharpPixels;
    store("relay.sharp", sharpPixels ? "1" : "0");
    applyScale();
  }
  function watchDpr() {
    syncSize();
    dprQuery?.removeEventListener?.("change", watchDpr);
    dprQuery = window.matchMedia?.(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
    dprQuery?.addEventListener?.("change", watchDpr);
  }
  window.addEventListener("resize", watchDpr);
  var metaButton = document.querySelector("#meta-ctrl");
  function applyMeta() {
    metaButton.setAttribute("aria-pressed", String(metaAsCtrl));
  }
  function toggleMeta() {
    release();
    metaAsCtrl = !metaAsCtrl;
    store("relay.metaCtrl", metaAsCtrl ? "1" : "0");
    applyMeta();
  }
  var toolbar = document.querySelector("#toolbar");
  var toggle = document.querySelector("#toolbar-toggle");
  var actions = document.querySelector("#toolbar-actions");
  var dot = document.querySelector("#dot");
  var panels = { keys: document.querySelector("#keys-panel"), connection: document.querySelector("#connection-panel") };
  panels.scale = document.querySelector("#scale-panel");
  panels.clipboard = document.querySelector("#clipboard-panel");
  panels.audio = document.querySelector("#audio-panel");
  function showPanel(name, open = panels[name]?.hidden) {
    for (const [key, panel] of Object.entries(panels)) {
      panel.hidden = !(key === name && open);
      toolbar.querySelector(`[data-action="${key}"]`).setAttribute("aria-expanded", String(!panel.hidden));
    }
  }
  function setExpanded(open) {
    actions.hidden = !open;
    toolbar.classList.toggle("open", open);
    toggle.setAttribute("aria-expanded", String(open));
    if (!open) showPanel(null);
  }
  function applyControl() {
    const button = actions.querySelector('[data-action="control"]');
    button.hidden = access === "watch";
    const label = viewOnly ? "Take control" : "Release control";
    button.setAttribute("aria-pressed", String(!viewOnly));
    button.setAttribute("aria-label", label);
    button.setAttribute("title", label);
    const clipboard2 = actions.querySelector('[data-action="clipboard"]');
    clipboard2.hidden = viewOnly || !clipboardAvailable || !navigator.clipboard;
    if (clipboard2.hidden && !panels.clipboard.hidden) showPanel(null);
    const input = viewOnly ? "viewing" : "controlling";
    if (audio.input !== input) dispatchAudio({ type: "input", input });
  }
  function setViewOnly(next) {
    if (reconnectMode === "grant-ended" || viewOnly === next || access === "watch" && !next) return;
    release();
    viewOnly = next;
    takeRequested = !next;
    applyControl();
    connect();
  }
  function syncStatus() {
    const text = status.textContent ?? "";
    dot.className = "dot" + (text.startsWith("Live") ? " live" : /^(Connecting|Waiting|Paused)/.test(text) ? "" : " error");
    toggle.setAttribute("title", text);
    toggle.setAttribute("aria-label", `Viewer controls: ${text}`);
  }
  new MutationObserver(syncStatus).observe(status, { childList: true, characterData: true, subtree: true });
  syncStatus();
  toggle.addEventListener("click", () => setExpanded(actions.hidden));
  function saveScreenshot(source) {
    source.toBlob((blob) => {
      if (!blob) return;
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = `desktop-${(/* @__PURE__ */ new Date()).toISOString().replace(/[:.]/g, "-")}.png`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1e3);
    }, "image/png");
  }
  function saveRtcScreenshot() {
    const frame = document.createElement("canvas");
    frame.width = video.videoWidth;
    frame.height = video.videoHeight;
    frame.getContext("2d").drawImage(video, 0, 0);
    saveScreenshot(frame);
  }
  var toolbarActions = {
    fullscreen: () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {
    }),
    scale: () => showPanel("scale"),
    clipboard: () => showPanel("clipboard"),
    keys: () => showPanel("keys"),
    audio: () => showPanel("audio"),
    connection: () => showPanel("connection"),
    screenshot: () => isRtcActive() && video.videoWidth ? saveRtcScreenshot() : saveScreenshot(canvas),
    control: () => setViewOnly(!viewOnly),
    stats: (button) => {
      const panel = document.querySelector("#stats");
      panel.hidden = !panel.hidden;
      button.setAttribute("aria-pressed", String(!panel.hidden));
    }
  };
  actions.addEventListener("click", (e) => {
    const button = e.target.closest("[data-action]");
    if (button) toolbarActions[button.dataset.action](button);
  });
  document.addEventListener("fullscreenchange", () => {
    const fullscreen = Boolean(document.fullscreenElement);
    toolbar.querySelector('[data-action="fullscreen"]').setAttribute("aria-pressed", String(fullscreen));
    const keyboard = navigator.keyboard;
    if (fullscreen) keyboard?.lock(["Escape"]).catch(() => {
    });
    else keyboard?.unlock();
  });
  panels.clipboard.addEventListener("click", (e) => {
    const button = e.target.closest("[data-clipboard]");
    if (!button) return;
    const pull = button.dataset.clipboard === "pull";
    const current = clipboardEpoch;
    if (!pull) settleAwaitingCopy(false);
    const done = pull ? pullRemoteClipboard(true) : navigator.clipboard.readText().then(async (text) => {
      if (current === clipboardEpoch && !await writeRemoteClipboard(text)) throw new Error("rejected");
    });
    done.then(
      () => {
        if (current === clipboardEpoch) showPanel(null);
      },
      () => {
        if (current === clipboardEpoch) setStatus(pull ? "Could not copy the remote clipboard" : "Could not send the clipboard");
      }
    );
    focusSurface();
  });
  panels.scale.addEventListener("click", (e) => {
    const button = e.target.closest("[data-scale]");
    if (!button) return;
    if (button.dataset.scale === "sharp") toggleSharp();
    else setScale(button.dataset.scale);
  });
  function keepCanvasFocus(e) {
    if (e.target.closest("[data-hold]") || e.target.closest("[data-keys]") || e.target.closest("#meta-ctrl")) e.preventDefault();
  }
  panels.keys.addEventListener("pointerdown", keepCanvasFocus);
  panels.keys.addEventListener("mousedown", keepCanvasFocus);
  panels.keys.addEventListener("click", (e) => {
    if (e.target.closest("#meta-ctrl")) {
      toggleMeta();
      focusSurface();
      return;
    }
    const hold = e.target.closest("[data-hold]");
    if (hold) {
      const code = keys[hold.dataset.hold];
      if (!dropLatch(code) && holdKey(code)) {
        latched.set(code, hold);
        hold.setAttribute("aria-pressed", "true");
      }
      focusSurface();
      return;
    }
    const button = e.target.closest("[data-keys]");
    if (!button) return;
    const codes = button.dataset.keys.split("+").map((name) => keys[name]);
    const pressed = [];
    for (const code of codes) if (!latched.has(code) && holdKey(code)) pressed.push(code);
    for (const code of pressed.reverse()) releaseKey(code);
    if (codes.some((code) => code < 224)) releaseLatched();
    showPanel(null);
    focusSurface();
  });
  function replaceAccess(value, next) {
    clipboardAvailable = false;
    accessToken = value;
    access = next;
    viewOnly = next === "watch";
    takeRequested = false;
    reconnectMode = "automatic";
    retry = 0;
    dispatchAudio({ type: "session-reset" });
    applyControl();
    connect();
  }
  panels.connection.addEventListener("submit", (e) => {
    e.preventDefault();
    const value = document.querySelector("#access-token").value.trim();
    if (value && (!validToken(value) || !trustedPage)) {
      setStatus("Use a 64-character token over HTTPS or a localhost tunnel");
      return;
    }
    replaceAccess(value, "owner");
  });
  audioMute.addEventListener("click", () => dispatchAudio({ type: "output", choice: audioView(audio).output.muted === "muted" ? "on" : "muted" }));
  audioVolume.addEventListener("input", () => changeAudioSettings({ volume: Number(audioVolume.value) / 100 }));
  audioBackground.addEventListener("change", () => changeAudioSettings({ background: audioBackground.checked ? "continue" : "pause" }));
  micMute.addEventListener("click", () => dispatchAudio({ type: audio.mic.state === "muted" ? "mic-unmute" : "mic-mute" }));
  micBlock.addEventListener("click", () => dispatchAudio({ type: audio.mic.state === "blocked" && audio.mic.by === "user" ? "mic-unblock" : "mic-block" }));
  micDevice.addEventListener("change", () => changeAudioSettings({ deviceId: micDevice.value }));
  for (const [input, key] of micProcessing) input.addEventListener("change", () => changeAudioSettings({ [key]: input.checked ? "on" : "off" }));
  audioPill.addEventListener("click", () => {
    if (audioView(audio).output.pill === "unmute") dispatchAudio({ type: "output", choice: "on" });
    focusSurface();
  });
  micPill.addEventListener("click", () => {
    dispatchAudio({ type: audio.mic.state === "failed" ? "mic-retry" : "mic-allow" });
    focusSurface();
  });
  for (const name of ["pointerdown", "keydown"]) {
    window.addEventListener(name, () => {
      if (audio.autoplay !== "allowed") dispatchAudio({ type: "gesture" });
    }, true);
  }
  globalThis.navigator?.mediaDevices?.addEventListener?.("devicechange", refreshDevices);
  watchMicPermission();
  if (!document.hidden) startHud();
  applyScale();
  applyMeta();
  applyControl();
  watchDpr();
  renderAudio();
  connectWhenAudioReady(epoch, connect);
  audioSupport?.then(() => {
    const connection = pendingAudioConnection;
    pendingAudioConnection = void 0;
    if (connection?.epoch === epoch) connection.open();
  });
  return __toCommonJS(main_exports);
})();
