// Pure rules for the "SCHEDULE CHANGE" email and text the team gets when a schedule is published.
// Leslie, Dec 28 2026: every published schedule change sends an email and a text stating SCHEDULE CHANGE.

export const SCHEDULE_URL = "https://wrrcs.com/calendar";
export type PublishNotify = "everyone" | "impacted" | "none";

export type PublishedJob = {
  id: string;
  status: string;
  scheduled_start: string;
  scheduled_end: string;
  place: string | null;
  cleaners: { employee_id: string; scheduled_start: string | null; scheduled_end: string | null }[];
};

export type ChangeLine = { startISO: string; endISO: string; place: string | null };
export type ChangeRecipient = { employeeId: string; lines: ChangeLine[] };

/**
 * Who hears about a publish. "impacted" = the cleaners on the cleanings just published;
 * "everyone" = every active team member; "none" = nobody. The person who pressed Publish
 * is never messaged about their own change, and canceled cleanings never count.
 */
export function scheduleChangeRecipients(opts: {
  notify: PublishNotify; jobs: PublishedJob[]; activeTeamIds: string[]; actorId: string | null;
}): ChangeRecipient[] {
  if (opts.notify === "none") return [];
  const live = opts.jobs.filter((j) => j.status !== "canceled");
  if (!live.length) return [];
  const active = new Set(opts.activeTeamIds);
  const byEmployee = new Map<string, ChangeLine[]>();
  if (opts.notify === "everyone") for (const id of opts.activeTeamIds) byEmployee.set(id, []);
  for (const j of live) {
    for (const c of j.cleaners) {
      if (!active.has(c.employee_id)) continue;
      const lines = byEmployee.get(c.employee_id) ?? [];
      lines.push({ startISO: c.scheduled_start ?? j.scheduled_start, endISO: c.scheduled_end ?? j.scheduled_end, place: j.place });
      byEmployee.set(c.employee_id, lines);
    }
  }
  if (opts.actorId) byEmployee.delete(opts.actorId);
  return [...byEmployee].map(([employeeId, lines]) => ({
    employeeId, lines: lines.sort((a, b) => Date.parse(a.startISO) - Date.parse(b.startISO)),
  }));
}

const locale = (language?: string | null) => (language === "uk" ? "uk-UA" : "en-US");

function dayLabel(iso: string, tz: string, language?: string | null) {
  return new Intl.DateTimeFormat(locale(language), { timeZone: tz, weekday: "short", month: "short", day: "numeric" }).format(new Date(iso));
}
function timeLabel(iso: string, tz: string, language?: string | null) {
  return new Intl.DateTimeFormat(locale(language), { timeZone: tz, hour: "numeric", minute: "2-digit", hour12: language !== "uk" }).format(new Date(iso));
}

/** "Tue, Dec 29 · 12:30 PM – 2:30 PM · Fern", in business time. */
export function changeLineLabel(line: ChangeLine, tz: string, language?: string | null): string {
  const when = `${dayLabel(line.startISO, tz, language)} · ${timeLabel(line.startISO, tz, language)} – ${timeLabel(line.endISO, tz, language)}`;
  return line.place ? `${when} · ${line.place}` : when;
}

/** The text message. Always opens with SCHEDULE CHANGE; names up to three days so it stays one short text. */
export function scheduleChangeText(opts: { lines: ChangeLine[]; tz: string; language?: string | null }): string {
  const days = [...new Set(opts.lines.map((l) => dayLabel(l.startISO, opts.tz, opts.language)))];
  const shown = days.slice(0, 3).join("; ") + (days.length > 3 ? "…" : "");
  if (opts.language === "uk") {
    const what = days.length ? `ваш графік оновлено (${shown})` : "графік команди оновлено";
    return `SCHEDULE CHANGE / ЗМІНА ГРАФІКА — Wash Rinse Repeat Cleaning: ${what}. Будь ласка, перевірте графік у застосунку: ${SCHEDULE_URL}`;
  }
  const what = days.length ? `your schedule was updated (${shown})` : "the team schedule was updated";
  return `SCHEDULE CHANGE — Wash Rinse Repeat Cleaning: ${what}. Please check your schedule in the app: ${SCHEDULE_URL}`;
}

export type ScheduleChangeOutcome = {
  texted: string[]; emailed: string[]; missed: { name: string; reason: string }[];
};

/** One line for the owner after publishing: who was reached and who was not, and why. */
export function scheduleChangeNote(r: ScheduleChangeOutcome | null | undefined): string | null {
  if (!r || (!r.texted.length && !r.emailed.length && !r.missed.length)) return null;
  const parts: string[] = [];
  if (r.texted.length) parts.push(`Texted ${r.texted.join(", ")}`);
  if (r.emailed.length) parts.push(`emailed ${r.emailed.join(", ")}`);
  if (r.missed.length) parts.push(`not reached: ${r.missed.map((m) => `${m.name} (${m.reason})`).join(", ")}`);
  const s = parts.join("; ") + ".";
  return s.charAt(0).toUpperCase() + s.slice(1);
}
