/**
 * Shrink camera photos in the browser before upload. Phone photos are ~3 MB;
 * a 2048 px JPEG lands around 0.5-1 MB while staying sharp enough to document
 * cleaning conditions and damage (and to zoom in). A very detailed picture that
 * is still over the target is encoded once more slightly lighter, never below
 * UPLOAD_MIN_QUALITY. Any problem falls back to the original, which always
 * stays on the phone until the server has confirmed the upload.
 */
import { shrinkPhoto } from "@/lib/local-photo-thumb";

export const UPLOAD_MAX_PX = 2048;
export const UPLOAD_JPEG_QUALITY = 0.82;
/** Quality floor: detail needed to show damage is kept even when the file ends up above the target. */
export const UPLOAD_MIN_QUALITY = 0.7;
/** A typical cleaning picture should not be larger than this once shrunk. */
export const UPLOAD_TARGET_BYTES = 1_000_000;
/** Photos already this small are uploaded as they are. */
export const UPLOAD_SKIP_BELOW_BYTES = 900 * 1024;

/** Only sizeable still images are re-encoded (never GIFs, PDFs or other files). */
export function shouldCompress(file: { type: string; size: number }): boolean {
  if (file.size < UPLOAD_SKIP_BELOW_BYTES) return false;
  const t = (file.type || "").toLowerCase();
  return t === "image/jpeg" || t === "image/jpg" || t === "image/png" || t === "image/webp" || t === "image/heic" || t === "image/heif" || t === "";
}

/** Use the shrunk copy only when it is meaningfully smaller than the original. */
export function keepCompressed(originalBytes: number, compressedBytes: number): boolean {
  return compressedBytes > 0 && compressedBytes < originalBytes * 0.9;
}

function jpegName(name: string) {
  const base = (name || "photo").replace(/\.[^.]+$/, "");
  return `${base || "photo"}.jpg`;
}

/**
 * Crash guard. If the phone runs out of memory while shrinking a photo, the app
 * dies (iPhones show a black screen) and the same photo is retried at the next
 * launch, so the crash would repeat forever. Before shrinking we note the photo;
 * if that note is still there on the next try, the app died mid-shrink, so that
 * photo is sent as-is. After two such crashes this phone pauses shrinking.
 *
 * The pause is never permanent. Shrinking is tried again:
 *  - after an app update that changes the shrinking code (SHRINK_VERSION), from a clean slate;
 *  - after SHRINK_RETRY_AFTER_MS, on probation: one more crash pauses it again straight away;
 *  - and the crash count is forgotten after SHRINK_RECOVERY_SUCCESSES clean shrinks in a row.
 */
export type ShrinkStore = { get(key: string): string | null; set(key: string, value: string): void; remove(key: string): void };
/** "upload" shrinks photos before sending; "preview" makes the small on-phone previews. */
export type ShrinkKind = "upload" | "preview";
const keys = (kind: ShrinkKind) => kind === "upload"
  ? { pending: "wrrcs-photo-shrink-pending", crashes: "wrrcs-photo-shrink-crashes", meta: "wrrcs-photo-shrink-meta" }
  : { pending: "wrrcs-photo-preview-pending", crashes: "wrrcs-photo-preview-crashes", meta: "wrrcs-photo-preview-meta" };
export const SHRINK_CRASH_LIMIT = 2;
/** Bump when the shrinking code changes, so phones that paused shrinking try the new code. */
export const SHRINK_VERSION = "2";
export const SHRINK_RETRY_AFTER_MS = 24 * 60 * 60 * 1000;
export const SHRINK_RECOVERY_SUCCESSES = 5;
type ShrinkMeta = { v?: string; off?: number; ok?: number };

function readList(store: ShrinkStore, key: string): string[] {
  try { const v = JSON.parse(store.get(key) ?? "[]"); return Array.isArray(v) ? v.map(String) : []; } catch { return []; }
}
function readMeta(store: ShrinkStore, key: string): ShrinkMeta {
  try { const v = JSON.parse(store.get(key) ?? "{}"); return v && typeof v === "object" ? v as ShrinkMeta : {}; } catch { return {}; }
}
/** Applies the recovery rules and returns the current crash count. */
function recover(store: ShrinkStore, kind: ShrinkKind, now: number): { crashes: number; meta: ShrinkMeta } {
  const k = keys(kind);
  let crashes = Number(store.get(k.crashes) ?? "0") || 0;
  let meta = readMeta(store, k.meta);
  if (meta.v !== SHRINK_VERSION) {
    // New shrinking code: forget earlier crashes. Photos noted as "in progress" stay noted, so one that
    // crashed the old code is still sent as-is rather than tried again.
    crashes = 0; meta = { v: SHRINK_VERSION };
    store.set(k.crashes, "0"); store.set(k.meta, JSON.stringify(meta));
  } else if (crashes >= SHRINK_CRASH_LIMIT && (!meta.off || now - meta.off >= SHRINK_RETRY_AFTER_MS)) {
    if (!meta.off) { meta = { ...meta, off: now }; }
    else { crashes = SHRINK_CRASH_LIMIT - 1; meta = { v: meta.v, ok: 0 }; store.set(k.crashes, String(crashes)); }
    store.set(k.meta, JSON.stringify(meta));
  }
  return { crashes, meta };
}

