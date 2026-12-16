import { beforeEach, describe, expect, it } from "vitest";
import { beginShrink, endShrink, shrinkStatus, SHRINK_RETRY_AFTER_MS, SHRINK_RECOVERY_SUCCESSES, type ShrinkStore } from "@/lib/photo-compress";
import { INITIAL_PACE, nextPace, pickWaiter, photoErrorCode, isConnectionTrouble, resetPhotoPace, notePhotoUpload, currentPhotoParallel, PHOTO_MAX_PARALLEL } from "@/lib/photo-pace";
import { withPhotoUploadSlot } from "@/lib/photo-upload-queue";
import { shouldKeepAwake, WAKE_IDLE_RELEASE_MS } from "@/lib/photo-wake-lock";
import { photoAttentionText, photoProgressAt, summarizePhotoMonitor, uploadStatusView, describePhotoError, type SyncRow } from "@/lib/photo-sync";

function memoryStore(seed: Record<string, string> = {}): ShrinkStore {
  const m = new Map<string, string>(Object.entries(seed));
  return { get: (k) => m.get(k) ?? null, set: (k, v) => void m.set(k, v), remove: (k) => void m.delete(k) };
}
const crashTwice = (s: ShrinkStore, now: number) => { for (const id of ["a", "b"]) { beginShrink(s, id, "upload", now); beginShrink(s, id, "upload", now); } };

describe("photo shrinking is never switched off for good", () => {
  it("a phone that stopped shrinking under the old app shrinks again after this update", () => {
    const s = memoryStore({ "wrrcs-photo-shrink-crashes": "2" }); // what Ashley's and Dalton's phones hold today
    expect(shrinkStatus(s).enabled).toBe(true);
    expect(beginShrink(s, "new-photo")).toBe(true);
  });
  it("pauses after two crashes, then tries again a day later", () => {
    const s = memoryStore(), t0 = 1_000_000;
    beginShrink(s, "warmup", "upload", t0); endShrink(s, "warmup");
    crashTwice(s, t0);
    expect(beginShrink(s, "c", "upload", t0 + 1000)).toBe(false);
    expect(shrinkStatus(s, "upload", t0 + 1000)).toMatchObject({ enabled: false, reason: "memory_crash" });
    expect(beginShrink(s, "c", "upload", t0 + SHRINK_RETRY_AFTER_MS + 1)).toBe(true);
  });
  it("one more crash during the retry pauses it again straight away", () => {
    const s = memoryStore(), t0 = 1_000_000, later = t0 + SHRINK_RETRY_AFTER_MS + 1;
    beginShrink(s, "warmup", "upload", t0); endShrink(s, "warmup");
    crashTwice(s, t0);
    expect(beginShrink(s, "c", "upload", later)).toBe(true); // app dies again
    expect(beginShrink(s, "c", "upload", later + 10)).toBe(false);
    expect(beginShrink(s, "d", "upload", later + 20)).toBe(false);
  });
  it("forgets an old crash after several clean shrinks", () => {
    const s = memoryStore();
    beginShrink(s, "warmup"); endShrink(s, "warmup");
    beginShrink(s, "a"); beginShrink(s, "a"); // one crash
    for (let i = 0; i < SHRINK_RECOVERY_SUCCESSES; i++) { expect(beginShrink(s, `ok${i}`)).toBe(true); endShrink(s, `ok${i}`); }
    beginShrink(s, "b"); beginShrink(s, "b"); // a single new crash must not pause shrinking
    expect(beginShrink(s, "c")).toBe(true);
  });
  it("a shrink that failed without crashing does not count as a clean one", () => {
    const s = memoryStore();
    beginShrink(s, "warmup"); endShrink(s, "warmup");
    beginShrink(s, "a"); beginShrink(s, "a");
    for (let i = 0; i < SHRINK_RECOVERY_SUCCESSES; i++) { beginShrink(s, `x${i}`); endShrink(s, `x${i}`, "upload", false); }
    beginShrink(s, "b"); beginShrink(s, "b");
    expect(beginShrink(s, "c")).toBe(false);
  });
});

