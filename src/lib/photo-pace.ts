/**
 * Measured upload pace. iPhones do not report connection speed, so the number
 * of photos sent at once is decided from what actually happened to the last
 * uploads (speed, stalls, failures), never from browser-reported network type alone.
 */
export const PHOTO_MAX_PARALLEL = 3;
/** Below this per-upload speed (bytes/second, about 320 kbps) photos go one at a time. */
export const SLOW_BYTES_PER_SEC = 40_000;
/** Speed needed, twice in a row, before a second upload is added again. */
export const STEADY_BYTES_PER_SEC = 80_000;
/** Speed needed, four times in a row, before a third upload is added (Wi-Fi). */
export const FAST_BYTES_PER_SEC = 250_000;
/** Uploads smaller than this say nothing reliable about speed. */
const MIN_MEASURED_BYTES = 50_000;

export type PaceState = { limit: number; steady: number; fast: number };
export type UploadOutcome = { ok: boolean; bytes: number; ms: number };
export const INITIAL_PACE: PaceState = { limit: 2, steady: 0, fast: 0 };

/** One upload finished: decide how many may run at once from now on. */
export function nextPace(state: PaceState, outcome: UploadOutcome): PaceState {
  // A stall, timeout, dropped connection or failed attempt: fall back to one at a time.
  if (!outcome.ok) return { limit: 1, steady: 0, fast: 0 };
  if (outcome.bytes < MIN_MEASURED_BYTES || outcome.ms <= 0) return state;
  const speed = outcome.bytes / (outcome.ms / 1000);
  if (speed < SLOW_BYTES_PER_SEC) return { limit: 1, steady: 0, fast: 0 };
  const steady = speed >= STEADY_BYTES_PER_SEC ? state.steady + 1 : 0;
  const fast = speed >= FAST_BYTES_PER_SEC ? state.fast + 1 : 0;
  if (state.limit <= 1 && steady >= 2) return { limit: 2, steady: 0, fast };
  if (state.limit === 2 && fast >= 4) return { limit: PHOTO_MAX_PARALLEL, steady, fast: 0 };
  return { limit: state.limit, steady, fast };
}

/** After this many of today's photos in a row, one older photo goes next, so old photos are never starved. */
export const RECENT_BEFORE_OLDER = 3;
/** Which waiting photo gets the next free upload place. */
export function pickWaiter(recentWaiting: number, olderWaiting: number, recentStreak: number): "recent" | "older" | null {
  if (recentWaiting > 0 && (olderWaiting === 0 || recentStreak < RECENT_BEFORE_OLDER)) return "recent";
  if (olderWaiting > 0) return "older";
  return null;
}

export type PhotoErrorCode = "weak_connection" | "offline" | "signed_out" | "office_review" | "device_storage" | "photo_unreadable" | "other";
export const PHOTO_ERROR_CODES: readonly PhotoErrorCode[] = ["weak_connection", "offline", "signed_out", "office_review", "device_storage", "photo_unreadable", "other"];

/** Turns a thrown upload error into a plain category the office can read. */
export function photoErrorCode(e: unknown, online = true): PhotoErrorCode {
  const flags = (e ?? {}) as { code?: string; review?: boolean; permanent?: boolean; name?: string; message?: string };
  if (flags.code && (PHOTO_ERROR_CODES as readonly string[]).includes(flags.code)) return flags.code as PhotoErrorCode;
  if (/jwt|unauthori[sz]ed|session expired|not authenticated/i.test(flags.message ?? "")) return "signed_out";
  if (flags.name === "QuotaExceededError") return "device_storage";
  if (flags.review) return "office_review";
  if (flags.name === "UploadStalledError" || /stalled|timed? ?out/i.test(flags.message ?? "")) return "weak_connection";
  if (!online || flags.name === "TypeError" || /network|failed to fetch|\bload failed\b/i.test(flags.message ?? "")) return "offline";
  if (flags.permanent) return "photo_unreadable";
  return "other";
}
/** Only connection trouble should slow sending down; a sign-in or office-review hold says nothing about signal. */
export function isConnectionTrouble(code: PhotoErrorCode) { return code === "weak_connection" || code === "offline" || code === "other"; }

export type ScopeStats = { lastAttemptAt: number | null; lastSuccessAt: number | null; lastError: PhotoErrorCode | null };

let pace: PaceState = INITIAL_PACE;
let lastProgressAt = 0;
let averageSentBytes: number | null = null;
let sentSamples = 0;
const scopes = new Map<string, ScopeStats>();
const transfers = new Map<string, number>();
export const photoTransferAt = (key: string) => transfers.get(key) ?? null;
export function noteScopeTransfer(key: string) { transfers.set(key, Date.now()); notePhotoProgress(); }
const recentScopes = new Set<string>();
const listeners = new Set<() => void>();
const AVG_KEY = "wrrcs-photo-avg-bytes";
const emit = () => listeners.forEach((fn) => fn());

export const subscribePhotoPace = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
export const currentPhotoParallel = () => pace.limit;
export function notePhotoUpload(outcome: UploadOutcome) { pace = nextPace(pace, outcome); if (outcome.ok) lastProgressAt = Date.now(); emit(); }
/** Bytes moved, a photo finished, or sending was (re)started: the moment "no progress" is measured from. */
export function notePhotoProgress() { const now = Date.now(); if (now - lastProgressAt < 1000) return; lastProgressAt = now; emit(); }
export const lastPhotoProgressAt = () => lastProgressAt;
export function resetPhotoPace() { pace = INITIAL_PACE; lastProgressAt = 0; scopes.clear(); transfers.clear(); recentScopes.clear(); averageSentBytes = null; sentSamples = 0; }

function scope(key: string): ScopeStats {
  let s = scopes.get(key);
  if (!s) { s = { lastAttemptAt: null, lastSuccessAt: null, lastError: null }; scopes.set(key, s); }
  return s;
}
export function noteScopeAttempt(key: string) { scope(key).lastAttemptAt = Date.now(); }
export function noteScopeSuccess(key: string) { const s = scope(key); s.lastSuccessAt = Date.now(); s.lastError = null; }
export function noteScopeError(key: string, code: PhotoErrorCode) { scope(key).lastError = code; }
export const photoScopeStats = (key: string): ScopeStats => scopes.get(key) ?? { lastAttemptAt: null, lastSuccessAt: null, lastError: null };

/** Today's appointments (and anything photographed in this session) go ahead of older backlog. */
export function markRecentPhotoScope(key: string, recent = true) { if (recent) recentScopes.add(key); else recentScopes.delete(key); }
export const isRecentPhotoScope = (key: string) => recentScopes.has(key);

/** Typical size actually sent per photo on this phone, remembered across app restarts for the "data remaining" estimate. */
export function noteSentBytes(bytes: number) {
  if (!(bytes > 0)) return;
  sentSamples = Math.min(sentSamples + 1, 20);
  averageSentBytes = averageSentBytes === null ? bytes : Math.round(averageSentBytes + (bytes - averageSentBytes) / sentSamples);
  try { localStorage.setItem(AVG_KEY, String(averageSentBytes)); } catch { /* estimate only */ }
}
export function averagePhotoBytes(): number | null {
  if (averageSentBytes !== null) return averageSentBytes;
  try { const v = Number(localStorage.getItem(AVG_KEY)); return v > 0 ? v : null; } catch { return null; }
}
