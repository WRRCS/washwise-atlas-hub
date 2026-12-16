// Phase 2 library-level test on a real browser: real IndexedDB, real XMLHttpRequest, real canvas shrinking,
// the real Screen Wake Lock API, and a local fake upload service. Simulated cleaners and photos only.
import { UploadQueue, withPhotoUploadSlot, type QueueItem } from '../../../src/lib/photo-upload-queue';
import { listViewerOutbox, loadOutboxItem, deleteOutboxItems } from '../../../src/lib/photo-outbox';
import { stallGuardedFetch, withTimeout, UploadStalledError } from '../../../src/lib/photo-transfer';
import { currentPhotoParallel, isConnectionTrouble, isRecentPhotoScope, markRecentPhotoScope, notePhotoProgress, notePhotoUpload, photoErrorCode, resetPhotoPace } from '../../../src/lib/photo-pace';
import { compressPhotoForUpload, shrinkStatus, browserShrinkStore } from '../../../src/lib/photo-compress';
import { getWakeState, updatePhotoWakeLock, setKeepAwakeEnabled } from '../../../src/lib/photo-wake-lock';
const w = window as any;
const A = 'sim2-cleaner-a', B = 'sim2-cleaner-b';
const rawDb = () => new Promise<IDBDatabase>((res, rej) => { const r = indexedDB.open('wrrcs-photo-outbox', 1); r.onupgradeneeded = () => { const s = r.result.createObjectStore('photos', { keyPath: 'id' }); s.createIndex('scope', 'scope'); s.createIndex('viewerId', 'viewerId'); }; r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const dims = async (b: Blob) => { const bmp = await createImageBitmap(b); const d = { w: bmp.width, h: bmp.height }; bmp.close(); return d; };
w.p2 = {
  A, B,
  async seed(viewer: string, job: string, n: number, bytes: number, prefix: string) {
    const db = await rawDb();
    const body = new Uint8Array(bytes); crypto.getRandomValues(body.subarray(0, Math.min(bytes, 65536)));
    for (let start = 0; start < n; start += 25) {
      const tx = db.transaction('photos', 'readwrite'); const s = tx.objectStore('photos');
      for (let i = start; i < Math.min(n, start + 25); i++) s.put({ id: `${prefix}-${i}`, scope: `${viewer}:${job}`, viewerId: viewer, file: new File([body, String(i)], `IMG_${i}.jpeg`, { type: 'image/jpeg' }), meta: { photo_type: 'after', taken_at: '2026-12-15T18:00:00Z' }, createdAt: Date.now() });
      await new Promise<void>((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error); });
    }
    return (await listViewerOutbox(viewer)).length;
  },
  async run(server: string, opts: { signedIn: boolean; stallMs: number; recent?: string[]; resetPace?: boolean }) {
    if (opts.resetPace !== false) resetPhotoPace();
    const state = { signedIn: opts.signedIn, loaded: 0, peak: 0, stalls: 0, wrongOwner: 0, slots: 0, slotPeak: 0, paceLow: 9, paceHigh: 0 };
    const guard = { stallMs: opts.stallMs, responseMs: opts.stallMs, maxMs: 600000 };
    for (const job of opts.recent ?? []) markRecentPhotoScope(`${A}:${job}`);
    const queues: UploadQueue<any>[] = [];
    const handler = (scope: string) => ({
      upload: (queued: QueueItem<any>) => withPhotoUploadSlot(async () => {
        state.slots++; state.slotPeak = Math.max(state.slotPeak, state.slots);
        let sending = false, t0 = 0, bytes = 0;
        try {
          if (!state.signedIn) throw Object.assign(new Error('Sign in again to finish sending photos.'), { code: 'signed_out' });
          const rec = await loadOutboxItem<any>(queued.id);
          if (!rec) throw Object.assign(new Error('gone'), { gone: true });
          if (rec.viewerId !== A || rec.scope !== scope) { state.wrongOwner++; throw Object.assign(new Error('review'), { permanent: true, review: true }); }
          state.loaded++; state.peak = Math.max(state.peak, state.loaded);
          try {
            const prep = await withTimeout((signal) => fetch(`${server}/prepare?id=${queued.id}&scope=${encodeURIComponent(scope)}`, { method: 'POST', signal }).then((r) => r.json()), opts.stallMs);
            if (!prep.already_stored) {
              sending = true; t0 = Date.now(); bytes = rec.file.size;
              const res = await stallGuardedFetch(guard, notePhotoProgress)(`${server}/upload?id=${queued.id}`, { method: 'PUT', body: rec.file });
              if (!res.ok) throw new Error(`upload ${res.status}`);
              sending = false;
              notePhotoUpload({ ok: true, bytes, ms: Date.now() - t0 });
            }
            const done = await withTimeout((signal) => fetch(`${server}/register?id=${queued.id}&scope=${encodeURIComponent(scope)}`, { method: 'POST', signal }).then((r) => r.json()), opts.stallMs);
            notePhotoProgress();
            return done.id as string;
          } finally { state.loaded--; }
        } catch (e) {
          if (e instanceof UploadStalledError) state.stalls++;
          const code = photoErrorCode(e);
          if (isConnectionTrouble(code)) notePhotoUpload({ ok: false, bytes, ms: sending ? Date.now() - t0 : 0 });
          throw e;
        } finally { state.slots--; const p = currentPhotoParallel(); state.paceLow = Math.min(state.paceLow, p); state.paceHigh = Math.max(state.paceHigh, p); }
      }, isRecentPhotoScope(scope)),
      storage: { save: async () => {}, drop: (id: string) => deleteOutboxItems([id]) },
    });
    const entries = await listViewerOutbox(A);
    const byScope = new Map<string, string[]>();
    for (const e of entries) byScope.set(e.scope, [...(byScope.get(e.scope) ?? []), e.id]);
    for (const [scope, ids] of byScope) { const q = new UploadQueue<any>(handler(scope), 3); queues.push(q); q.addStored(ids); }
    w.p2State = state; w.p2Queues = queues;
    if (w.p2Timer) clearInterval(w.p2Timer);
    w.p2Timer = setInterval(() => queues.forEach((q) => q.resume(false)), 1000); // the app's periodic retry check
    return { queued: queues.reduce((n, q) => n + q.getItems().length, 0), heldInMemory: queues.reduce((n, q) => n + q.getItems().filter((i) => i.file !== null).length, 0) };
  },
  sendAllNow() { notePhotoProgress(); for (const q of w.p2Queues) q.resume(true); },
  signIn() { w.p2State.signedIn = true; },
  pace() { return currentPhotoParallel(); },
  status() {
    const items = w.p2Queues.flatMap((q: UploadQueue<any>) => q.getItems());
    const by: Record<string, number> = {}; for (const i of items) by[i.status] = (by[i.status] ?? 0) + 1;
    return { by, ...w.p2State };
  },
  async left() { return { a: (await listViewerOutbox(A)).length, b: (await listViewerOutbox(B)).length }; },
  async cleanup() {
    const db = await rawDb(); const tx = db.transaction('photos', 'readwrite'); const s = tx.objectStore('photos');
    for (const v of [A, B]) { const r = s.index('viewerId').getAllKeys(v); r.onsuccess = () => r.result.forEach((k) => s.delete(k)); }
    await new Promise<void>((res) => { tx.oncomplete = () => res(); });
    for (const k of ['wrrcs-photo-shrink-pending', 'wrrcs-photo-shrink-crashes', 'wrrcs-photo-shrink-meta', 'wrrcs-photo-keep-awake']) localStorage.removeItem(k);
  },
  // A detailed 12-megapixel picture, like a phone camera produces.
  async shrinkCameraPhoto() {
    const c = document.createElement('canvas'); c.width = 4032; c.height = 3024; const g = c.getContext('2d')!;
    const grad = g.createLinearGradient(0, 0, 4032, 3024); grad.addColorStop(0, '#7a5'); grad.addColorStop(1, '#246'); g.fillStyle = grad; g.fillRect(0, 0, 4032, 3024);
    for (let i = 0; i < 60000; i++) { g.fillStyle = `hsl(${(i * 37) % 360} ${40 + (i % 50)}% ${20 + (i % 60)}%)`; g.fillRect((i * 7919) % 4032, (i * 104729) % 3024, 3 + (i % 40), 3 + (i % 23)); }
    const big = await new Promise<Blob>((res) => c.toBlob((b) => res(b!), 'image/jpeg', 0.97));
    const file = new File([big], 'IMG_0001.HEIC.jpeg', { type: 'image/jpeg' });
    const out = await compressPhotoForUpload(file, 'p2-shrink-1');
    return { before: file.size, after: out.size, type: out.type, name: out.name, ...(await dims(out)), originalUntouched: file.size === big.size };
  },
  async shrinkUnreadable() {
    const junk = new Uint8Array(2_000_000); crypto.getRandomValues(junk.subarray(0, 65536));
    const file = new File([junk], 'IMG_0002.heic', { type: 'image/heic' });
    const out = await compressPhotoForUpload(file, 'p2-shrink-2');
    return { sameFile: out === file, size: out.size, status: shrinkStatus(browserShrinkStore()) };
  },
  async shrinkRotated(b64: string) {
    const bin = atob(b64); const bytes = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const out = await compressPhotoForUpload(new File([bytes], 'rotated.jpg', { type: 'image/jpeg' }), 'p2-shrink-3');
    // Top-left pixel of the upright picture is red in the source.
    const bmp = await createImageBitmap(out); const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height; c.getContext('2d')!.drawImage(bmp, 0, 0);
    const px = c.getContext('2d')!.getImageData(20, 20, 1, 1).data;
    return { before: bytes.length, after: out.size, w: bmp.width, h: bmp.height, topLeft: [px[0], px[1], px[2]] };
  },
  async wake() {
    const out: Record<string, string> = {};
    setKeepAwakeEnabled(true);
    notePhotoProgress(); await updatePhotoWakeLock(true); out.uploading = getWakeState();
    await updatePhotoWakeLock(false); out.finished = getWakeState();
    await new Promise((r) => setTimeout(r, 1100)); notePhotoProgress(); await updatePhotoWakeLock(true); out.resumed = getWakeState();
    setKeepAwakeEnabled(false); await updatePhotoWakeLock(true); out.switchedOffByCleaner = getWakeState();
    setKeepAwakeEnabled(true);
    const real = (navigator as any).wakeLock;
    Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request: () => Promise.reject(new DOMException('battery saver', 'NotAllowedError')) } });
    await updatePhotoWakeLock(true); out.refusedByPhone = getWakeState();
    Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: undefined });
    await updatePhotoWakeLock(true); out.notSupported = getWakeState();
    Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: real });
    await updatePhotoWakeLock(false);
    return out;
  },
};
