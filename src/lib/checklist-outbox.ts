/**
 * Checklist ticks wait on the phone until the office has them, so a tick made
 * on a weak signal is not lost. Each tick keeps the time it was made; the
 * server accepts it if that time was inside the cleaner's allowed window.
 * Browser-only (localStorage); every function is safe to call during SSR.
 */
export type PendingTick = { item_id: string; job_id: string; completed: boolean; at: string };

export const CHECKLIST_OUTBOX_EVENT = "wrrcs-checklist-outbox";
const key = (userId: string) => `wrrcs-checklist-outbox:${userId}`;

export function readTicks(userId: string | null | undefined): PendingTick[] {
  if (!userId || typeof window === "undefined") return [];
  try {
    const raw = JSON.parse(window.localStorage.getItem(key(userId)) ?? "[]");
    return Array.isArray(raw) ? raw.filter((t) => t && typeof t.item_id === "string" && typeof t.at === "string" && typeof t.completed === "boolean") : [];
  } catch { return []; }
}

function writeTicks(userId: string, ticks: PendingTick[]) {
  try {
    if (ticks.length) window.localStorage.setItem(key(userId), JSON.stringify(ticks));
    else window.localStorage.removeItem(key(userId));
  } catch { /* storage full or blocked: the tick is still sent right away */ }
  window.dispatchEvent(new Event(CHECKLIST_OUTBOX_EVENT));
}

export function addTick(userId: string, tick: PendingTick) {
  writeTicks(userId, [...readTicks(userId), tick]);
}

/** Show waiting ticks on top of the saved checklist (the latest tick per line wins). */
export function applyPending<I extends { id: string; completed: boolean }>(items: readonly I[], pending: readonly PendingTick[]): I[] {
  const last = new Map<string, boolean>();
  for (const p of pending) last.set(p.item_id, p.completed);
  return items.map((i) => (last.has(i.id) && last.get(i.id) !== i.completed ? { ...i, completed: last.get(i.id)! } : i));
}

/** Only a clear "no" from the office drops a tick; anything else (no signal, timeout, server hiccup) keeps it for a retry. */
export function isChecklistRefusal(e: unknown): boolean {
  const m = e instanceof Error ? e.message : String(e ?? "");
  return /saved as a record|isn't yours to change|Not allowed/i.test(m);
}

export type FlushResult = { sent: number; refused: string[]; waiting: number };
let flushing: Promise<FlushResult> | null = null;

/** Send waiting ticks oldest first; stop at the first one that cannot be sent yet. One run at a time. */
export function flushChecklistOutbox(
  userId: string,
  send: (t: PendingTick) => Promise<unknown>,
  onSent?: (t: PendingTick) => void,
): Promise<FlushResult> {
  if (flushing) return flushing;
  flushing = (async () => {
    const result: FlushResult = { sent: 0, refused: [], waiting: 0 };
    try {
      for (;;) {
        const next = readTicks(userId)[0];
        if (!next) break;
        const drop = () => {
          const now = readTicks(userId);
          const i = now.findIndex((t) => t.item_id === next.item_id && t.at === next.at);
          if (i >= 0) { now.splice(i, 1); writeTicks(userId, now); }
        };
        try { await send(next); }
        catch (e) {
          if (!isChecklistRefusal(e)) break;
          result.refused.push(e instanceof Error ? e.message : "Could not save");
          drop();
          continue;
        }
        result.sent++;
        // Update the visible saved value before removing the phone's overlay.
        // A cache problem must not keep retrying a tick the office already saved.
        try { onSent?.(next); } catch { /* the normal refresh will reconcile it */ }
        drop();
      }
    } finally {
      result.waiting = readTicks(userId).length;
      flushing = null;
    }
    return result;
  })();
  return flushing;
}
