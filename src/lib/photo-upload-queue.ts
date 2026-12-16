import { currentPhotoParallel, pickWaiter, PHOTO_MAX_PARALLEL } from "@/lib/photo-pace";
/**
 * Background photo upload queue. Capture never waits for earlier uploads:
 * photos are queued with a local preview and uploaded a few at a time.
 * Queues live at module level (keyed by viewer + appointment) so uploads keep
 * going while the cleaner switches tabs or pages inside the app.
 */
export type QueueStatus = "storing" | "waiting" | "uploading" | "failed" | "saved";
export type QueueItem<M = unknown> = {
  id: string;
  /** Null for a photo waiting on the phone: its image is read only when it is about to be sent. */
  file: File | Blob | null;
  meta: M;
  previewUrl: string | null;
  status: QueueStatus;
  error?: string;
  savedId?: string;
  /** Timed retries cannot fix this one (e.g. the login changed); it is retried when the app is reopened or brought forward. */
  permanent?: boolean;
  /** Kept on the phone for the office to review (cleaner removed from the appointment, or its property changed). */
  review?: boolean;
  locallyStored?: boolean;
  attempts?: number;
  retryAt?: number;
};
/** Keeps unsent photos on the phone until they are safely stored. */
export type QueueStorage<M = unknown> = {
  save: (item: QueueItem<M>) => Promise<unknown>;
  drop: (id: string) => Promise<unknown>;
};
export type QueueHandlers<M> = {
  /** Uploads and registers one photo; resolves with the saved photo id. */
  upload: (item: QueueItem<M>) => Promise<string>;
  onSaved?: (savedId: string) => void;
  onFailed?: (message: string) => void;
  /** Called once the queue has nothing left to send, with ids saved since the last drain. */
  onDrained?: (savedIds: string[]) => void;
  storage?: QueueStorage<M>;
  /** The photo is still uploading, but could not be kept on the phone. */
  onStorageError?: (message: string) => void;
};

export class UploadQueue<M = unknown> {
  private items: QueueItem<M>[] = [];
  private listeners = new Set<() => void>();
  private savedSinceDrain: string[] = [];
  private active = 0;
  private paused = false;
  private disposed = false;
  private savedTotal = 0;
  get savedCount() { return this.savedTotal; }
  /** Pending phone-copy writes, so a fast upload never deletes the copy before it is written. */
  private storing = new Map<string, Promise<unknown>>();
  handlers: QueueHandlers<M>;
  constructor(handlers: QueueHandlers<M>, private concurrency = 2) { this.handlers = handlers; }

  getItems = () => this.items;
  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  get busy() { return this.items.some(i => i.status === "storing" || i.status === "waiting" || i.status === "uploading"); }

  add(entries: { id: string; file: File | Blob; meta: M; previewUrl?: string | null }[], opts?: { stored?: boolean }) {
    if (this.disposed || !entries.length) return;
    // The same photo can arrive twice (e.g. a screen remount re-reads the phone copy) — never queue it twice.
    const known = new Set(this.items.map(i => i.id));
    const fresh = entries.filter(e => { if (known.has(e.id)) return false; known.add(e.id); return true; });
    if (!fresh.length) return;
    const items = fresh.map(e => ({ id: e.id, file: e.file, meta: e.meta, previewUrl: e.previewUrl ?? null, status: (!opts?.stored && this.handlers.storage ? "storing" : "waiting") as QueueStatus, locallyStored: !!opts?.stored }));
    this.set([...this.items, ...items]);
    // Photos restored from the phone are already kept there; new ones must be.
    if (!opts?.stored) items.forEach(i => this.keep(i));
    this.pump();
  }
  /** Photos already kept on the phone, queued by id only so no image data is held in memory while they wait. */
  addStored(ids: string[]) {
    if (this.disposed || !ids.length) return;
    const known = new Set(this.items.map(i => i.id));
    const fresh = [...new Set(ids)].filter(id => !known.has(id));
    if (!fresh.length) return;
    this.set([...this.items, ...fresh.map(id => ({ id, file: null, meta: undefined as M, previewUrl: null, status: "waiting" as QueueStatus, locallyStored: true }))]);
    this.pump();
  }
  retry(id: string) {
    const item = this.items.find(i => i.id === id && i.status === "failed");
    if (!item) return;
    if (this.handlers.storage && !item.locallyStored) {
      this.patch(id, { status: "storing", error: undefined });
      this.keep(item);
    } else this.patch(id, { status: "waiting", error: undefined, retryAt: 0 });
    this.pump();
  }
  /** Online/foreground resumes immediately; periodic checks respect backoff. */
  resume(immediate = true) {
    if (this.disposed) return;
    this.paused = false;
    for (const item of this.items) {
      // Reopening the app, regaining signal or tapping Retry re-tries everything; the timer only what is due.
      if (item.status === "failed" && (immediate || (!item.permanent && (item.retryAt ?? 0) <= Date.now()))) this.retry(item.id);
    }
    this.pump();
  }
  pause() { this.paused = true; }
  async settledStorage() { await Promise.allSettled([...this.storing.values()]); }
  dispose() { this.disposed = true; this.paused = true; this.items.forEach(i=>this.release(i)); this.set([]); this.listeners.clear(); }
  hasRetryable() {
    return this.items.some(i => i.status === "failed" && !i.permanent);
  }
  /** Drop an item that is not currently uploading (failed, waiting, or already saved). */
  remove(id: string) {
    const item = this.items.find(i => i.id === id);
    if (!item || item.status === "uploading") return;
    this.release(item);
    this.set(this.items.filter(i => i.id !== id));
    void this.dropStored(id);
  }
  /** Forget saved items once the photo list shows them. */
  pruneSaved(visibleIds: Set<string>) {
    const keep = this.items.filter(i => !(i.status === "saved" && i.savedId && visibleIds.has(i.savedId)));
    if (keep.length === this.items.length) return;
    this.items.filter(i => !keep.includes(i)).forEach(i => this.release(i));
    this.set(keep);
  }

