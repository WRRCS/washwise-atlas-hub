import { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { recordSentChecklistTick } from "../../src/lib/checklist-cache";
import { addTick, applyPending, flushChecklistOutbox, readTicks, type PendingTick } from "../../src/lib/checklist-outbox";

const store = new Map<string, string>();
const windowMock = {
  localStorage: {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value); },
    removeItem: (key: string) => { store.delete(key); },
  },
  dispatchEvent: () => true,
};

const tick: PendingTick = { item_id: "a", job_id: "job", completed: true, at: "2026-12-30T12:00:00Z" };

describe("checklist outbox display during saving", () => {
  beforeEach(() => {
    store.clear();
    windowMock.dispatchEvent = () => true;
    vi.stubGlobal("window", windowMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("never shows an accepted tick as unchecked when the waiting overlay is removed", async () => {
    const qc = new QueryClient();
    qc.setQueryData(["job", "job"], { sop: [{ id: "a", completed: false, label: "Dust" }] });
    qc.setQueryData(["my-checklist-items", "job"], [{ id: "a", completed: false }]);
    const visible: boolean[] = [];
    windowMock.dispatchEvent = () => {
      const job = qc.getQueryData<{ sop: { id: string; completed: boolean }[] }>(["job", "job"]);
      visible.push(applyPending(job?.sop ?? [], readTicks("user"))[0]?.completed ?? false);
      return true;
    };

    addTick("user", tick);
    const result = await flushChecklistOutbox("user", async () => ({ ok: true }), (sent) => recordSentChecklistTick(qc, sent));

    expect(result).toEqual({ sent: 1, refused: [], waiting: 0 });
    expect(visible).toEqual([true, true]);
    expect(qc.getQueryData<{ sop: { completed: boolean }[] }>(["job", "job"])?.sop[0]?.completed).toBe(true);
    expect(qc.getQueryData<{ completed: boolean }[]>(["my-checklist-items", "job"])?.[0]?.completed).toBe(true);
    expect(readTicks("user")).toEqual([]);
  });

  it("does not mark a refused tick as saved", async () => {
    const qc = new QueryClient();
    qc.setQueryData(["job", "job"], { sop: [{ id: "a", completed: false }] });
    addTick("user", tick);
    const onSent = vi.fn();

    const result = await flushChecklistOutbox("user", async () => {
      throw new Error("This checklist is saved as a record and can no longer be changed.");
    }, onSent);

    expect(result.sent).toBe(0);
    expect(result.refused).toHaveLength(1);
    expect(onSent).not.toHaveBeenCalled();
    expect(qc.getQueryData<{ sop: { completed: boolean }[] }>(["job", "job"])?.sop[0]?.completed).toBe(false);
    expect(readTicks("user")).toEqual([]);
  });
});
