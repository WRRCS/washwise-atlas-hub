import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { toggleSopItem } from "@/lib/jobs.functions";
import { flushChecklistOutbox, readTicks } from "@/lib/checklist-outbox";
import { recordSentChecklistTick } from "@/lib/checklist-cache";
import { translateNow } from "@/lib/i18n";

/** Sends checklist ticks that were saved on the phone while there was no signal. Shows nothing. */
export function ChecklistOutboxSender({ userId }: { userId: string }) {
  const toggle = useServerFn(toggleSopItem);
  const qc = useQueryClient();
  useEffect(() => {
    let stopped = false;
    const run = async () => {
      if (stopped || !readTicks(userId).length) return;
      const r = await flushChecklistOutbox(userId, (t) => toggle({ data: { id: t.item_id, completed: t.completed, at: t.at } }), (t) => recordSentChecklistTick(qc, t));
      if (stopped) return;
      if (r.sent || r.refused.length) qc.invalidateQueries({ queryKey: ["job"] });
      if (r.refused.length) toast.error(translateNow(r.refused[0]));
    };
    const timer = window.setTimeout(() => void run(), 3000);
    const every = window.setInterval(() => void run(), 60_000);
    const onVisible = () => { if (document.visibilityState === "visible") void run(); };
    const onOnline = () => void run();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onOnline);
    return () => {
      stopped = true; window.clearTimeout(timer); window.clearInterval(every);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onOnline);
    };
  }, [userId, toggle, qc]);
  return null;
}