  private release(item: QueueItem<M>) {
    if (item.previewUrl && typeof URL !== "undefined" && URL.revokeObjectURL) URL.revokeObjectURL(item.previewUrl);
  }
  private set(next: QueueItem<M>[]) { this.items = next; this.listeners.forEach(l => l()); }
  private patch(id: string, p: Partial<QueueItem<M>>) { this.set(this.items.map(i => (i.id === id ? { ...i, ...p } : i))); }

  private keep(item: QueueItem<M>) {
    const storage = this.handlers.storage;
    if (!storage) return;
    let started: Promise<unknown>;
    try { started = Promise.resolve(storage.save(item)); } catch (e) { started = Promise.reject(e); }
    const write = started.then(() => {
      if (this.disposed) return;
      this.patch(item.id, { status: "waiting", locallyStored: true });
      this.pump();
    }).catch((e) => {
      const message = e instanceof Error ? e.message : "Could not keep the photo on this phone";
      this.patch(item.id, { status: "failed", locallyStored: false, error: message, retryAt: Date.now() + 60_000 });
      this.handlers.onStorageError?.(message);
    });
    this.storing.set(item.id, write);
  }
  private async dropStored(id: string) {
    const storage = this.handlers.storage;
    if (!storage) return;
    // Wait for the phone copy to finish writing first, otherwise it would outlive the upload and be sent twice.
    await this.storing.get(id);
    this.storing.delete(id);
    await Promise.resolve(storage.drop(id)).catch(() => {});
  }

  private pump() {
    // No signal: photos stay queued instead of failing, and send when it returns.
    if (this.paused || (typeof navigator !== "undefined" && navigator.onLine === false)) return;
    const connection = typeof navigator !== "undefined" ? (navigator as Navigator & { connection?: { effectiveType?: string; saveData?: boolean } }).connection : undefined;
    const limit = connection?.saveData || /(^|-)2g$/.test(connection?.effectiveType ?? "") ? 1 : this.concurrency;
    while (this.active < limit) {
      const next = this.items.find(i => i.status === "waiting");
      if (!next) break;
      this.active++;
      this.patch(next.id, { status: "uploading" });
      void this.run(next.id);
    }
    if (this.active === 0 && !this.busy && this.savedSinceDrain.length) {
      const ids = this.savedSinceDrain;
      this.savedSinceDrain = [];
      this.handlers.onDrained?.(ids);
    }
  }
  private async run(id: string) {
    const item = this.items.find(i => i.id === id);
    try {
      if (!item) return;
      const savedId = await this.handlers.upload(item);
      if (this.disposed) return;
      this.savedTotal++;
      this.savedSinceDrain.push(savedId);
      this.release(item);
      this.patch(id, { status: "saved", savedId, previewUrl: null, file: new Blob() });
      // The copy is safe on the server, so the phone copy is no longer needed.
      void this.dropStored(id);
      this.handlers.onSaved?.(savedId);
    } catch (e) {
      if (this.disposed) return;
      const flags = (e instanceof Error ? e : {}) as { permanent?: boolean; review?: boolean; gone?: boolean };
      if (flags.gone === true) {
        // The phone copy is no longer there (already sent and confirmed elsewhere): nothing left to send.
        this.set(this.items.filter(i => i.id !== id));
        return;
      }
      const message = e instanceof Error ? e.message : "Upload failed";
      const permanent = flags.permanent === true;
      const attempts = (item?.attempts ?? 0) + 1;
      this.patch(id, { status: "failed", error: message, permanent, review: flags.review === true, attempts, retryAt: Date.now() + photoRetryDelay(attempts) });
      this.handlers.onFailed?.(message);
    } finally {
      this.active--;
      this.pump();
    }
  }
}

