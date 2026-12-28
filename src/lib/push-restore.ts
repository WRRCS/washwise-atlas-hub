// Rule for restoring phone alerts without the person tapping "Enable notifications" again.
// Kept free of browser APIs so the rule itself can be tested.

export type PushRestoreState = {
  /** The browser can receive alerts here (an installed app on iPhone, any modern browser elsewhere). */
  supported: boolean;
  /** Shown inside another page (the editor preview); alerts are never set up there. */
  framed: boolean;
  /** Practice Mode never touches real alerts. */
  practice: boolean;
  /** What the phone itself says about alerts for WRRCS. */
  permission: "default" | "granted" | "denied";
  /** This person pressed "Turn off notifications" on this device. */
  turnedOff: boolean;
};

/**
 * Alerts are restored only where the person already allowed them on this device and has not
 * turned them off. The phone is never asked for permission automatically.
 */
export function shouldRestorePush(s: PushRestoreState): boolean {
  if (!s.supported || s.framed || s.practice) return false;
  if (s.permission !== "granted") return false;
  return !s.turnedOff;
}

const offKey = (userId: string) => `wrrcs-push-off:${userId}`;

/** Remembered per person per device; signing out does not count as turning alerts off. */
export function pushTurnedOff(userId: string): boolean {
  try { return window.localStorage.getItem(offKey(userId)) === "1"; } catch { return false; }
}
export function setPushTurnedOff(userId: string, off: boolean): void {
  try {
    if (off) window.localStorage.setItem(offKey(userId), "1");
    else window.localStorage.removeItem(offKey(userId));
  } catch { /* private browsing: the choice simply isn't remembered */ }
}

export const PUSH_RESTORED_EVENT = "wrrcs-push-restored";
