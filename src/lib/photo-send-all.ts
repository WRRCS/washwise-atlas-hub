/**
 * "Send All Now": one tap asks the always-on sender to re-read everything this
 * cleaner still has on the phone (any appointment, any day) and retry it at once.
 * Automatic sending never depends on this button.
 */
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { translateNow as t } from "@/lib/i18n";
import { listViewerOutbox } from "@/lib/photo-outbox";
import { notePhotoProgress } from "@/lib/photo-pace";

const listeners = new Set<() => void>();
export function onSendAllPhotos(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; }
export function sendAllPhotosNow() {
  notePhotoProgress(); // restarts the "no progress" clock, so the screen may be kept awake again
  listeners.forEach((fn) => fn());
}

/** Photos the signed-in cleaner still has on this phone, counted without reading any image. */
export async function outstandingPhotoCount(): Promise<number> {
  try {
    const { data } = await supabase.auth.getSession();
    const viewerId = data.session?.user.id;
    return viewerId ? (await listViewerOutbox(viewerId)).length : 0;
  } catch { return 0; }
}

export function outstandingPhotoReminder(count: number) {
  return `${t("You have")} ${count} ${t("photos waiting to upload. Please connect to Wi-Fi and leave the app open when convenient.")}`;
}

/** After clock-out: a small note if photos are still on the phone. Never blocks or changes the clock-out. */
export async function remindOutstandingPhotos() {
  const count = await outstandingPhotoCount();
  if (count <= 0) return;
  const { data } = await supabase.auth.getSession();
  if (data.session) window.dispatchEvent(new CustomEvent("wrrcs-photo-assistance", { detail: { userId: data.session.user.id, clockOut: true } }));
}

export async function remindLeavingPhotos() { const count = await outstandingPhotoCount(); if (count) toast.info(outstandingPhotoReminder(count), { duration: 6000 }); }
