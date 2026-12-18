// Browser side of Practice Mode: switching into the hidden practice identity and back
// without another sign-in. The real session is kept on this device while practising and
// is restored on exit; there is no server path from a practice identity to a real account.
import { useSyncExternalStore } from "react";
import { supabase } from "@/integrations/supabase/client";
import { exitOutcome, isPracticeUser } from "@/lib/practice";

const RETURN_KEY = "wrrcs-practice-return";
const CLASS = "practice-mode";

let active = false;
const listeners = new Set<() => void>();

/** Called by the app root on every sign-in change. */
export function setPracticeActive(next: boolean): void {
  if (typeof document !== "undefined") document.documentElement.classList.toggle(CLASS, next);
  if (active === next) return;
  active = next;
  listeners.forEach((l) => l());
}

function hasReturnSession(): boolean {
  try { return typeof window !== "undefined" && !!window.localStorage.getItem(RETURN_KEY); } catch { return false; }
}

/** True while this browser is in (or switching through) Practice Mode; safe to call anywhere in the browser. */
export function practiceModeActive(): boolean {
  return active || hasReturnSession();
}

export function usePracticeMode(): boolean {
  return useSyncExternalStore(
    (cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; },
    () => active,
    () => false,
  );
}

/** Redeem the single-use code from the server; the real session is set aside first. */
export async function switchToPractice(tokenHash: string): Promise<void> {
  const { data } = await supabase.auth.getSession();
  const real = data.session;
  if (!real) throw new Error("Please sign in again.");
  if (isPracticeUser(real.user)) return;
  window.localStorage.setItem(RETURN_KEY, JSON.stringify({ access_token: real.access_token, refresh_token: real.refresh_token }));
  const { data: next, error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type: "email" });
  if (error || !next.session || !isPracticeUser(next.session.user)) {
    // Never leave the browser half-switched: put the real session back.
    await supabase.auth.setSession({ access_token: real.access_token, refresh_token: real.refresh_token }).catch(() => undefined);
    window.localStorage.removeItem(RETURN_KEY);
    throw new Error("Could not open Practice Mode right now. Please try again.");
  }
}

/** Leave Practice Mode: back to the real account when it is still on this device, otherwise to sign-in. */
export async function exitPractice(): Promise<"restored" | "signed_out"> {
  let restored = false, restoredIsPractice = false;
  const raw = (() => { try { return window.localStorage.getItem(RETURN_KEY); } catch { return null; } })();
  if (raw) {
    try {
      const saved = JSON.parse(raw) as { access_token?: string; refresh_token?: string };
      if (saved.access_token && saved.refresh_token) {
        const { data, error } = await supabase.auth.setSession({ access_token: saved.access_token, refresh_token: saved.refresh_token });
        restored = !error && !!data.session;
        restoredIsPractice = isPracticeUser(data.session?.user);
      }
    } catch { /* fall through to sign-in */ }
  }
  try { window.localStorage.removeItem(RETURN_KEY); } catch { /* ignore */ }
  const outcome = exitOutcome({ hasReturnSession: !!raw, restored, restoredIsPractice });
  if (outcome === "signed_out") await supabase.auth.signOut({ scope: "local" }).catch(() => undefined);
  return outcome;
}
