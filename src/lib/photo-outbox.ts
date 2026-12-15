/**
 * Unsent-photo outbox.
 *
 * A captured photo is written to the phone's own storage the moment it is
 * taken and deleted only once the copy is safely on the server. That way a
 * cleaner who loses signal, or closes the app mid-clean, does not lose the
 * picture: it is still on the phone and sends itself when signal returns.
 *
 * Records are scoped to the cleaner + appointment and hold no signed URLs.
 * NOTHING here is ever deleted automatically: not on sign-out, an expired
 * session, an app update, age, or a retry count. A record is removed only after
 * the server confirmed the photo, or when the cleaner removes it herself.
 * Another account on the same phone can never read or send these records:
 * every read is keyed by the signed-in cleaner's id.
 */
export type OutboxMeta = Record<string, unknown>;

export type OutboxRecord<M extends OutboxMeta = OutboxMeta> = {
  id: string;
  /** viewerId:jobId (plus a surface suffix for the Leaving dialog). */
  scope: string;
  viewerId: string;
  file: Blob;
  meta: M;
  createdAt: number;
};

/** Legacy threshold retained for callers; unsynchronized originals never expire. */
export const OUTBOX_MAX_AGE_MS = 1000 * 60 * 60 * 24 * 7;

export function isOutboxRecordExpired(record: { createdAt: number }, now = Date.now()): boolean {
  void record; void now;
  return false;
}

/** One place that decides how outbox/queue keys are shaped. */
export function outboxScope(viewerId: string, jobId: string, surface?: string): string {
  return surface ? `${viewerId}:${jobId}:${surface}` : `${viewerId}:${jobId}`;
}

const DB_NAME = "wrrcs-photo-outbox";
const DB_VERSION = 1;
const STORE = "photos";

export function outboxAvailable(): boolean {
  return typeof indexedDB !== "undefined";
}

let dbPromise: Promise<IDBDatabase> | null = null;
let persistenceRequested = false;

function openDb(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) {
          const store = db.createObjectStore(STORE, { keyPath: "id" });
          store.createIndex("scope", "scope", { unique: false });
          store.createIndex("viewerId", "viewerId", { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error("Could not open photo storage"));
      req.onblocked = () => reject(new Error("Photo storage is busy"));
    });
  }
  // Never hand back a cached rejection: allow a later retry to open the database again.
  return dbPromise.catch((err) => {
    dbPromise = null;
    throw err;
  });
}

function done(t: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    t.oncomplete = () => resolve();
    t.onabort = () => reject(t.error ?? new Error("Photo storage write failed"));
    t.onerror = () => reject(t.error ?? new Error("Photo storage write failed"));
  });
}

function result<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Photo storage read failed"));
  });
}

/** Unsent photos for one appointment (with image data), oldest first. Never discards anything. */
export async function loadOutbox<M extends OutboxMeta>(scope: string): Promise<OutboxRecord<M>[]> {
  if (!outboxAvailable()) return [];
  let found: OutboxRecord<M>[] = [];
  try {
    const db = await openDb();
    found = (await result(db.transaction(STORE, "readonly").objectStore(STORE).index("scope").getAll(scope))) as OutboxRecord<M>[];
  } catch (error) {
    throw new Error(error instanceof Error ? error.message : "Could not read pending photos on this device");
  }
  return found.filter(Boolean).sort((a, b) => a.createdAt - b.createdAt);
}

/** Every unsent photo this cleaner has on the phone, across appointments. Never age-delete pending photos. */
export async function loadViewerOutbox<M extends OutboxMeta>(viewerId: string): Promise<OutboxRecord<M>[]> {
  if (!outboxAvailable()) return [];
  let found: OutboxRecord<M>[] = [];
  try {
    const db = await openDb();
    found = (await result(db.transaction(STORE, "readonly").objectStore(STORE).index("viewerId").getAll(viewerId))) as OutboxRecord<M>[];
  } catch (error) {
    throw new Error(error instanceof Error ? error.message : "Could not read pending photos on this device");
  }
  return found.filter(r => r && r.viewerId === viewerId).sort((a, b) => a.createdAt - b.createdAt);
}

export type OutboxEntry = { id: string; scope: string };

/**
 * Which unsent photos this cleaner has, WITHOUT reading any image data: only
 * record ids and their appointment scope come back, so hundreds of waiting
 * photos cost almost no memory. The image itself is read one at a time with
 * loadOutboxItem when that photo is about to be sent.
 */
