import { describe, expect, it } from "vitest";
import { scheduleChangeRecipients, scheduleChangeText, changeLineLabel, scheduleChangeNote, type PublishedJob } from "@/lib/schedule-change";

// Leslie, Dec 28 2026: every time a schedule change is published, send an email and a text
// that states SCHEDULE CHANGE.
const tz = "America/Los_Angeles";
const job = (over: Partial<PublishedJob> = {}): PublishedJob => ({
  id: "j1", status: "scheduled", scheduled_start: "2026-12-29T20:30:00Z", scheduled_end: "2026-12-29T22:30:00Z", place: "Fern",
  cleaners: [{ employee_id: "nelia", scheduled_start: null, scheduled_end: null }, { employee_id: "nataliia", scheduled_start: null, scheduled_end: null }],
  ...over,
});
const team = ["nelia", "nataliia", "dalton", "owner"];

describe("SCHEDULE CHANGE email and text on publish", () => {
  it("messages the cleaners on the published cleanings", () => {
    const r = scheduleChangeRecipients({ notify: "impacted", jobs: [job()], activeTeamIds: team, actorId: "owner" });
    expect(r.map((x) => x.employeeId).sort()).toEqual(["nataliia", "nelia"]);
  });
  it("messages the whole active team when Everyone is chosen, except the person publishing", () => {
    const r = scheduleChangeRecipients({ notify: "everyone", jobs: [job()], activeTeamIds: team, actorId: "owner" });
    expect(r.map((x) => x.employeeId).sort()).toEqual(["dalton", "nataliia", "nelia"]);
  });
  it("messages nobody when No one is chosen", () => {
    expect(scheduleChangeRecipients({ notify: "none", jobs: [job()], activeTeamIds: team, actorId: "owner" })).toEqual([]);
  });
  it("never messages archived staff or about canceled cleanings", () => {
    expect(scheduleChangeRecipients({ notify: "impacted", jobs: [job()], activeTeamIds: ["nelia"], actorId: null }).map((x) => x.employeeId)).toEqual(["nelia"]);
    expect(scheduleChangeRecipients({ notify: "everyone", jobs: [job({ status: "canceled" })], activeTeamIds: team, actorId: null })).toEqual([]);
  });
  it("sends one message per person even with several cleanings", () => {
    const r = scheduleChangeRecipients({ notify: "impacted", jobs: [job(), job({ id: "j2", scheduled_start: "2027-01-02T21:30:00Z", scheduled_end: "2027-01-02T23:30:00Z" })], activeTeamIds: team, actorId: null });
    expect(r).toHaveLength(2);
    expect(r[0]?.lines).toHaveLength(2);
  });
  it("the text states SCHEDULE CHANGE and the day in Pacific time", () => {
    const text = scheduleChangeText({ lines: [{ startISO: "2026-12-29T20:30:00Z", endISO: "2026-12-29T22:30:00Z", place: "Fern" }], tz });
    expect(text).toBe("SCHEDULE CHANGE — Wash Rinse Repeat Cleaning: your schedule was updated (Tue, Dec 29). Please check your schedule in the app: https://wrrcs.com/calendar");
  });
  it("Ukrainian speakers still see SCHEDULE CHANGE first", () => {
    expect(scheduleChangeText({ lines: [], tz, language: "uk" }).startsWith("SCHEDULE CHANGE / ЗМІНА ГРАФІКА")).toBe(true);
  });
  it("email lines show Pacific time and the place", () => {
    expect(changeLineLabel({ startISO: "2026-12-29T20:30:00Z", endISO: "2026-12-29T22:30:00Z", place: "Fern" }, tz)).toBe("Tue, Dec 29 · 12:30 PM – 2:30 PM · Fern");
  });
  it("tells the owner who was and was not reached", () => {
    expect(scheduleChangeNote({ texted: ["Nelia"], emailed: ["Nelia"], missed: [{ name: "Dalton", reason: "no phone number" }] }))
      .toBe("Texted Nelia; emailed Nelia; not reached: Dalton (no phone number).");
    expect(scheduleChangeNote({ texted: [], emailed: [], missed: [] })).toBeNull();
  });
});
