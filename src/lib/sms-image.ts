// Browser-only: shrinks a picture so it fits picture-message limits.
// Always produces a new JPEG copy; the original file or cleaning photo is never changed.

export const SMS_PICTURE_MAX_EDGE = 1600;
export const SMS_PICTURE_TARGET_BYTES = 450_000;
export const SMS_PICTURE_LIMIT = 10;

/** Steps tried in order until the picture is small enough: quality first, then size. */
export const SMS_PICTURE_STEPS: readonly { scale: number; quality: number }[] = [
  { scale: 1, quality: 0.82 }, { scale: 1, quality: 0.7 }, { scale: 0.8, quality: 0.7 },
  { scale: 0.64, quality: 0.68 }, { scale: 0.5, quality: 0.65 }, { scale: 0.38, quality: 0.6 },
];

export function fitWithin(width: number, height: number, maxEdge: number): { width: number; height: number } {
  const longest = Math.max(width, height);
  if (!(longest > 0)) throw new Error("This picture could not be read.");
  const ratio = Math.min(1, maxEdge / longest);
  return { width: Math.max(1, Math.round(width * ratio)), height: Math.max(1, Math.round(height * ratio)) };
}

async function decode(blob: Blob): Promise<{ source: CanvasImageSource; width: number; height: number; close: () => void }> {
  if (typeof createImageBitmap === "function") {
    try { const bmp = await createImageBitmap(blob); return { source: bmp, width: bmp.width, height: bmp.height, close: () => bmp.close() }; } catch { /* fall through */ }
  }
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => { img.onload = () => resolve(); img.onerror = () => reject(new Error("unreadable")); img.src = url; });
    return { source: img, width: img.naturalWidth, height: img.naturalHeight, close: () => {} };
  } finally { URL.revokeObjectURL(url); }
}

export async function prepareSmsPicture(blob: Blob): Promise<Blob> {
  let image: Awaited<ReturnType<typeof decode>>;
  try { image = await decode(blob); } catch { throw new Error("This picture type can't be sent. Try a JPEG or PNG."); }
  try {
    const base = fitWithin(image.width, image.height, SMS_PICTURE_MAX_EDGE);
    const canvas = document.createElement("canvas");
    let best: Blob | null = null;
    for (const step of SMS_PICTURE_STEPS) {
      canvas.width = Math.max(1, Math.round(base.width * step.scale));
      canvas.height = Math.max(1, Math.round(base.height * step.scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("This picture could not be prepared.");
      ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, canvas.width, canvas.height); // transparent areas become white
      ctx.drawImage(image.source, 0, 0, canvas.width, canvas.height);
      best = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", step.quality));
      if (best && best.size <= SMS_PICTURE_TARGET_BYTES) break;
    }
    canvas.width = 0; canvas.height = 0;
    if (!best || best.type !== "image/jpeg") throw new Error("This picture could not be prepared.");
    if (best.size > SMS_PICTURE_TARGET_BYTES * 2) throw new Error("This picture is too large to send.");
    return best;
  } finally { image.close(); }
}
