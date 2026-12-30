"use client";
/**
 * Files from paste (⌘V), drag and drop or the picker, made ready to send.
 * Screenshots from a Retina Mac easily pass the 3 MB limit: big photos are resized (longest side 2048 px) and saved
 * as JPEG, the way a phone shares them. Text files go as they are. Nothing is uploaded until you press send.
 */
const MAX_BYTES = 3_000_000, MAX_SIDE = 2048;
const TEXT = /^text\/|json|csv|markdown/;
const TEXT_EXT = /\.(md|txt|csv|json|ts|tsx|js|py|html|css)$/i;

export function filesFrom(list: DataTransferItemList | FileList | null | undefined): File[] {
  if (!list) return [];
  const out: File[] = [];
  for (const it of Array.from(list as ArrayLike<DataTransferItem | File>)) {
    const f = it instanceof File ? it : it.kind === "file" ? it.getAsFile() : null;
    if (f) out.push(f);
  }
  return out;
}

export async function prepare(f: File): Promise<File | { error: string }> {
  if (f.type.startsWith("image/")) {
    if (f.size <= MAX_BYTES && /^image\/(png|jpeg|webp|gif)$/.test(f.type)) return named(f);
    try { return await shrink(f); } catch { return { error: `Não consegui preparar a imagem ${f.name}.` }; }
  }
  if (TEXT.test(f.type) || TEXT_EXT.test(f.name)) return f.size > MAX_BYTES ? { error: `${f.name} passa de 3 MB.` } : f;
  return { error: `Formato ainda não suportado: ${f.name}. Envie imagem ou arquivo de texto.` };
}

/** Pasted images arrive as "image.png" with no date: give them a useful name. */
function named(f: File) {
  if (f.name && f.name !== "image.png" && f.name !== "image.jpg") return f;
  const stamp = new Date().toLocaleString("pt-BR").replace(/[/:, ]+/g, "-");
  return new File([f], `colada-${stamp}.${f.type.split("/")[1] ?? "png"}`, { type: f.type });
}

async function shrink(f: File): Promise<File> {
  const bmp = await createImageBitmap(f);
  const k = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * k), h = Math.round(bmp.height * k);
  const canvas = document.createElement("canvas"); canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, w, h); // transparent screenshots keep a white page, not black
  ctx.drawImage(bmp, 0, 0, w, h); bmp.close();
  for (const q of [0.88, 0.8, 0.7, 0.6]) {
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", q));
    if (blob && blob.size <= MAX_BYTES) return new File([blob], (named(f).name).replace(/\.\w+$/, ".jpg"), { type: "image/jpeg" });
  }
  throw new Error("grande demais");
}

/** Copies an image to the clipboard as PNG (the format every app, Safari included, accepts). */
export async function copyImage(url: string) {
  const blob = await fetch(url).then((r) => r.blob());
  const png = blob.type === "image/png" ? blob : await toPng(blob);
  await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
}
async function toPng(b: Blob) {
  const bmp = await createImageBitmap(b);
  const c = document.createElement("canvas"); c.width = bmp.width; c.height = bmp.height;
  c.getContext("2d")!.drawImage(bmp, 0, 0); bmp.close();
  return new Promise<Blob>((res, rej) => c.toBlob((x) => (x ? res(x) : rej(new Error("png"))), "image/png"));
}
