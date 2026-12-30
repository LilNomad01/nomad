"use client";
/**
 * One camera for the whole app. The call's camera and the hand gestures of the 3D lab share the same capture:
 * whoever asks second gets the stream already open (no second capture, which on iPhone would stop the first),
 * and the camera turns off only when the last one lets it go.
 */
type Want = { facingMode?: "user" | "environment"; width?: number; height?: number };
let shared: { stream: MediaStream; users: number; facing: string } | null = null;
let opening: Promise<MediaStream> | null = null;

const live = (s: MediaStream) => s.getVideoTracks().some((t) => t.readyState === "live");

export async function acquireCamera(want: Want = {}): Promise<{ stream: MediaStream; release: () => void }> {
  const facing = want.facingMode ?? "user";
  if (shared && live(shared.stream) && shared.facing === facing) { shared.users++; return handle(shared.stream); }
  // a different side was asked for: the old capture ends first (a phone opens one camera at a time)
  if (shared && shared.facing !== facing) { shared.stream.getTracks().forEach((t) => t.stop()); shared = null; }
  opening ??= navigator.mediaDevices.getUserMedia({ video: { facingMode: facing, width: want.width ?? 1280, height: want.height ?? 720 }, audio: false })
    .finally(() => { opening = null; });
  const stream = await opening;
  if (shared && shared.stream === stream) shared.users++;
  else shared = { stream, users: 1, facing };
  return handle(stream);
}

function handle(stream: MediaStream) {
  let done = false;
  return {
    stream,
    release: () => {
      if (done) return; done = true;
      if (!shared || shared.stream !== stream) { stream.getTracks().forEach((t) => t.stop()); return; }
      if (--shared.users <= 0) { shared.stream.getTracks().forEach((t) => t.stop()); shared = null; }
    },
  };
}

/** For tests and diagnostics: is any camera capture open right now. */
export const cameraOpen = () => !!shared && live(shared.stream);