/** Whether this phone is shrinking photos right now, and when a pause will be lifted. Changes nothing. */
export function shrinkStatus(store: ShrinkStore | null, kind: ShrinkKind = "upload", now = Date.now()): { enabled: boolean; reason: "memory_crash" | null; retryAt: number | null } {
  if (!store) return { enabled: true, reason: null, retryAt: null };
  const k = keys(kind);
  const meta = readMeta(store, k.meta);
  const crashes = Number(store.get(k.crashes) ?? "0") || 0;
  if (meta.v !== SHRINK_VERSION || crashes < SHRINK_CRASH_LIMIT) return { enabled: true, reason: null, retryAt: null };
  const retryAt = (meta.off ?? now) + SHRINK_RETRY_AFTER_MS;
  return retryAt <= now ? { enabled: true, reason: null, retryAt: null } : { enabled: false, reason: "memory_crash", retryAt };
}

/** Decides whether to shrink this photo, recording any earlier crash it caused. */
export function beginShrink(store: ShrinkStore, photoId: string, kind: ShrinkKind = "upload", now = Date.now()): boolean {
  const { pending: PENDING_KEY, crashes: CRASHES_KEY, meta: META_KEY } = keys(kind);
  const state = recover(store, kind, now);
  let crashes = state.crashes;
  const pending = readList(store, PENDING_KEY);
  if (pending.includes(photoId)) {
    crashes += 1;
    store.set(CRASHES_KEY, String(crashes));
    store.set(PENDING_KEY, JSON.stringify(pending.filter((id) => id !== photoId)));
    store.set(META_KEY, JSON.stringify({ v: SHRINK_VERSION, ok: 0, ...(crashes >= SHRINK_CRASH_LIMIT ? { off: now } : {}) }));
    return false;
  }
  if (crashes >= SHRINK_CRASH_LIMIT) return false;
  store.set(PENDING_KEY, JSON.stringify([...pending, photoId].slice(-20)));
  return true;
}

/** Clears the note once shrinking finished (or failed without crashing). */
export function endShrink(store: ShrinkStore, photoId: string, kind: ShrinkKind = "upload", succeeded = true): void {
  const { pending: PENDING_KEY, crashes: CRASHES_KEY, meta: META_KEY } = keys(kind);
  store.set(PENDING_KEY, JSON.stringify(readList(store, PENDING_KEY).filter((id) => id !== photoId)));
  if (!succeeded) return;
  const crashes = Number(store.get(CRASHES_KEY) ?? "0") || 0;
  if (crashes <= 0) return;
  const meta = readMeta(store, META_KEY);
  const ok = (meta.ok ?? 0) + 1;
  if (ok >= SHRINK_RECOVERY_SUCCESSES) { store.set(CRASHES_KEY, "0"); store.set(META_KEY, JSON.stringify({ v: SHRINK_VERSION })); }
  else store.set(META_KEY, JSON.stringify({ ...meta, v: SHRINK_VERSION, ok }));
}

export function browserShrinkStore(): ShrinkStore | null {
  try {
    const ls = window.localStorage;
    return { get: (k) => ls.getItem(k), set: (k, v) => ls.setItem(k, v), remove: (k) => ls.removeItem(k) };
  } catch {
    return null;
  }
}

/** Returns a smaller JPEG copy of the photo, or the original when that is better or impossible. */
export async function compressPhotoForUpload(file: File, photoId?: string): Promise<File> {
  if (typeof document === "undefined" || !shouldCompress(file)) return file;
  const store = photoId ? browserShrinkStore() : null;
  if (store && photoId && !beginShrink(store, photoId)) return file;
  let shrunk = false;
  try {
    const small = await shrinkPhoto(file, UPLOAD_MAX_PX, UPLOAD_JPEG_QUALITY, { above: UPLOAD_TARGET_BYTES, quality: UPLOAD_MIN_QUALITY });
    shrunk = !!small;
    if (!small || !keepCompressed(file.size, small.size)) return file;
    return new File([small], jpegName(file.name), { type: "image/jpeg", lastModified: file.lastModified || Date.now() });
  } catch {
    return file;
  } finally {
    if (store && photoId) endShrink(store, photoId, "upload", shrunk);
  }
}
