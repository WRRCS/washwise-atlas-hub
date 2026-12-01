import type { ReactNode } from "react";
import { jobLocation } from "@/lib/job-location";
import { fmtTimeTZ } from "@/lib/tz";
import { useT } from "@/lib/i18n";
import { directionsUrl } from "@/lib/maps";
import { jobApartment } from "@/lib/job-notes";

type Appointment = Parameters<typeof jobLocation>[0] & { scheduled_start: string; scheduled_end: string; notes?: string | null };

/** Keep essential details shared between compact roster cells and appointment lists.
 *  `brief` (manager week grid) shows only time + place name; the full address lives in the tooltip and the opened appointment. */
export function ScheduleAppointmentDetails({ job, tz, compact = false, brief = false, linkAddress = false, icons }: { job: Appointment; tz: string; compact?: boolean; brief?: boolean; linkAddress?: boolean; icons?: ReactNode }) {
  const location = jobLocation(job);
  const t = useT();
  const apt = jobApartment(job.notes);
  const aptBadge = apt ? <p className="schedule-apartment"><span className="inline-block rounded bg-schedule-ink/85 px-1.5 py-0.5 text-[13px] font-bold leading-none text-schedule-paper tabular-nums">{t("Apt")} {apt}</span></p> : null;
  if (brief) return <div className="schedule-details schedule-brief min-w-0 text-[15px] leading-tight">
    <p className="schedule-time flex flex-wrap items-center font-semibold tabular-nums">
      {icons && <span className="mr-1 inline-flex items-center gap-1">{icons}</span>}
      <span className="whitespace-nowrap">{fmtTimeTZ(job.scheduled_start, tz)}–</span>
      <span className="whitespace-nowrap">{fmtTimeTZ(job.scheduled_end, tz)}</span>
    </p>
    {location.label && <p className="schedule-location font-semibold line-clamp-2 [overflow-wrap:anywhere]">{location.label}</p>}
    {aptBadge}
    {!location.address && <p className="schedule-address font-medium">{t("Location needs review")}</p>}
  </div>;
  return <div className={`schedule-details space-y-1 ${compact ? "text-[15px]" : "text-[16px]"} leading-snug`}>
    <p className="schedule-time flex flex-wrap items-center gap-x-1 font-semibold tabular-nums">
      {icons}
      <span className="whitespace-nowrap">{fmtTimeTZ(job.scheduled_start, tz)}</span>
      <span aria-hidden="true">–</span>
      <span className="whitespace-nowrap">{fmtTimeTZ(job.scheduled_end, tz)}</span>
    </p>
    {location.label && <p className="schedule-location font-semibold whitespace-normal [overflow-wrap:anywhere]">{location.label}</p>}
    {aptBadge}
    <p className="schedule-address font-medium whitespace-normal [overflow-wrap:anywhere]">{linkAddress && location.address ? <a href={directionsUrl(location.address)} target="_blank" rel="noopener noreferrer" className="text-brand underline underline-offset-2" aria-label={`${t("Open in Maps")}: ${location.address}`}>{location.address}</a> : location.address ?? t("Location needs review")}</p>
  </div>;
}

/** Choose the higher-contrast semantic foreground without changing a saved appointment color. */
export function scheduleColorText(color: string) {
  const hex = color.replace("#", "");
  const expanded = hex.length === 3 ? hex.split("").map(c => c + c).join("") : hex;
  if (!/^[0-9a-f]{6}$/i.test(expanded)) return "text-schedule-paper";
  const channels = [0, 2, 4].map(i => {
    const value = parseInt(expanded.slice(i, i + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  const luminance = channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
  return luminance > 0.179 ? "text-schedule-ink" : "text-schedule-paper";
}