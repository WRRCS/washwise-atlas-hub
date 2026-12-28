import { useEffect } from "react";
import { useServerFn } from "@tanstack/react-start";
import { checkMyPushRegistration, getVapidPublicKey, savePushSubscription } from "@/lib/push.functions";
import { PUSH_RESTORED_EVENT } from "@/lib/push-restore";

const RECHECK_MS = 60 * 60 * 1000;

/**
 * Keeps a signed-in person's phone alerts connected: when the phone already allows WRRCS
 * alerts but its saved address is gone, a new one is registered quietly on app open and
 * when the app comes back to the front. Shows nothing and never asks for permission.
 */
export function PushAutoRestore({ userId }: { userId: string }) {
  const vapidFn = useServerFn(getVapidPublicKey);
  const checkFn = useServerFn(checkMyPushRegistration);
  const saveFn = useServerFn(savePushSubscription);

  useEffect(() => {
    let stopped = false;
    let running = false;
    let lastRun = 0;
    const run = async () => {
      if (stopped || running || Date.now() - lastRun < RECHECK_MS) return;
      running = true;
      try {
        const { restorePushRegistration } = await import("@/lib/push-client");
        const result = await restorePushRegistration(userId, {
          vapidKey: async () => (await vapidFn()).publicKey,
          isSaved: async (endpoint) => (await checkFn({ data: { endpoint } })).registered,
          save: (payload) => saveFn({ data: payload }),
        });
        lastRun = Date.now();
        if (result === "restored" && !stopped) window.dispatchEvent(new Event(PUSH_RESTORED_EVENT));
      } catch (e) {
        // Offline or the phone refused: try again the next time the app is opened.
        console.warn("Phone alert reconnection did not finish", e);
      } finally {
        running = false;
      }
    };
    // Wait a moment so the first screen and any photo resend are not competing with this.
    const timer = window.setTimeout(() => void run(), 4000);
    const onVisible = () => { if (document.visibilityState === "visible") void run(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [userId, vapidFn, checkFn, saveFn]);

  return null;
}