export async function listViewerOutbox(viewerId: string): Promise<OutboxEntry[]> {
  if (!outboxAvailable()) return [];
  const db = await openDb();
  const store = db.transaction(STORE, "readonly").objectStore(STORE);
  const entries = new Map<string, string>();
  await new Promise<void>((resolve, reject) => {
    // Scopes always begin "<viewerId>:", so a key-only walk of the scope index never touches the photos.
    const req = store.index("scope").openKeyCursor(IDBKeyRange.bound(`${viewerId}:`, `${viewerId}:\uffff`));
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) { resolve(); return; }
      entries.set(String(cursor.primaryKey), String(cursor.key));
      cursor.continue();
    };
    req.onerror = () => reject(req.error ?? new Error("Could not read pending photos on this device"));
  });
  // Safety net for records saved by any earlier app version: anything filed under this cleaner but
  // missed above is looked up individually, so no stored photo is ever skipped.
  const ids = (await result(store.index("viewerId").getAllKeys(viewerId))).map(String);
  for (const id of ids) {
    if (entries.has(id)) continue;
    const record = await loadOutboxItem(id);
    if (record && record.viewerId === viewerId) entries.set(id, record.scope);
  }
  return [...entries].map(([id, scope]) => ({ id, scope }));
}

/** Reads one stored photo (image + details) just before it is sent. Null when it is no longer on the phone. */
export async function loadOutboxItem<M extends OutboxMeta>(id: string): Promise<OutboxRecord<M> | null> {
  if (!outboxAvailable()) return null;
  const db = await openDb();
  const record = await result(db.transaction(STORE, "readonly").objectStore(STORE).get(id));
  return (record as OutboxRecord<M> | undefined) ?? null;
}

/**
 * The appointment whose photos are ready to send on their own, or null for photos
 * still sitting on a screen (e.g. the Leaving dialog before the cleaner taps Leaving).
 */
export function sendableOutboxJob(scope: string, viewerId: string): string | null {
  const parts = scope.split(":");
  if (parts.length !== 2 || parts[0] !== viewerId || !parts[1]) return null;
  return parts[1];
}

/** Leaving-screen photos left this long are treated as abandoned on that screen. */
export const LEAVING_STRANDED_MS = 1000 * 60 * 60 * 6;

/**
 * Photos added on the Leaving screen wait there until the cleaner taps Leaving.
 * If she can no longer do that — a manager clocked her out, the cleaning was
 * finished by a teammate, or the screen was abandoned hours ago — nothing would
 * ever show them again, so they go to the background sender instead of being
 * lost. Returns the appointment to send them to, or null to leave them be.
 */
export function strandedLeavingJob(
  record: { scope: string; createdAt: number },
  viewerId: string,
  state: { openJobIds: ReadonlySet<string>; finishedJobIds: ReadonlySet<string>; now?: number },
): string | null {
  const parts = record.scope.split(":");
  if (parts.length !== 3 || parts[0] !== viewerId || parts[2] !== "leaving" || !parts[1]) return null;
  const jobId = parts[1];
  if (state.openJobIds.has(jobId)) return null;
  const old = (state.now ?? Date.now()) - record.createdAt > LEAVING_STRANDED_MS;
  return state.finishedJobIds.has(jobId) || old ? jobId : null;
}

/** Keeps one captured photo on the phone. Rejects when the phone is out of space. */
export async function saveOutboxItem<M extends OutboxMeta>(record: OutboxRecord<M>): Promise<void> {
  if (!outboxAvailable()) throw new Error("This phone cannot keep photos offline");
  if (typeof navigator !== 'undefined' && navigator.storage) {
    if (!persistenceRequested) { persistenceRequested=true; void navigator.storage.persist?.().catch(()=>false); }
    const estimate=await navigator.storage.estimate?.().catch(()=>null);
    if (estimate?.quota && (estimate.usage??0)+record.file.size>estimate.quota) throw new Error('Not enough device storage to keep this photo. Free storage and retry before closing.');
  }
  const db = await openDb();
  const t = db.transaction(STORE, "readwrite");
  t.objectStore(STORE).put(record);
  await done(t);
}

/** Forgets photos that are safely stored or explicitly removed by the cleaner. */
export async function deleteOutboxItems(ids: string[]): Promise<void> {
  if (!outboxAvailable() || !ids.length) return;
  const db = await openDb();
  const t = db.transaction(STORE, "readwrite");
  const store = t.objectStore(STORE);
  ids.forEach((id) => store.delete(id));
  await done(t);
}
