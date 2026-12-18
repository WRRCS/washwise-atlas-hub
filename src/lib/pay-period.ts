import { dailyIntervalMinutes } from "@/lib/clock-totals";

type Row = {
  employee_id: string; employee_name: string; job_id: string | null; client: string; property: string | null;
  scheduled_start: string | null; scheduled_end: string | null; arrived_at: string | null; left_at: string | null;
  drive_min: number; attendance_status?: string | null;
};
type Entry = { employee_id: string; employee_name: string; started_at: string; ended_at: string | null; job_id?: string | null; activity_type?: string; category?:string; description?: string | null };
export type DayData = { from: string; to: string; rows: Row[]; entries: Entry[]; adjustedEntries?:Entry[]; adjusted?:boolean; clockRecords?: { employee_id: string; employee_name: string; kind: string; started_at: string; ended_at: string | null }[] };

/** Paid total = clock in → clock out (open entry counts to now); falls back to on-site + drive when no clock entry exists. */
export function computeTotals(data: DayData | undefined, now = Date.now()) {
  const m = new Map<string, { id: string; name: string; onSite: number; clocked: number; unpaid: number; hasClock: boolean; legacy: number; explicitDrive: number; corrected: boolean }>();
  const get = (id: string, name: string) => { const t = m.get(id) ?? { id, name, onSite: 0, clocked: 0, unpaid: 0, hasClock: false, legacy: 0, explicitDrive: 0, corrected: false }; m.set(id, t); return t; };
  for (const r of data?.rows ?? []) {
    const t = get(r.employee_id, r.employee_name);
    const on = r.arrived_at && data ? dailyIntervalMinutes({ started_at: r.arrived_at, ended_at: r.left_at }, data, now) : 0;
    t.onSite += on; if (r.attendance_status) t.corrected = true;
    t.legacy += on + (r.drive_min ?? 0);
  }
  if (data) {
    for (const e of data.adjustedEntries ?? data.entries) { const t = get(e.employee_id, e.employee_name); t.clocked += dailyIntervalMinutes(e, data, now); if (data.adjusted ? e.category !== "work" : e.activity_type === "drive") t.explicitDrive += dailyIntervalMinutes(e, data, now); t.hasClock = true; }
    // A fully excluded clock must not fall back to inferred visit/drive totals.
    if(data.adjustedEntries) for(const e of data.entries) get(e.employee_id,e.employee_name).hasClock=true;
    for (const e of data.clockRecords ?? []) if (e.kind === "lunch") { const t = get(e.employee_id, e.employee_name); t.unpaid += dailyIntervalMinutes(e, data, now); t.hasClock = true; }
  }
  return Array.from(m.values())
    .map((t) => { const total = t.hasClock ? t.clocked : t.legacy; return { ...t, total, drive: data?.adjusted || t.corrected || t.explicitDrive > 0 ? t.explicitDrive : Math.max(0, total - t.onSite) }; })
    .filter((t) => t.total > 0 || t.unpaid > 0)
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Rounds hours the way timesheets display them: two decimals. */
export const hours2 = (min: number) => (min / 60).toFixed(2);