const registry = new Map<string, UploadQueue<any>>();
export type PhotoQueueSnapshot = { scope:string; items:QueueItem<any>[]; saved:number };
const queueListeners = new Set<()=>void>();
const EMPTY_QUEUES: PhotoQueueSnapshot[] = [];
let queueSnapshot: PhotoQueueSnapshot[] = EMPTY_QUEUES;
function publishQueues() { queueSnapshot = [...registry].map(([scope,q])=>({scope,items:q.getItems(),saved:q.savedCount})); queueListeners.forEach(fn=>fn()); }
export const subscribePhotoQueues=(fn:()=>void)=>{queueListeners.add(fn);return()=>{queueListeners.delete(fn);};};
export const getPhotoQueues=()=>queueSnapshot;
export const getServerPhotoQueues=()=>EMPTY_QUEUES;
export async function disposeAllPhotoQueues(){const queues=[...registry.values()];for(const q of queues)q.dispose();registry.clear();publishQueues();await Promise.all(queues.map(q=>q.settledStorage()));}

/** One queue per viewer + appointment; handlers are refreshed on every call. */
export function photoUploadQueue<M>(key: string, handlers: QueueHandlers<M>): UploadQueue<M> {
  let q = registry.get(key) as UploadQueue<M> | undefined;
  if (!q) { q = new UploadQueue<M>(handlers, PHOTO_MAX_PARALLEL); registry.set(key, q); q.subscribe(publishQueues); }
  else q.handlers = handlers;
  return q;
}
/** Signal is back: every queue sends what failed for a fixable reason. */
export function resumeAllPhotoQueues(immediate = true) {
  for (const q of registry.values()) q.resume(immediate);
}
export function pauseAllPhotoQueues() { for (const q of registry.values()) q.pause(); }

export function photoRetryDelay(attempt: number) { return Math.min(300_000, 5000 * 2 ** Math.min(6, Math.max(0, attempt - 1))); }

export function anyPhotoUploadsPending() {
  for (const q of registry.values()) if (q.busy) return true;
  return false;
}

// A single small budget across appointments prevents several old jobs from flooding a phone.
// How many run at once follows the measured pace (photo-pace.ts); today's photos go first, older ones are never starved.
let uploadSlots = 0;
let recentStreak = 0;
const slotWaiters: Record<"recent" | "older", (() => void)[]> = { recent: [], older: [] };
function slotLimit() {
  const connection=typeof navigator!=='undefined'?(navigator as Navigator & {connection?:{effectiveType?:string;saveData?:boolean}}).connection:undefined;
  return connection?.saveData||/(^|-)2g$/.test(connection?.effectiveType??'')?1:currentPhotoParallel();
}
function wakeSlotWaiters() {
  while (uploadSlots < slotLimit()) {
    const kind = pickWaiter(slotWaiters.recent.length, slotWaiters.older.length, recentStreak);
    if (!kind) return;
    recentStreak = kind === "recent" ? recentStreak + 1 : 0;
    uploadSlots++;
    slotWaiters[kind].shift()?.();
  }
}
export async function withPhotoUploadSlot<T>(work:()=>Promise<T>, recent = false):Promise<T>{
  await new Promise<void>(resolve=>{ slotWaiters[recent ? "recent" : "older"].push(resolve); wakeSlotWaiters(); });
  try{return await work();}finally{uploadSlots--;wakeSlotWaiters();}
}
/** Photos sending or about to send right now (for tests and status). */
export const photoUploadSlotsInUse = () => uploadSlots;

/** Run tasks with a fixed number in flight, preserving result order. */
export async function mapWithConcurrency<T, R>(items: T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); }
  });
  await Promise.all(workers);
  return out;
}
