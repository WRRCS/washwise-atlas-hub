import { attendanceIssue, type AttendanceStatus } from "@/lib/timesheet-corrections";

/**
 * The one payroll calculation used by Timesheet, Reports, the QuickBooks Payroll Summary and exports.
 * Time is added in whole microseconds straight from the saved clock records; hours are rounded UP to the
 * next hundredth exactly once, on the weekly total for each pay category. Nothing here changes a record.
 */
export const HUNDREDTH_HOUR_US = 36_000_000;
export const HOUR_US = 3_600_000_000;
export const WEEK_REGULAR_US = 40 * HOUR_US;
export const LONG_DRIVE_MIN = 30;
export const LONG_OTHER_MIN = 5;
export const LUNCH_REVIEW_HOURS = 5;

/** Microseconds since 1970 for a saved timestamp, keeping the fraction of a second the database stored. */
export function microsOf(iso: string): number {
  const frac = /\.(\d+)/.exec(iso)?.[1] ?? "";
  const base = Date.parse(frac ? iso.replace(/\.\d+/, "") : iso);
  return base * 1000 + Number(`${frac}000000`.slice(0, 6));
}

/** Hundredths of an hour, always rounded up; an exact hundredth is left unchanged. */
export const ceilHundredths = (us: number) => Math.ceil(Math.max(0, us) / HUNDREDTH_HOUR_US);

export type PayrollEntry = {
  exactUs: number; regularUs: number; overtimeUs: number;
  /** Hours to type into QuickBooks, in hundredths of an hour. */
  regularHundredths: number; overtimeHundredths: number; totalHundredths: number;
  /** Time added by rounding up. */
  adjustmentUs: number;
  /** QuickBooks hours × rate (overtime at 1.5×), in cents; null without a rate. */
  expectedCents: number | null;
  /** Wage on the exact unrounded time, to the nearest cent. */
  exactCents: number | null;
  differenceCents: number | null;
};

/** One employee's week: overtime is decided on the unrounded total, then each category is rounded up once. */
export function payrollEntry(exactUs: number, rateCents: number | null | undefined): PayrollEntry {
  const total = Math.max(0, Math.round(exactUs));
  const regularUs = Math.min(total, WEEK_REGULAR_US);
  const overtimeUs = total - regularUs;
  const regularHundredths = ceilHundredths(regularUs);
  const overtimeHundredths = ceilHundredths(overtimeUs);
  const totalHundredths = regularHundredths + overtimeHundredths;
  const rate = rateCents && rateCents > 0 ? rateCents : null;
  const expectedCents = rate == null ? null
    : Math.floor((regularHundredths * rate + 50) / 100) + Math.floor((overtimeHundredths * rate * 3 + 100) / 200);
  const exactCents = rate == null ? null : Math.round((regularUs / HOUR_US) * rate + (overtimeUs / HOUR_US) * rate * 1.5);
  return {
    exactUs: total, regularUs, overtimeUs, regularHundredths, overtimeHundredths, totalHundredths,
    adjustmentUs: totalHundredths * HUNDREDTH_HOUR_US - total,
    expectedCents, exactCents,
    differenceCents: expectedCents == null || exactCents == null ? null : expectedCents - exactCents,
  };
}

/** "13.10" from hundredths of an hour. */
export const hundredthsText = (h: number) => (h / 100).toFixed(2);
/** Exact time as h:mm:ss (whole seconds shown; the fraction is kept in the totals). */
export function clockText(us: number) {
  const s = Math.round(Math.max(0, us) / 1_000_000);
  return `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}
/** Exact decimal hours for review, four places. */
export const exactHoursText = (us: number) => (us / HOUR_US).toFixed(4);
/** Monday (yyyy-MM-dd) of the Mon–Sun week containing a calendar date. */
export function mondayOf(day: string) {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}
export function addDaysKey(day: string, n: number) {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

type Row = {
  key: string; employee_id: string; employee_name: string; job_id: string | null; client: string; property: string | null;
  scheduled_start: string | null; scheduled_end: string | null; arrived_at: string | null; left_at: string | null;
  attendance_status?: AttendanceStatus | null;
};
type Segment = { employee_id: string; employee_name: string; started_at: string; ended_at: string | null; job_id?: string | null; category?: string; description?: string | null };
type Raw = { employee_id: string; started_at: string; ended_at: string | null };
type Clock = { employee_id: string; employee_name: string; kind: string; started_at: string; ended_at: string | null };
export type WeekDay = { from: string; to: string; rows: Row[]; adjustedEntries?: Segment[]; rawEntries?: Raw[]; clockRecords?: Clock[] };

export type WeekLine = {
  key: string; dayIndex: number; kind: "cleaning" | "drive" | "other" | "unscheduled";
  client: string; property: string | null; scheduled_start: string | null;
  arrived_at: string | null; left_at: string | null; scheduledMin: number; paidUs: number;
  /** Clocked time not tied to any cleaning that day; an owner can tap it to pick the job. */
  unscheduled?: { started_at: string; ended_at: string | null; description: string | null };
};
export type FlagKind = "missing_punch" | "long_drive" | "overlap" | "short_visit" | "other_time" | "no_lunch" | "edited" | "no_rate";
export type WeekFlag = { kind: FlagKind; dayIndex: number | null; text: string };
export type WeekEmployee = {
  id: string; name: string; rateCents: number | null; lines: WeekLine[]; timeCards: number; scheduledMin: number;
  cleaningUs: number; driveUs: number; otherUs: number; lunchUs: number; entry: PayrollEntry; flags: WeekFlag[];
};

const minText = (us: number) => {
  const m = Math.round(us / 60_000_000);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} hr ${m % 60} min`;
};
const span = (a: string | null, b: string | null) => (a && b ? Math.max(0, (Date.parse(b) - Date.parse(a)) / 60000) : 0);

