import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { UploadQueue, photoUploadQueue, disposeAllPhotoQueues, type QueueItem } from "../../src/lib/photo-upload-queue";
import { UploadStalledError, withTimeout } from "../../src/lib/photo-transfer";
import { photoNeedsOfficeReview, PHOTO_REVIEW_ASSIGNMENT, PHOTO_REVIEW_PROPERTY, PHOTO_REVIEW_UNASSIGNED } from "../../src/lib/photo-capture-validation";

const tick = async (n = 5) => { for (let i = 0; i < n; i++) await Promise.resolve(); };
const drain = async (q: UploadQueue<unknown>) => { for (let i = 0; i < 5000 && q.busy; i++) await tick(); };
afterEach(() => { vi.useRealTimers(); });

/** A phone store holding photo bytes; the queue itself must never hold them while photos wait. */
function phone(ids: string[]) {
  const store = new Map(ids.map((id) => [id, new Blob([`image-${id}`])]));
  return { store, dropped: [] as string[] };
}

describe("photo recovery", () => {
  it("queues 300 waiting photos without holding any image data, and sends each exactly once", async () => {
    const ids = Array.from({ length: 300 }, (_, i) => `p-${i}`);
    const { store, dropped } = phone(ids);
    const sent: string[] = [];
    let loaded = 0, peak = 0;
    const q = new UploadQueue<unknown>({
      upload: async (item) => {
        expect(item.file).toBeNull();
        const blob = store.get(item.id);
        if (!blob) throw Object.assign(new Error("gone"), { gone: true });
        loaded++; peak = Math.max(peak, loaded);
        await tick();
        sent.push(item.id); loaded--;
        return `saved-${item.id}`;
      },
      storage: { save: async () => {}, drop: async (id) => { dropped.push(id); store.delete(id); } },
    }, 2);
    q.addStored(ids);
    q.addStored(ids); // a second listing must not queue anything twice
    expect(q.getItems()).toHaveLength(300);
    expect(q.getItems().every((i) => i.file === null)).toBe(true);
    await drain(q);
    await tick(20);
    expect(sent).toHaveLength(300);
    expect(new Set(sent).size).toBe(300);
    expect(peak).toBeLessThanOrEqual(2);
    expect(dropped.sort()).toEqual([...ids].sort());
  });

  it("two frozen uploads are cancelled, release their places, and are retried without duplicates", async () => {
    vi.useFakeTimers();
    const ids = Array.from({ length: 10 }, (_, i) => `p-${i}`);
    const { store } = phone(ids);
    const attempts = new Map<string, number>();
    const server = new Set<string>();
    const q = new UploadQueue<unknown>({
      upload: (item) => withTimeout(async () => {
        const n = (attempts.get(item.id) ?? 0) + 1; attempts.set(item.id, n);
        // The first try of the first two photos freezes forever.
        if ((item.id === "p-0" || item.id === "p-1") && n === 1) await new Promise(() => {});
        server.add(item.id);
        return item.id;
      }, 45_000),
      storage: { save: async () => {}, drop: async (id) => { store.delete(id); } },
    }, 2);
    q.addStored(ids);
    await vi.advanceTimersByTimeAsync(1000);
    // Both places are held by frozen uploads: nothing else has moved yet.
    expect(server.size).toBe(0);
    await vi.advanceTimersByTimeAsync(45_000);
    // The frozen two were cancelled and kept; the other eight went through.
    expect(server.size).toBe(8);
    expect(q.getItems().filter((i) => i.status === "failed").map((i) => i.id).sort()).toEqual(["p-0", "p-1"]);
    expect(store.has("p-0") && store.has("p-1")).toBe(true);
    await vi.advanceTimersByTimeAsync(6000);
    q.resume(false);
    await vi.advanceTimersByTimeAsync(1000);
    expect(server.size).toBe(10);
    expect(store.size).toBe(0);
    expect([...attempts.values()].reduce((a, b) => a + b, 0)).toBe(12);
  });

  it("a step that answers in time is not cancelled, and a late one aborts its request", async () => {
    vi.useFakeTimers();
    await expect(withTimeout(async () => "ok", 1000)).resolves.toBe("ok");
    let aborted = false;
    const late = withTimeout((signal) => new Promise<string>(() => { signal.addEventListener("abort", () => { aborted = true; }); }), 1000);
    const outcome = expect(late).rejects.toBeInstanceOf(UploadStalledError);
    await vi.advanceTimersByTimeAsync(1001);
    await outcome;
    expect(aborted).toBe(true);
  });

  it("signing out keeps every unsent photo, and the same cleaner resumes them after signing back in", async () => {
    const ids = ["a", "b", "c"];
    const { store, dropped } = phone(ids);
    let signedIn = false;
    const sent: string[] = [];
    const handlers = {
      upload: async (item: QueueItem<unknown>) => { if (!signedIn) throw new Error("Sign in again"); sent.push(item.id); return item.id; },
      storage: { save: async () => {}, drop: async (id: string) => { dropped.push(id); store.delete(id); } },
    };
    photoUploadQueue("cleaner-a:job-1", handlers).addStored(ids);
    await tick(20);
    await disposeAllPhotoQueues(); // sign-out
    expect(store.size).toBe(3);
    expect(dropped).toEqual([]);
    signedIn = true;
    const again = photoUploadQueue("cleaner-a:job-1", handlers);
    again.addStored([...store.keys()]);
    await drain(again); await tick(20);
    expect(sent.sort()).toEqual(ids);
    expect(store.size).toBe(0);
    await disposeAllPhotoQueues();
  });

  it("photos held for office review stay on the phone and are retried only when the app is brought forward", async () => {
    const { store } = phone(["x"]);
    let allowed = false, calls = 0;
    const q = new UploadQueue<unknown>({
      upload: async (item) => { calls++; if (!allowed) throw Object.assign(new Error("review"), { permanent: true, review: true }); return item.id; },
      storage: { save: async () => {}, drop: async (id) => { store.delete(id); } },
    });
    q.addStored(["x"]);
    await tick(20);
    expect(q.getItems()[0]).toMatchObject({ status: "failed", review: true, permanent: true });
    q.resume(false); await tick(20);
    expect(calls).toBe(1);
    expect(store.has("x")).toBe(true);
    allowed = true; // the office put the cleaner back on the appointment
    q.resume(true); await tick(20);
    expect(calls).toBe(2);
    expect(store.has("x")).toBe(false);
  });

  it("recognises exactly the server refusals that mean keep-for-review", () => {
    for (const m of [PHOTO_REVIEW_ASSIGNMENT, PHOTO_REVIEW_PROPERTY, PHOTO_REVIEW_UNASSIGNED]) expect(photoNeedsOfficeReview(m)).toBe(true);
    expect(photoNeedsOfficeReview("Network request failed")).toBe(false);
  });

  it("no code path wipes the phone's photo store", () => {
    const outbox = readFileSync("src/lib/photo-outbox.ts", "utf8");
    const root = readFileSync("src/routes/__root.tsx", "utf8");
    expect(outbox).not.toMatch(/\.clear\(\)|deleteDatabase/);
    expect(root).not.toMatch(/clearOutbox|photo-outbox/);
    expect(outbox).toMatch(/const DB_VERSION = 1;/);
  });
});
