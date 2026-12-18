import { describe, expect, it } from "vitest";
import { buildPayrollWeek, ceilHundredths, clockText, hundredthsText, microsOf, payrollEntry, payrollWeekTotals, HOUR_US, type WeekDay } from "@/lib/payroll-week";

const S = 1_000_000; // one second in microseconds
const hms = (h: number, m: number, s: number) => (h * 3600 + m * 60 + s) * S;
const NOW = Date.parse("2026-12-21T20:00:00Z");

const day = (date: string, extra: Partial<WeekDay>): WeekDay => ({
  from: `${date}T08:00:00.000Z`, to: new Date(Date.parse(`${date}T08:00:00.000Z`) + 86400000).toISOString(), rows: [], adjustedEntries: [], rawEntries: [], clockRecords: [], ...extra,
});
const row = (key: string, job: string, client: string, sched: [string, string], arrived: string | null, left: string | null, emp = "alina") => ({
  key, employee_id: emp, employee_name: emp === "alina" ? "Alina Horiunenko" : emp, job_id: job, client, property: null,
  scheduled_start: sched[0], scheduled_end: sched[1], arrived_at: arrived, left_at: left, attendance_status: null,
});
const seg = (category: string, job: string | null, start: string, end: string, emp = "alina") => ({ employee_id: emp, employee_name: emp === "alina" ? "Alina Horiunenko" : emp, job_id: job, category, started_at: start, ended_at: end, description: "Recorded" });

describe("QuickBooks payroll hours", () => {
  it("always rounds up to the next hundredth of an hour", () => {
    expect(ceilHundredths(hms(2, 19, 24))).toBe(233); // 2.3233 hours
    expect(ceilHundredths(hms(13, 5, 51))).toBe(1310);
    expect(ceilHundredths(36 * S + 1)).toBe(2); // one microsecond over a hundredth still rounds up
  });

  it("leaves a total that is already an exact hundredth unchanged", () => {
    expect(ceilHundredths(hms(5, 0, 0))).toBe(500);
    expect(ceilHundredths(hms(2, 19, 48))).toBe(233); // exactly 2.33 hours
    expect(payrollEntry(hms(5, 0, 0), 2300).adjustmentUs).toBe(0);
  });

  it("makes the hours entered times the rate equal the expected gross", () => {
    const alina = payrollEntry(hms(13, 5, 51), 2500);
    expect(hundredthsText(alina.totalHundredths)).toBe("13.10");
    expect(alina.expectedCents).toBe(32750); // 13.10 × $25.00
    expect(alina.exactCents).toBe(32744);
    expect(alina.differenceCents).toBe(6);
    const nataliia = payrollEntry(hms(2, 19, 24), 2300);
    expect(hundredthsText(nataliia.totalHundredths)).toBe("2.33");
    expect(nataliia.expectedCents).toBe(5359); // 2.33 × $23.00
    expect(nataliia.adjustmentUs).toBe(24 * S);
  });

  it("never pays less than the exact time earned", () => {
    for (const us of [1, 35 * S, hms(0, 49, 31), hms(6, 40, 46), hms(41, 0, 1)]) {
      const e = payrollEntry(us, 2500);
      expect(e.totalHundredths * 36 * S).toBeGreaterThanOrEqual(us);
      expect(e.expectedCents!).toBeGreaterThanOrEqual(e.exactCents!);
    }
  });

  it("decides overtime on the unrounded time, then rounds each category once", () => {
    const under = payrollEntry(hms(39, 59, 50), 2000);
    expect([under.regularHundredths, under.overtimeHundredths]).toEqual([4000, 0]); // rounds up to 40.00 but earns no overtime
    const over = payrollEntry(hms(40, 0, 10), 2000);
    expect([over.regularHundredths, over.overtimeHundredths]).toEqual([4000, 1]);
    expect(over.expectedCents).toBe(80000 + 30); // 0.01 hr at 1.5 × $20
  });

  it("shows no wages without an hourly rate", () => {
    const e = payrollEntry(hms(3, 0, 0), null);
    expect([e.totalHundredths, e.expectedCents, e.exactCents, e.differenceCents]).toEqual([300, null, null, null]);
  });

  it("keeps the fraction of a second the clock saved", () => {
    expect(microsOf("2026-12-17T20:34:56.91845+00:00") - microsOf("2026-12-17T20:34:56+00:00")).toBe(918450);
    expect(microsOf("2026-12-17T20:34:56.918Z")).toBe(Date.parse("2026-12-17T20:34:56.918Z") * 1000);
  });
});