describe("uploads adapt to the measured connection", () => {
  const good = { ok: true, bytes: 800_000, ms: 4000 }; // 200 KB/s
  const fast = { ok: true, bytes: 800_000, ms: 1000 }; // 800 KB/s
  it("drops to one at a time after a stall, timeout or failure", () => {
    expect(nextPace(INITIAL_PACE, { ok: false, bytes: 0, ms: 45000 }).limit).toBe(1);
  });
  it("drops to one at a time when an upload is very slow, even if it succeeded", () => {
    expect(nextPace(INITIAL_PACE, { ok: true, bytes: 800_000, ms: 60_000 }).limit).toBe(1);
  });
  it("returns to two only after two steady uploads, and to three only on a fast connection", () => {
    let p = nextPace(INITIAL_PACE, { ok: false, bytes: 0, ms: 1 });
    p = nextPace(p, good); expect(p.limit).toBe(1);
    p = nextPace(p, good); expect(p.limit).toBe(2);
    for (let i = 0; i < 6; i++) p = nextPace(p, good);
    expect(p.limit).toBe(2);
    for (let i = 0; i < 4; i++) p = nextPace(p, fast);
    expect(p.limit).toBe(PHOTO_MAX_PARALLEL);
    expect(nextPace(p, fast).limit).toBe(PHOTO_MAX_PARALLEL);
  });
  it("ignores tiny transfers that say nothing about speed", () => {
    expect(nextPace(INITIAL_PACE, { ok: true, bytes: 100, ms: 5000 })).toEqual(INITIAL_PACE);
  });
  it("a sign-in or office-review hold does not slow sending down", () => {
    expect(isConnectionTrouble(photoErrorCode({ code: "signed_out" }))).toBe(false);
    expect(isConnectionTrouble(photoErrorCode({ review: true, permanent: true }))).toBe(false);
    expect(photoErrorCode({ name: "UploadStalledError" })).toBe("weak_connection");
    expect(photoErrorCode(new TypeError("Network request failed"))).toBe("offline");
  });
});

describe("today's photos go first without starving older ones", () => {
  it("picks recent first, but an older photo after three recent in a row", () => {
    expect(pickWaiter(5, 5, 0)).toBe("recent");
    expect(pickWaiter(5, 5, 3)).toBe("older");
    expect(pickWaiter(0, 5, 0)).toBe("older");
    expect(pickWaiter(5, 0, 99)).toBe("recent");
    expect(pickWaiter(0, 0, 0)).toBeNull();
  });
  beforeEach(() => resetPhotoPace());
  it("with new photos arriving continuously, every older photo is still sent", async () => {
    notePhotoUpload({ ok: false, bytes: 0, ms: 1 }); // one at a time makes the order exact
    expect(currentPhotoParallel()).toBe(1);
    const order: string[] = [];
    const jobs: Promise<unknown>[] = [];
    const send = (name: string, recent: boolean) => jobs.push(withPhotoUploadSlot(async () => { order.push(name); await Promise.resolve(); }, recent));
    send("first", true);
    for (let i = 0; i < 10; i++) send(`old${i}`, false);
    for (let i = 0; i < 40; i++) send(`new${i}`, true);
    await Promise.all(jobs);
    expect(order.filter((n) => n.startsWith("old"))).toHaveLength(10);
    // All ten older photos were sent before the 40 new ones ran out.
    expect(order.lastIndexOf("old9")).toBeLessThan(order.indexOf("new39"));
    expect(order.indexOf("new0")).toBeLessThan(order.indexOf("old0"));
  });
  it("never runs more at once than the measured limit", async () => {
    let active = 0, peak = 0;
    await Promise.all(Array.from({ length: 30 }, (_, i) => withPhotoUploadSlot(async () => { active++; peak = Math.max(peak, active); await new Promise((r) => setTimeout(r, 1)); active--; }, i % 2 === 0)));
    expect(peak).toBe(2);
  });
});

describe("the screen is kept awake only while photos can actually move", () => {
  const on = { outstanding: true, online: true, visible: true, enabled: true, msSinceProgress: 1000 };
  it("holds while uploading", () => expect(shouldKeepAwake(on)).toBe(true));
  it("releases when finished, offline, in the background, idle too long, or switched off by the cleaner", () => {
    expect(shouldKeepAwake({ ...on, outstanding: false })).toBe(false);
    expect(shouldKeepAwake({ ...on, online: false })).toBe(false);
    expect(shouldKeepAwake({ ...on, visible: false })).toBe(false);
    expect(shouldKeepAwake({ ...on, msSinceProgress: WAKE_IDLE_RELEASE_MS })).toBe(false);
    expect(shouldKeepAwake({ ...on, enabled: false })).toBe(false);
  });
});

