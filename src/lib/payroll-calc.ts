import { weeklyPay } from './pay-calc';

/** Report ranges may start midweek: price prior days but include only the requested days. */
export function payrollForRange(days: { day: string; minutes: number }[], from: string, to: string, rateCents: number) {
  let regularMin = 0, overtimeMin = 0, cents = 0;
  const weeks = new Map<string, { day: string; minutes: number }[]>();
  for (const row of [...days].sort((a,b)=>a.day.localeCompare(b.day))) {
    const date = new Date(`${row.day}T12:00:00Z`);
    date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
    const key = date.toISOString().slice(0,10);
    weeks.set(key, [...(weeks.get(key) ?? []), row]);
  }
  for (const week of weeks.values()) {
    const priced = weeklyPay(week.map(d=>d.minutes),rateCents);
    week.forEach((d,i)=>{ const p = priced.days[i]; if (p && d.day>=from && d.day<=to) { regularMin+=p.regularMin; overtimeMin+=p.overtimeMin; cents+=p.cents; } });
  }
  return { regularMin, overtimeMin, cents };
}