describe("weekly payroll by employee", () => {
  it("rounds once on the weekly total, not on each cleaning or day", () => {
    const days = ["2026-12-14", "2026-12-15", "2026-12-16"].map((d, i) => day(d, {
      rows: [row(`v${i}`, `j${i}`, `C${i}`, [`${d}T18:00:00Z`, `${d}T19:00:00Z`], `${d}T18:00:00Z`, `${d}T19:00:10Z`)],
      adjustedEntries: [seg("work", `j${i}`, `${d}T18:00:00Z`, `${d}T19:00:10Z`)],
    }));
    const [e] = buildPayrollWeek(days, { alina: 2500 }, NOW);
    expect(e?.entry.exactUs).toBe(hms(3, 0, 30));
    expect(e?.entry.totalHundredths).toBe(301); // rounding each day up would give 3.03
    expect(e?.entry.expectedCents).toBe(7525);
  });

  it("gives back-to-back cleanings their own time and lists paid drive separately", () => {
    // Alina, Dec 14: one clock-in 10:00:00–4:05:20 PM Pacific, three arrive/leave records.
    const mon = day("2026-12-14", {
      rows: [
        row("v1", "lummi", "Audrey Fine", ["2026-12-14T18:00:00Z", "2026-12-14T19:30:00Z"], "2026-12-14T18:00:00Z", "2026-12-14T19:38:39Z"),
        row("v2", "village1", "Village on the Green", ["2026-12-14T20:00:00Z", "2026-12-15T00:00:00Z"], "2026-12-14T19:57:43Z", "2026-12-14T20:57:18Z"),
        row("v3", "village2", "Village on the Green", ["2026-12-14T20:00:00Z", "2026-12-15T00:00:00Z"], "2026-12-14T20:57:18Z", "2026-12-15T00:05:20Z"),
      ],
      adjustedEntries: [
        seg("work", "lummi", "2026-12-14T18:00:00Z", "2026-12-14T19:38:39Z"),
        seg("drive", "village1", "2026-12-14T19:38:39Z", "2026-12-14T19:57:43Z"),
        seg("work", "village1", "2026-12-14T19:57:43Z", "2026-12-15T00:05:20Z"), // the two visits touch, so the source reports one stretch
      ],
    });
    const [e] = buildPayrollWeek([mon], { alina: 2500 }, NOW);
    expect(e?.lines.map((l) => [l.kind, clockText(l.paidUs)])).toEqual([
      ["cleaning", "1:38:39"], ["drive", "0:19:04"], ["cleaning", "0:59:35"], ["cleaning", "3:08:02"],
    ]);
    expect(clockText(e!.driveUs)).toBe("0:19:04");
    expect(e!.cleaningUs + e!.driveUs + e!.otherUs).toBe(e!.entry.exactUs);
    expect(e!.lines.reduce((s, l) => s + l.paidUs, 0)).toBe(e!.entry.exactUs); // every moment counted once
    expect(clockText(e!.entry.exactUs)).toBe("6:05:20");
    expect(e!.timeCards).toBe(3);
  });

  it("keeps scheduled hours apart from paid hours", () => {
    const mon = day("2026-12-14", {
      rows: [
        row("v1", "j1", "ANGELA", ["2026-12-14T18:00:00Z", "2026-12-14T21:00:00Z"], "2026-12-14T18:00:00Z", "2026-12-14T20:00:00Z"),
        row("j2|alina", "j2", "JAN", ["2026-12-14T22:00:00Z", "2026-12-14T23:30:00Z"], null, null),
      ],
      adjustedEntries: [seg("work", "j1", "2026-12-14T18:00:00Z", "2026-12-14T20:00:00Z")],
    });
    const [e] = buildPayrollWeek([mon], { alina: 2500 }, NOW);
    expect(e?.scheduledMin).toBe(270);
    expect(e?.entry.totalHundredths).toBe(200);
    expect(e?.lines.map((l) => [l.client, l.scheduledMin, l.paidUs / HOUR_US])).toEqual([["ANGELA", 180, 2], ["JAN", 90, 0]]);
    expect(e?.flags.map((f) => f.text)).toContain("No arrival recorded at JAN");
  });

  it("does not deduct a lunch that was not recorded, and flags the long day for review", () => {
    const mon = day("2026-12-14", {
      rows: [row("v1", "j1", "ANGELA", ["2026-12-14T16:00:00Z", "2026-12-14T22:00:00Z"], "2026-12-14T16:00:00Z", "2026-12-14T22:00:00Z")],
      adjustedEntries: [seg("work", "j1", "2026-12-14T16:00:00Z", "2026-12-14T22:00:00Z")],
    });
    const [e] = buildPayrollWeek([mon], { alina: 2500 }, NOW);
    expect(e?.entry.totalHundredths).toBe(600);
    expect(e?.lunchUs).toBe(0);
    expect(e?.flags.some((f) => f.kind === "no_lunch")).toBe(true);
  });

  it("shows recorded unpaid lunch without subtracting it a second time", () => {
    const mon = day("2026-12-14", {
      rows: [row("v1", "j1", "ANGELA", ["2026-12-14T16:00:00Z", "2026-12-14T22:30:00Z"], "2026-12-14T16:00:00Z", "2026-12-14T22:30:00Z")],
      adjustedEntries: [seg("work", "j1", "2026-12-14T16:00:00Z", "2026-12-14T19:00:00Z"), seg("work", "j1", "2026-12-14T19:30:00Z", "2026-12-14T22:30:00Z")],
      clockRecords: [{ employee_id: "alina", employee_name: "Alina Horiunenko", kind: "lunch", started_at: "2026-12-14T19:00:00Z", ended_at: "2026-12-14T19:30:00Z" }],
    });
    const [e] = buildPayrollWeek([mon], { alina: 2500 }, NOW);
    expect(e?.lunchUs).toBe(hms(0, 30, 0));
    expect(e?.entry.totalHundredths).toBe(600);
    expect(e?.flags.some((f) => f.kind === "no_lunch")).toBe(false);
  });

  it("flags long drives, short visits, overlaps and open clocks without changing any time", () => {
    const mon = day("2026-12-14", {
      rows: [
        row("v1", "j1", "Jennica", ["2026-12-14T17:00:00Z", "2026-12-14T19:00:00Z"], "2026-12-14T17:00:00Z", "2026-12-14T17:49:31Z"),
        row("v2", "j2", "Jen", ["2026-12-14T20:00:00Z", "2026-12-14T21:00:00Z"], "2026-12-14T18:22:05Z", "2026-12-14T19:30:00Z"),
        row("v3", "j3", "Diane", ["2026-12-14T19:20:00Z", "2026-12-14T20:20:00Z"], "2026-12-14T19:20:00Z", "2026-12-14T20:20:00Z"),
      ],
      adjustedEntries: [
        seg("work", "j1", "2026-12-14T17:00:00Z", "2026-12-14T17:49:31Z"),
        seg("drive", "j2", "2026-12-14T17:49:31Z", "2026-12-14T18:22:05Z"),
        seg("work", "j2", "2026-12-14T18:22:05Z", "2026-12-14T20:20:00Z"),
      ],
      rawEntries: [{ employee_id: "alina", started_at: "2026-12-14T17:00:00Z", ended_at: null }],
    });
    const [e] = buildPayrollWeek([mon], { alina: 2500 }, NOW);
    const kinds = e!.flags.map((f) => f.kind);
    expect(e!.flags.map((f) => f.text)).toContain("Paid drive of 33 min to Jen");
    expect(e!.flags.map((f) => f.text)).toContain("50 min on site for a 2 hr 0 min cleaning at Jennica");
    expect(kinds).toContain("overlap");
    expect(kinds).toContain("missing_punch");
    // The overlapping ten minutes are paid once: 17:00 → 20:20 is 3 h 20 m in total.
    expect(clockText(e!.entry.exactUs)).toBe("3:20:00");
    expect(e!.lines.reduce((s, l) => s + l.paidUs, 0)).toBe(e!.entry.exactUs);
  });

  it("lists clocked time with no cleaning as Unscheduled work, and never offers drive as a job to pick", () => {
    const mon = day("2026-12-14", {
      rows: [row("v1", "j1", "ANGELA", ["2026-12-14T18:00:00Z", "2026-12-14T19:00:00Z"], "2026-12-14T18:00:00Z", "2026-12-14T19:00:00Z")],
      adjustedEntries: [seg("work", "j1", "2026-12-14T18:00:00Z", "2026-12-14T19:00:00Z"), seg("drive", null, "2026-12-14T19:00:00Z", "2026-12-14T19:10:00Z"), seg("other", null, "2026-12-14T19:10:00Z", "2026-12-14T19:40:00Z")],
    });
    const [e] = buildPayrollWeek([mon], { alina: 2500 }, NOW);
    expect(e?.lines.map((l) => [l.kind, !!l.unscheduled])).toEqual([["cleaning", false], ["drive", false], ["unscheduled", true]]);
    expect(e?.entry.totalHundredths).toBe(167);
  });

  it("totals all employees as the sum of their own payroll entries", () => {
    const mon = day("2026-12-14", {
      rows: [
        row("v1", "j1", "ANGELA", ["2026-12-14T18:00:00Z", "2026-12-14T19:00:00Z"], "2026-12-14T18:00:00Z", "2026-12-14T19:00:10Z"),
        row("v2", "j1", "ANGELA", ["2026-12-14T18:00:00Z", "2026-12-14T19:00:00Z"], "2026-12-14T18:00:00Z", "2026-12-14T19:00:10Z", "nelia"),
      ],
      adjustedEntries: [seg("work", "j1", "2026-12-14T18:00:00Z", "2026-12-14T19:00:10Z"), seg("work", "j1", "2026-12-14T18:00:00Z", "2026-12-14T19:00:10Z", "nelia")],
    });
    const list = buildPayrollWeek([mon], { alina: 2500, nelia: 2300 }, NOW);
    const t = payrollWeekTotals(list);
    expect(t.totalHundredths).toBe(202);
    expect(t.expectedCents).toBe(2525 + 2323);
  });
});