describe("compact employee status", () => {
  it("shows progress out of the total", () => expect(uploadStatusView({ saved: 42, pending: 200, failed: 16, review: 0, online: true })).toMatchObject({ kind: "uploading", done: 42, total: 258 }));
  it("shows what is saved on the device when offline", () => expect(uploadStatusView({ saved: 3, pending: 10, failed: 2, review: 0, online: false })).toMatchObject({ kind: "offline", waiting: 12 }));
  it("shows completion, and nothing when there was nothing to send", () => {
    expect(uploadStatusView({ saved: 5, pending: 0, failed: 0, review: 0, online: true }).kind).toBe("done");
    expect(uploadStatusView({ saved: 0, pending: 0, failed: 0, review: 0, online: true }).kind).toBe("none");
  });
  it("separates photos waiting to retry from photos held for the office", () => {
    expect(uploadStatusView({ saved: 0, pending: 0, failed: 4, review: 0, online: true }).kind).toBe("retry");
    expect(uploadStatusView({ saved: 0, pending: 0, failed: 4, review: 4, online: true }).kind).toBe("review");
  });
});

describe("admin photo upload monitor", () => {
  const row = (o: Partial<SyncRow>): SyncRow => ({ job_id: "j1", employee_id: "ashley", device_id: "d1", pending_ids: [], failed_ids: [], review_ids: [], observed_at: "2026-12-15T22:57:00Z", pending_bytes: null, retry_attempts: 0, last_success_at: null, last_attempt_at: null, last_error: null, compression_enabled: null, compression_reason: null, ...o });
  const jobs = { j1: { label: "Beach Bum", scheduled_start: "2026-12-08T18:00:00Z", status: "completed" }, j2: { label: "Fern", scheduled_start: "2026-12-15T18:00:00Z", status: "completed" } };
  it("lists only cleaners with outstanding photos and totals them per cleaner", () => {
    const out = summarizePhotoMonitor([
      row({ pending_ids: ["a", "b", "c"], failed_ids: ["d"], pending_bytes: 12_000_000, retry_attempts: 4, last_error: "weak_connection", compression_enabled: false, compression_reason: "memory_crash" }),
      row({ job_id: "j2", pending_ids: ["e"], observed_at: "2026-12-15T23:10:00Z", pending_bytes: 3_000_000 }),
      row({ employee_id: "zoe", job_id: "j2" }), // everything uploaded: resolved, so not shown
    ], jobs, { ashley: "Ashley Slesk", zoe: "Zoe" });
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ name: "Ashley Slesk", appointments: 2, pending: 4, failed: 1, oldest_date: "2026-12-08T18:00:00Z", last_report: "2026-12-15T23:10:00Z", bytes: 15_000_000, retry_attempts: 4, last_error: "weak_connection", compression: "off" });
    expect(out[0]?.jobs.map((j) => j.label)).toEqual(["Beach Bum", "Fern"]);
  });
  it("counts a photo once when two reports mention it, and says unknown when a phone never reported shrinking or size", () => {
    const out = summarizePhotoMonitor([row({ pending_ids: ["a", "b"] }), row({ device_id: "d2", pending_ids: ["b"], failed_ids: ["a"] })], jobs, {});
    expect(out[0]).toMatchObject({ pending: 1, failed: 1, bytes: null, compression: "unknown" });
  });
  it("uses plain words for problems", () => {
    expect(describePhotoError("weak_connection")).toMatch(/Weak connection/);
    expect(describePhotoError("E_UNKNOWN")).toBeNull();
    expect(photoAttentionText("stalled_backlog", "Ashley Slesk", 258).body).toContain("Ashley Slesk: 258 photos");
  });
  it("progress is only when the outstanding count goes down", () => {
    const prev = { outstanding: 30, progress_at: "2026-12-15T22:00:00Z", observed_at: "2026-12-15T22:05:00Z" };
    expect(photoProgressAt(prev, 30, "NOW")).toBe("2026-12-15T22:00:00Z");
    expect(photoProgressAt(prev, 35, "NOW")).toBe("2026-12-15T22:00:00Z");
    expect(photoProgressAt(prev, 29, "NOW")).toBe("NOW");
    expect(photoProgressAt(null, 30, "NOW")).toBe("NOW");
  });
});
