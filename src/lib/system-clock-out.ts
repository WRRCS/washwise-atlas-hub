/** Pure helpers for the nightly 6 PM system clock-out (client-safe, tested). */
export const SYSTEM_CLOCK_OUT_HOUR = 18;

function parts(d: Date, tz: string) {
  const f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const p = Object.fromEntries(f.formatToParts(d).map((x) => [x.type, x.value]));
  return { y: +p.year!, m: +p.month!, d: +p.day!, h: +p.hour!, mi: +p.minute!, s: +p.second! };
}
/** UTC instant of local midnight for the given local calendar date. */
function localMidnight(y: number, m: number, d: number, tz: string) {
  let guess = Date.UTC(y, m - 1, d);
  for (let i = 0; i < 2; i++) {
    const p = parts(new Date(guess), tz);
    const asUtc = Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s);
    guess -= asUtc - Date.UTC(y, m - 1, d);
  }
  return new Date(guess);
}
export function localHour(now: Date, tz: string) { return parts(now, tz).h; }
/** Start/end of the business-local calendar day containing `now`. */
export function localDayBounds(now: Date, tz: string) {
  const p = parts(now, tz);
  const start = localMidnight(p.y, p.m, p.d, tz);
  const next = new Date(Date.UTC(p.y, p.m - 1, p.d + 1));
  const end = localMidnight(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate(), tz);
  return { start, end, key: `${p.y}-${String(p.m).padStart(2, "0")}-${String(p.d).padStart(2, "0")}` };
}
export function firstName(full: string | null | undefined) { return (full ?? "").trim().split(/\s+/)[0] || "Employee"; }

export function systemClockOutEmail(i: { name: string; leftAt: string; property: string; tz: string; appUrl?: string }) {
  const time = new Date(i.leftAt).toLocaleString("en-US", { timeZone: i.tz, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  return {
    subject: `System Clock Out-${firstName(i.name)}`,
    text: `${i.name} was still clocked in at 6 PM, and no clock-out was received from their phone.\n\nThe app clocked them out automatically at ${time}, the time they tapped Leaving at their last cleaning (${i.property}).\n\nThis usually means weak signal or the app was closed before clock-out saved. If the time is wrong, edit it on Timesheets; the change shows as "System clock-out" in the history.${i.appUrl ? `\n\n${i.appUrl}` : ""}`,
  };
}
const REASONS: Record<string, string> = {
  still_at_cleaning: "they are still marked as at a cleaning (Leaving was never tapped)",
  on_lunch: "they are still on unpaid lunch",
  no_leaving: "they did not tap Leaving at any cleaning today",
  activity_after_leaving: "they started other work after their last Leaving",
};
export function systemClockOutReviewEmail(i: { name: string; reason: string }) {
  return {
    subject: `System Clock Out Needs Review-${firstName(i.name)}`,
    text: `${i.name} was still clocked in at 6 PM, and no clock-out was received.\n\nThe app did not clock them out because ${REASONS[i.reason] ?? "there is no Leaving time to use"}. Their time is unchanged. Please check their day on Timesheets and correct the clock-out.`,
  };
}