/**
 * Builds a Mon–Sun week by employee from the adjusted paid segments (the same source the day view uses).
 * Each instant is counted once: a work segment is cut at every arrive/leave so back-to-back cleanings each
 * keep their own time, and drive and other paid time are listed on their own lines. Totals come from the
 * segments at full precision, never from rounded lines.
 */
export function buildPayrollWeek(days: (WeekDay | undefined)[], rates: Record<string, number> | null, now = Date.now()): WeekEmployee[] {
  const nowUs = now * 1000;
  const people = new Map<string, WeekEmployee & { exactUs: number }>();
  const person = (id: string, name: string) => {
    let p = people.get(id);
    if (!p) { p = { id, name, rateCents: rates?.[id] ?? null, lines: [], timeCards: 0, scheduledMin: 0, cleaningUs: 0, driveUs: 0, otherUs: 0, lunchUs: 0, entry: payrollEntry(0, null), flags: [], exactUs: 0 }; people.set(id, p); }
    return p;
  };
  days.forEach((data, dayIndex) => {
    if (!data) return;
    const fromUs = microsOf(data.from), toUs = microsOf(data.to);
    const clip = (x: { started_at: string; ended_at: string | null }) => {
      const lo = Math.max(microsOf(x.started_at), fromUs), hi = Math.min(x.ended_at ? microsOf(x.ended_at) : nowUs, toUs);
      return { lo, hi: Math.max(lo, hi) };
    };
    const ids = new Map<string, string>();
    for (const r of data.rows) ids.set(r.employee_id, r.employee_name);
    for (const e of data.adjustedEntries ?? []) if (!ids.has(e.employee_id)) ids.set(e.employee_id, e.employee_name);
    for (const e of data.clockRecords ?? []) if (e.kind === "lunch" && !ids.has(e.employee_id)) ids.set(e.employee_id, e.employee_name);
    for (const [emp, name] of ids) {
      const p = person(emp, name);
      const rows = data.rows.filter((r) => r.employee_id === emp);
      const visits = rows.filter((r) => r.arrived_at).map((r) => ({ r, ...clip({ started_at: r.arrived_at!, ended_at: r.left_at }) })).sort((a, b) => a.lo - b.lo);
      const segs = (data.adjustedEntries ?? []).filter((e) => e.employee_id === emp).map((e) => ({ e, ...clip(e) })).filter((s) => s.hi > s.lo).sort((a, b) => a.lo - b.lo);
      const paidByRow = new Map<string, number>();
      const add = (key: string, us: number) => paidByRow.set(key, (paidByRow.get(key) ?? 0) + us);
      const extra: WeekLine[] = [];
      const edited = new Set<string>();
      let dayUs = 0;
      type Piece = { lo: number; hi: number; e: Segment; category: "drive" | "other" };
      const pieces: Piece[] = [];
      for (const s of segs) {
        dayUs += s.hi - s.lo;
        if (s.e.description === "Admin corrected" || s.e.description === "Manually entered") edited.add("Time on this day was entered or corrected by an administrator");
        if (s.e.description?.startsWith("Recorded visit")) edited.add("Paid from arrive and leave times — no clock-in record for this day");
        const category = s.e.category === "drive" ? "drive" : s.e.category === "other" ? "other" : "work";
        if (category !== "work") {
          if (category === "drive") p.driveUs += s.hi - s.lo; else p.otherUs += s.hi - s.lo;
          const last = pieces.at(-1);
          if (last && last.category === category && last.hi === s.lo && (last.e.job_id ?? null) === (s.e.job_id ?? null)) last.hi = s.hi;
          else pieces.push({ lo: s.lo, hi: s.hi, e: s.e, category });
          continue;
        }
        p.cleaningUs += s.hi - s.lo;
        // Cut the paid stretch at each arrive/leave; the cursor only moves forward, so no instant is counted twice.
        let cursor = s.lo, left = s.hi - s.lo;
        for (const v of visits) {
          const lo = Math.max(cursor, v.lo), hi = Math.min(s.hi, v.hi);
          if (hi > lo) { add(v.r.key, hi - lo); left -= hi - lo; cursor = hi; }
        }
        if (left > 0) {
          const home = rows.find((r) => r.job_id && r.job_id === s.e.job_id) ?? visits[0]?.r;
          if (home) add(home.key, left);
          else extra.push({ key: `${dayIndex}|${emp}|u|${s.e.started_at}`, dayIndex, kind: "unscheduled", client: "Unscheduled work", property: s.e.description?.trim() || null, scheduled_start: null, arrived_at: s.e.started_at, left_at: s.e.ended_at, scheduledMin: 0, paidUs: left, unscheduled: { started_at: s.e.started_at, ended_at: s.e.ended_at, description: s.e.description?.trim() || null } });
        }
      }
      for (const piece of pieces) {
        const us = piece.hi - piece.lo;
        const start = new Date(piece.lo / 1000).toISOString(), end = new Date(piece.hi / 1000).toISOString();
        const to = rows.find((r) => r.job_id && r.job_id === piece.e.job_id);
        if (piece.category === "drive") {
          extra.push({ key: `${dayIndex}|${emp}|d|${piece.lo}`, dayIndex, kind: "drive", client: "Paid drive time", property: to ? `to ${to.client}` : null, scheduled_start: null, arrived_at: start, left_at: end, scheduledMin: 0, paidUs: us });
          if (us > LONG_DRIVE_MIN * 60_000_000) p.flags.push({ kind: "long_drive", dayIndex, text: `Paid drive of ${minText(us)}${to ? ` to ${to.client}` : ""}` });
        } else if (!to && us >= 30_000_000) {
          extra.push({ key: `${dayIndex}|${emp}|u|${piece.e.started_at}`, dayIndex, kind: "unscheduled", client: "Unscheduled work", property: piece.e.description?.trim() || null, scheduled_start: null, arrived_at: start, left_at: end, scheduledMin: 0, paidUs: us, unscheduled: { started_at: start, ended_at: piece.e.ended_at ? end : null, description: piece.e.description?.trim() || null } });
          p.flags.push({ kind: "other_time", dayIndex, text: `${minText(us)} of paid time not tied to any cleaning` });
        } else {
          extra.push({ key: `${dayIndex}|${emp}|o|${piece.lo}`, dayIndex, kind: "other", client: "Other paid time", property: null, scheduled_start: null, arrived_at: start, left_at: end, scheduledMin: 0, paidUs: us });
          if (us >= LONG_OTHER_MIN * 60_000_000) p.flags.push({ kind: "other_time", dayIndex, text: `${minText(us)} paid while clocked in outside any cleaning or drive` });
        }
      }
      const scheduledSeen = new Set<string>();
      const dayLines: WeekLine[] = rows.map((r) => {
        const jobKey = r.job_id ?? r.key;
        const first = !scheduledSeen.has(jobKey);
        scheduledSeen.add(jobKey);
        return { key: `${dayIndex}|${emp}|${r.key}`, dayIndex, kind: "cleaning" as const, client: r.client, property: r.property, scheduled_start: r.scheduled_start, arrived_at: r.arrived_at, left_at: r.left_at, scheduledMin: first ? span(r.scheduled_start, r.scheduled_end) : 0, paidUs: paidByRow.get(r.key) ?? 0 };
      });
      dayLines.push(...extra);
      dayLines.sort((a, b) => (a.arrived_at ?? a.scheduled_start ?? "").localeCompare(b.arrived_at ?? b.scheduled_start ?? ""));
      p.lines.push(...dayLines);
      p.exactUs += dayUs;

      let lunchUs = 0;
      for (const c of data.clockRecords ?? []) if (c.kind === "lunch" && c.employee_id === emp) { const x = clip(c); lunchUs += x.hi - x.lo; }
      p.lunchUs += lunchUs;

      // Review flags: information for an administrator; nothing is corrected automatically.
      const past = Date.parse(data.to) <= now;
      const seenJobs = new Set<string>();
      for (const r of rows) {
        const where = `${r.client}${r.property ? ` · ${r.property}` : ""}`;
        const issue = attendanceIssue(r, now);
        if (issue === "No-Show") p.flags.push({ kind: "missing_punch", dayIndex, text: `Marked no-show at ${where}` });
        else if (issue === "Missing punch") p.flags.push({ kind: "missing_punch", dayIndex, text: `No arrival recorded at ${where}` });
        else if (issue === "Clocked in" && past) p.flags.push({ kind: "missing_punch", dayIndex, text: `No Leaving time recorded at ${where}` });
        if (r.arrived_at && r.left_at && Date.parse(r.left_at) - Date.parse(r.arrived_at) < 120_000) p.flags.push({ kind: "short_visit", dayIndex, text: `Visit of under 2 minutes at ${where} — possible repeated tap` });
        const jobKey = r.job_id ?? r.key;
        if (seenJobs.has(jobKey)) continue;
        seenJobs.add(jobKey);
        const mine = rows.filter((x) => (x.job_id ?? x.key) === jobKey);
        const sched = span(r.scheduled_start, r.scheduled_end);
        const onSite = mine.reduce((s, x) => s + span(x.arrived_at, x.left_at), 0);
        if (sched >= 30 && mine.some((x) => x.arrived_at) && mine.every((x) => !x.arrived_at || x.left_at) && onSite < sched / 2)
          p.flags.push({ kind: "short_visit", dayIndex, text: `${minText(onSite * 60_000_000)} on site for a ${minText(sched * 60_000_000)} cleaning at ${where}` });
      }
      for (let i = 1; i < visits.length; i++) {
        const a = visits[i - 1], b = visits[i];
        if (a && b && a.hi - b.lo > 1_000_000) p.flags.push({ kind: "overlap", dayIndex, text: `Arrive/leave times overlap at ${a.r.client} and ${b.r.client} — the shared time is paid once` });
      }
      const raw = (data.rawEntries ?? []).filter((e) => e.employee_id === emp).sort((a, b) => a.started_at.localeCompare(b.started_at));
      for (let i = 0; i < raw.length; i++) {
        const e = raw[i];
        if (!e || Date.parse(e.started_at) < Date.parse(data.from)) continue; // flag a record once, on the day it starts
        if (!e.ended_at && past) p.flags.push({ kind: "missing_punch", dayIndex, text: "Clock-in with no clock-out" });
        if (e.ended_at && Date.parse(e.ended_at) - Date.parse(e.started_at) > 16 * 3_600_000) p.flags.push({ kind: "missing_punch", dayIndex, text: "Clock record longer than 16 hours" });
        const next = raw[i + 1];
        if (next && e.ended_at && Date.parse(e.ended_at) - Date.parse(next.started_at) > 1000) p.flags.push({ kind: "overlap", dayIndex, text: "Two clock records overlap — the shared time is paid once" });
      }
      if (dayUs > LUNCH_REVIEW_HOURS * HOUR_US && lunchUs === 0) p.flags.push({ kind: "no_lunch", dayIndex, text: `No lunch recorded on a ${(dayUs / HOUR_US).toFixed(1)} hour day — nothing was deducted` });
      for (const text of edited) p.flags.push({ kind: "edited", dayIndex, text });
    }
  });
  const out: WeekEmployee[] = [];
  for (const { exactUs, ...p } of people.values()) {
    if (!p.lines.length && !p.lunchUs) continue;
    p.timeCards = p.lines.filter((l) => (l.kind === "cleaning" || l.kind === "unscheduled") && l.paidUs > 0).length;
    p.scheduledMin = p.lines.reduce((s, l) => s + l.scheduledMin, 0);
    p.entry = payrollEntry(exactUs, p.rateCents);
    if (exactUs > 0 && !p.rateCents) p.flags.push({ kind: "no_rate", dayIndex: null, text: "No hourly rate set — wages cannot be calculated" });
    out.push(p);
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** Whole-team totals: each figure is the sum of the employees' own payroll entries. */
export function payrollWeekTotals(list: WeekEmployee[]) {
  const sum = (f: (e: WeekEmployee) => number) => list.reduce((s, e) => s + f(e), 0);
  return {
    scheduledMin: sum((e) => e.scheduledMin), timeCards: sum((e) => e.timeCards),
    cleaningUs: sum((e) => e.cleaningUs), driveUs: sum((e) => e.driveUs), otherUs: sum((e) => e.otherUs), lunchUs: sum((e) => e.lunchUs),
    exactUs: sum((e) => e.entry.exactUs), adjustmentUs: sum((e) => e.entry.adjustmentUs),
    regularHundredths: sum((e) => e.entry.regularHundredths), overtimeHundredths: sum((e) => e.entry.overtimeHundredths), totalHundredths: sum((e) => e.entry.totalHundredths),
    expectedCents: sum((e) => e.entry.expectedCents ?? 0), exactCents: sum((e) => e.entry.exactCents ?? 0), differenceCents: sum((e) => e.entry.differenceCents ?? 0),
    flags: sum((e) => e.flags.length), priced: list.some((e) => e.entry.expectedCents != null),
  };
}
