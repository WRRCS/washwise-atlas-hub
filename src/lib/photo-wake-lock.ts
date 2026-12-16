/**
 * Keeps the phone screen on while photos are actively uploading, using the
 * Screen Wake Lock API where the phone supports it. Browsers cannot upload
 * while the app is closed or the phone is locked, so this is the only honest
 * way to help a long backlog finish. The lock is dropped as soon as uploads
 * finish, the phone goes offline or nothing has moved for a while, and the
 * phone itself can always refuse it (battery saver) or end it (manual lock).
 */
import { lastPhotoProgressAt } from "@/lib/photo-pace";

export type WakeState = "idle" | "active" | "unsupported" | "denied" | "off";
/** No bytes moved and no photo finished for this long: let the screen sleep again. */
export const WAKE_IDLE_RELEASE_MS = 3 * 60_000;
const PREF_KEY = "wrrcs-photo-keep-awake";

export function shouldKeepAwake(i: { outstanding: boolean; online: boolean; visible: boolean; enabled: boolean; msSinceProgress: number }) {
  return i.enabled && i.outstanding && i.online && i.visible && i.msSinceProgress < WAKE_IDLE_RELEASE_MS;
}

type Sentinel = { release: () => Promise<void>; addEventListener: (type: "release", fn: () => void) => void };
let sentinel: Sentinel | null = null;
let requesting = false;
let state: WakeState = "idle";
const listeners = new Set<() => void>();
const set = (next: WakeState) => { if (next === state) return; state = next; listeners.forEach((fn) => fn()); };

export const subscribeWakeState = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
export const getWakeState = () => state;
export const getServerWakeState = (): WakeState => "idle";

export function keepAwakeEnabled(): boolean {
  try { return localStorage.getItem(PREF_KEY) !== "off"; } catch { return true; }
}
/** The cleaner's own switch; remembered on this phone. */
export function setKeepAwakeEnabled(on: boolean) {
  try { if (on) localStorage.removeItem(PREF_KEY); else localStorage.setItem(PREF_KEY, "off"); } catch { /* preference only */ }
  if (!on) void releasePhotoWakeLock();
  set(on ? "idle" : "off");
}

export async function releasePhotoWakeLock() {
  const held = sentinel;
  sentinel = null;
  if (held) await held.release().catch(() => {});
}

/** Call whenever upload activity, connectivity or visibility changes. Safe to call often. */
export async function updatePhotoWakeLock(outstanding: boolean) {
  if (typeof navigator === "undefined" || typeof document === "undefined") return;
  const enabled = keepAwakeEnabled();
  const api = (navigator as Navigator & { wakeLock?: { request: (type: "screen") => Promise<Sentinel> } }).wakeLock;
  const progress = lastPhotoProgressAt();
  const want = shouldKeepAwake({ outstanding, online: navigator.onLine !== false, visible: document.visibilityState === "visible", enabled, msSinceProgress: progress ? Date.now() - progress : Number.POSITIVE_INFINITY });
  if (!want) {
    await releasePhotoWakeLock();
    set(!enabled ? "off" : api ? "idle" : "unsupported");
    return;
  }
  if (!api) { set("unsupported"); return; }
  if (sentinel || requesting) return;
  requesting = true;
  try {
    const held = await api.request("screen");
    sentinel = held;
    // The phone ended it (app hidden, screen locked by hand, battery saver): accept that and wait for the next foreground.
    held.addEventListener("release", () => { if (sentinel === held) { sentinel = null; set("idle"); } });
    set("active");
  } catch {
    set("denied");
  } finally { requesting = false; }
}
