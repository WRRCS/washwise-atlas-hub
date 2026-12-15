// Library-level recovery test on a real browser: real IndexedDB, real XMLHttpRequest, a local fake server.
import { StorageClient } from '@supabase/storage-js';
import { UploadQueue, withPhotoUploadSlot, type QueueItem } from '../../../src/lib/photo-upload-queue';
import { listViewerOutbox, loadOutboxItem, loadOutbox, deleteOutboxItems, outboxScope } from '../../../src/lib/photo-outbox';
import { stallGuardedFetch, withTimeout, UploadStalledError } from '../../../src/lib/photo-transfer';
const w = window as any;
const A = 'sim-cleaner-a', B = 'sim-cleaner-b';
const JOBS = Array.from({ length: 7 }, (_, i) => `sim-job-${i}`);
const rawDb = () => new Promise<IDBDatabase>((res, rej) => { const r = indexedDB.open('wrrcs-photo-outbox', 1); r.onupgradeneeded = () => { const s = r.result.createObjectStore('photos', { keyPath: 'id' }); s.createIndex('scope', 'scope'); s.createIndex('viewerId', 'viewerId'); }; r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const count = async () => { const db = await rawDb(); return new Promise<number>((res) => { const r = db.transaction('photos').objectStore('photos').count(); r.onsuccess = () => res(r.result); }); };
w.recovery = {
  // Writes records exactly as earlier app versions stored them, bypassing the new code.
  async seedOld(bytes: number) {
    const db = await rawDb();
    const body = new Uint8Array(bytes); crypto.getRandomValues(body.subarray(0, Math.min(bytes, 65536)));
    const tx = db.transaction('photos', 'readwrite'); const s = tx.objectStore('photos');
    for (let i = 0; i < 300; i++) s.put({ id: i % 3 ? `17973630${String(i).padStart(5, '0')}-${i.toString(36)}xx` : crypto.randomUUID(), scope: `${A}:${JOBS[i % 7]}`, viewerId: A, file: new File([body, String(i)], `IMG_${8000 + i}.jpeg`, { type: 'image/jpeg' }), meta: i % 2 ? { photo_type: 'after', taken_at: '2026-12-08T18:00:00Z' } : { photo_type: 'before', taken_at: '2026-12-15T18:00:00Z', assignment_id: 'sim-assign', property_id: 'sim-prop' }, createdAt: Date.now() - (i % 9) * 86400000 });
    for (let i = 0; i < 20; i++) s.put({ id: `b-${i}`, scope: `${B}:sim-job-b`, viewerId: B, file: new File([body], 'b.jpeg', { type: 'image/jpeg' }), meta: { photo_type: 'after', taken_at: '2026-12-15T18:00:00Z' }, createdAt: Date.now() });
    s.put({ id: 'a-leaving-1', scope: `${A}:${JOBS[0]}:leaving`, viewerId: A, file: new File([body], 'l.jpeg', { type: 'image/jpeg' }), meta: { photo_type: 'after' }, createdAt: Date.now() });
    await new Promise<void>((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); });
    return count();
  },
  async list() {
    const t0 = performance.now();
    const a = await listViewerOutbox(A), b = await listViewerOutbox(B), none = await listViewerOutbox('sim-cleaner-c');
    const perJob: Record<string, number> = {}; for (const e of a) perJob[e.scope] = (perJob[e.scope] ?? 0) + 1;
    return { a: a.length, b: b.length, none: none.length, total: await count(), perJob, ms: Math.round(performance.now() - t0), aSeesB: a.some((e) => e.scope.startsWith(B)) };
  },
  async run(server: string, opts: { signedIn: boolean; stallMs: number }) {
    const state = { signedIn: opts.signedIn, loaded: 0, peak: 0, stalls: 0, wrongOwner: 0 };
    const guard = { stallMs: opts.stallMs, responseMs: opts.stallMs, maxMs: 120000 };
    const queues: UploadQueue<any>[] = [];
    const handler = (scope: string) => ({
      upload: (queued: QueueItem<any>) => withPhotoUploadSlot(async () => {
        if (!state.signedIn) throw new Error('Sign in again to finish sending photos.');
        const rec = await loadOutboxItem<any>(queued.id);
        if (!rec) throw Object.assign(new Error('gone'), { gone: true });
        if (rec.viewerId !== A || rec.scope !== scope) { state.wrongOwner++; throw Object.assign(new Error('review'), { permanent: true, review: true }); }
        state.loaded++; state.peak = Math.max(state.peak, state.loaded);
        try {
          // 1) authorization (server reports an earlier stored copy), 2) file transfer, 3) confirmation.
          const prep = await withTimeout((signal) => fetch(`${server}/prepare?id=${queued.id}&scope=${encodeURIComponent(scope)}`, { method: 'POST', signal }).then((r) => r.json()), opts.stallMs);
          if (!prep.already_stored) {
            const res = await stallGuardedFetch(guard)(`${server}/upload?id=${queued.id}`, { method: 'PUT', body: rec.file });
            if (!res.ok) throw new Error(`upload ${res.status}`);
          }
          const done = await withTimeout((signal) => fetch(`${server}/register?id=${queued.id}&scope=${encodeURIComponent(scope)}&type=${rec.meta.photo_type}`, { method: 'POST', signal }).then((r) => r.json()), opts.stallMs);
          return done.id as string;
        } catch (e) { if (e instanceof UploadStalledError) state.stalls++; throw e; } finally { state.loaded--; }
      }),
      storage: { save: async () => {}, drop: (id: string) => deleteOutboxItems([id]) },
    });
    const entries = await listViewerOutbox(A);
    const byScope = new Map<string, string[]>();
    for (const e of entries) if (e.scope.split(':').length === 2) byScope.set(e.scope, [...(byScope.get(e.scope) ?? []), e.id]);
    for (const [scope, ids] of byScope) { const q = new UploadQueue<any>(handler(scope), 2); queues.push(q); q.addStored(ids); q.addStored(ids); }
    w.recoveryState = state; w.recoveryQueues = queues;
    w.recoveryLeft = -1;
    setInterval(() => { queues.forEach((q) => q.resume(false)); void listViewerOutbox(A).then((l) => { w.recoveryLeft = l.length; }); }, 1000); // stands in for the app's periodic retry check
    return { queued: queues.reduce((n, q) => n + q.getItems().length, 0), heldInMemory: queues.reduce((n, q) => n + q.getItems().filter((i) => i.file !== null).length, 0) };
  },
  resume() { for (const q of w.recoveryQueues) q.resume(true); },
  signIn() { w.recoveryState.signedIn = true; },
  dispose() { for (const q of w.recoveryQueues) q.dispose(); },
  status() {
    const items = w.recoveryQueues.flatMap((q: UploadQueue<any>) => q.getItems());
    const by: Record<string, number> = {}; for (const i of items) by[i.status] = (by[i.status] ?? 0) + 1;
    return { by, ...w.recoveryState };
  },
  async left() { return { a: (await listViewerOutbox(A)).length, b: (await listViewerOutbox(B)).length, leaving: (await loadOutbox(outboxScope(A, JOBS[0]!, 'leaving'))).length }; },
  async slowButMoving(server: string, bytes: number, stallMs: number) {
    const res = await stallGuardedFetch({ stallMs, responseMs: 60000, maxMs: 120000 })(`${server}/slow?id=slow-1`, { method: 'PUT', body: new Blob([new Uint8Array(bytes)]) });
    return res.status;
  },
  // Real storage endpoint with a deliberately invalid token: proves the request is accepted by the gateway
  // and browser (headers/CORS) and answered with a refusal. Nothing can be created.
  async probeReal(url: string, key: string) {
    const client = new StorageClient(`${url}/storage/v1`, { apikey: key, Authorization: `Bearer ${key}` }, stallGuardedFetch());
    const { error } = await client.from('job-photos').uploadToSignedUrl('sim-probe/never-created.jpg', 'invalid-token', new File(['x'], 'x.jpg', { type: 'image/jpeg' }), { contentType: 'image/jpeg' });
    return { message: error?.message ?? null, status: (error as any)?.status ?? null };
  },
  async cleanup() {
    const db = await rawDb(); const tx = db.transaction('photos', 'readwrite'); const s = tx.objectStore('photos');
    for (const v of [A, B]) { const r = s.index('viewerId').getAllKeys(v); r.onsuccess = () => r.result.forEach((k) => s.delete(k)); }
    await new Promise<void>((res) => { tx.oncomplete = () => res(); });
    return count();
  },
};
