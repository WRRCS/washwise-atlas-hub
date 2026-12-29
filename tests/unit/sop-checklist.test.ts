import { describe, expect, it } from "vitest";
import { checklistProgress, checklistsByCleaner, cleanerChecklistState, itemHistory } from "../../src/lib/sop-checklist";

const line = (employee_id: string | null, position: number, completed = false) => ({ employee_id, position, completed });

describe("individual cleaner checklists", () => {
  it("keeps Dalton at 12/12 and Barbra at 7/12 on the same cleaning", () => {
    const rows = [
      ...Array.from({ length: 12 }, (_, i) => line(null, i)),
      ...Array.from({ length: 12 }, (_, i) => line("dalton", i, true)),
      ...Array.from({ length: 12 }, (_, i) => line("barbra", i, i < 7)),
    ];
    const lists = checklistsByCleaner(rows, ["dalton", "barbra"]);
    const dalton = checklistProgress(lists.find((l) => l.employee_id === "dalton")!.items);
    const barbra = checklistProgress(lists.find((l) => l.employee_id === "barbra")!.items);
    expect(dalton).toEqual({ done: 12, total: 12, percent: 100, incomplete: false });
    expect(barbra).toEqual({ done: 7, total: 12, percent: 58, incomplete: true });
  });

  it("never credits a cleaner with the shared template or a teammate's ticks", () => {
    const lists = checklistsByCleaner([line(null, 0, true), line("dalton", 0, true)], ["dalton", "barbra"]);
    expect(lists.find((l) => l.employee_id === "barbra")!.items).toEqual([]);
    expect(lists).toHaveLength(2);
  });

  it("works for three or more cleaners and keeps a removed cleaner's record", () => {
    const rows = ["a", "b", "c", "gone"].flatMap((e) => [line(e, 1), line(e, 0, e === "a")]);
    const lists = checklistsByCleaner(rows, ["a", "b", "c"]);
    expect(lists.map((l) => l.employee_id)).toEqual(["a", "b", "c", "gone"]);
    expect(lists[0].items.map((i) => i.position)).toEqual([0, 1]);
    expect(lists.map((l) => checklistProgress(l.items).done)).toEqual([1, 0, 0, 0]);
  });

  it("flags unfinished and empty checklists as incomplete", () => {
    expect(checklistProgress([]).incomplete).toBe(true);
    expect(checklistProgress([{ completed: true }, { completed: false }])).toEqual({ done: 1, total: 2, percent: 50, incomplete: true });
  });

  it("tells a missing checklist apart from one that was never recorded for this cleaner", () => {
    expect(cleanerChecklistState({ ownCount: 12, templateCount: 12 })).toBe("ready");
    expect(cleanerChecklistState({ ownCount: 0, templateCount: 12 })).toBe("not_recorded");
    expect(cleanerChecklistState({ ownCount: 0, templateCount: 0 })).toBe("none");
  });

  it("lists every check and uncheck of a line in time order", () => {
    const ev = (id: string, item_id: string, completed: boolean, created_at: string) =>
      ({ id, item_id, employee_id: "dalton", actor_id: "dalton", completed, is_correction: false, created_at });
    const events = [ev("3", "x", true, "2026-12-28T20:10:00Z"), ev("1", "x", true, "2026-12-28T20:00:00Z"), ev("2", "x", false, "2026-12-28T20:05:00Z"), ev("4", "y", true, "2026-12-28T20:01:00Z")];
    expect(itemHistory(events, "x").map((e) => e.id)).toEqual(["1", "2", "3"]);
  });
});

import { applyPending, isChecklistRefusal, type PendingTick } from "../../src/lib/checklist-outbox";
import { sentLater } from "../../src/lib/sop-checklist";

describe("checklist ticks waiting for signal", () => {
  const tick = (item_id: string, completed: boolean, at: string): PendingTick => ({ item_id, job_id: "job", completed, at });
  it("shows a waiting tick on top of the saved checklist, latest tap winning", () => {
    const saved = [{ id: "a", completed: false }, { id: "b", completed: true }, { id: "c", completed: false }];
    const shown = applyPending(saved, [tick("a", true, "1"), tick("b", false, "2"), tick("b", true, "3")]);
    expect(shown.map((i) => i.completed)).toEqual([true, true, false]);
  });
  it("keeps a tick for another try unless the office clearly refused it", () => {
    expect(isChecklistRefusal(new TypeError("Failed to fetch"))).toBe(false);
    expect(isChecklistRefusal(new Error("Internal Server Error"))).toBe(false);
    expect(isChecklistRefusal(new Error("This checklist is saved as a record and can no longer be changed."))).toBe(true);
    expect(isChecklistRefusal(new Error("That checklist item isn't yours to change"))).toBe(true);
  });
  it("marks a tick that reached the office late", () => {
    expect(sentLater({ created_at: "2026-12-28T20:00:00Z", recorded_at: "2026-12-28T20:30:00Z" })).toBe(true);
    expect(sentLater({ created_at: "2026-12-28T20:00:00Z", recorded_at: "2026-12-28T20:00:05Z" })).toBe(false);
    expect(sentLater({ created_at: "2026-12-28T20:00:00Z", recorded_at: null })).toBe(false);
  });
});
