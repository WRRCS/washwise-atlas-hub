import { sendManualPhotoReminders } from "@/lib/photo-employee-reminders.functions";
import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ChevronDown, ChevronRight, ImageUp } from "lucide-react";
import { toast } from "sonner";
import { dismissPhotoSyncReport, getPhotoUploadMonitor } from "@/lib/photo-sync.functions";
import { describePhotoError, PHOTO_ALERT_LABEL, type PhotoAlertKind } from "@/lib/photo-sync";
import { canRemindPhotoEmployee, PHOTO_MONITOR_QUERY_KEY, readPhotoMonitor } from "@/lib/photo-monitor-contract";

const TZ = "America/Los_Angeles";
const when = (iso: string | null) => iso ? new Date(iso).toLocaleString("en-US", { timeZone: TZ, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "Not reported";
const day = (iso: string | null) => iso ? new Date(iso).toLocaleDateString("en-US", { timeZone: TZ, weekday: "short", month: "short", day: "numeric" }) : "Date unknown";
export function formatPhotoBytes(bytes: number | null) {
  if (bytes === null) return null;
  return bytes >= 1024 ** 3 ? `about ${(bytes / 1024 ** 3).toFixed(1)} GB` : `about ${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`;
}

/** Dashboard section: cleaners whose phones last reported photos still waiting. Hidden when there is nothing to look at. */
export function PhotoUploadMonitor() {
  const load = useServerFn(getPhotoUploadMonitor), dismiss = useServerFn(dismissPhotoSyncReport), qc = useQueryClient();
  const { data, isError, isPending, refetch } = useQuery({ queryKey: PHOTO_MONITOR_QUERY_KEY, queryFn: () => load(), refetchInterval: 60_000 });
  const [open, setOpen] = useState(true);
  const [expanded, setExpanded] = useState<string | null>(null);
  const hide = useMutation({
    mutationFn: (v: { job_id: string; employee_id: string }) => dismiss({ data: v }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["photo-upload-monitor"] }),
    onError: (e) => toast.error(e.message),
  });
  const sendReminder = useServerFn(sendManualPhotoReminders);
  const reminders = useMutation({ mutationFn: (ids: string[]) => sendReminder({ data: { employee_ids: ids, confirmed: true } }), onSuccess: result => { const accepted = result.results.filter(r => r.status === 'accepted').length; toast.info(`${accepted} reminder(s) accepted by the push service; ${result.results.length - accepted} skipped, suppressed or failed. Receipt on a phone is not confirmed.`); void qc.invalidateQueries({ queryKey: ['photo-upload-monitor'] }); }, onError: e => toast.error(e.message) });
  const { employees, unavailable } = readPhotoMonitor(data);
  const eligible = isError ? [] : employees.filter(e => canRemindPhotoEmployee(e));
  const confirmReminder = (ids: string[]) => { if (confirm(`Send a photo reminder to ${ids.length} eligible employee(s)? Push only — no texts or emails. Reports may be out of date. Anyone reminded within 15 minutes will be skipped.`)) reminders.mutate(ids); };
  if (isPending) return <section role="status" className="bg-card rounded-xl p-4 text-sm text-muted-foreground">Loading photo upload reports…</section>;
  if (!employees.length && !unavailable && !isError) return null;
  const total = employees.reduce((n, e) => n + e.pending + e.failed, 0);
  return (
    <section className="bg-card rounded-xl ring-1 ring-black/5 p-4 sm:p-5" aria-label="Photo Uploads Needing Attention">
      <button type="button" className="flex w-full items-center justify-between gap-3 text-left" onClick={() => setOpen(v => !v)} aria-expanded={open}>
        <h2 className="text-sm font-medium flex items-center gap-2 min-w-0">
          <ImageUp className="size-4 shrink-0 text-warning" />
          <span className="truncate">Photo Uploads Needing Attention</span>
          <span className="shrink-0 rounded-full bg-warning/15 text-warning px-2 py-0.5 text-[10px] font-medium uppercase tracking-wider">{unavailable ? "?" : employees.length}</span>
        </h2>
        <span className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">{unavailable ? 'Count unavailable' : `${total} photos${isError ? ' (last known)' : ''}`}{open ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}</span>
      </button>
      {open && (
        <>
          <p className="mt-2 text-xs text-muted-foreground">Counts are what each phone last reported, not live. A phone that is closed, locked or offline cannot update them.</p>
          {(unavailable || isError) && <div role="status" className="mt-2 text-sm text-destructive">Some photo upload information is unavailable. No photos or phone queues have been changed. <button type="button" onClick={() => void refetch()} className="font-medium underline">Retry photo reports</button></div>}
          <button type="button" disabled={!eligible.length || reminders.isPending} onClick={() => confirmReminder(eligible.map(e => e.employee_id))} className="mt-2 text-sm font-medium text-primary disabled:opacity-50">Remind All ({eligible.length} eligible)</button>
          <ul className="mt-2 divide-y divide-border/60">
            {employees.map((e) => {
              const isOpen = expanded === e.employee_id;
              const size = formatPhotoBytes(e.bytes);
              return (
                <li key={e.employee_id} className="py-2.5">
                  <button type="button" className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-3 text-left" onClick={() => setExpanded(isOpen ? null : e.employee_id)} aria-expanded={isOpen}>
                    <div className="min-w-0">
                      <p className="text-sm font-medium truncate">{e.name}</p>
                      <p className="text-xs text-muted-foreground">
                        {e.appointments} {e.appointments === 1 ? "appointment" : "appointments"} · {e.pending} pending · <span className={e.failed ? "text-destructive" : ""}>{e.failed} failed</span>
                        {e.review > 0 && <> · {e.review} held for office review</>}
                        {" "}· oldest {day(e.oldest_date)} · last phone report {when(e.last_report)}{size && <> · {size} left</>}
                      </p>
                    </div>
                    {isOpen ? <ChevronDown className="size-4 text-muted-foreground" /> : <ChevronRight className="size-4 text-muted-foreground" />}
                  </button>
                  <div className="mt-2 flex flex-wrap items-center gap-3 text-xs">
                    <button type="button" disabled={!eligible.some(x => x.employee_id === e.employee_id) || reminders.isPending} onClick={() => confirmReminder([e.employee_id])} className="font-medium text-primary disabled:opacity-50">Send Reminder</button>
                    {Date.now() - Date.parse(e.last_report) > 15 * 60_000 && <span className="text-warning">Stale phone report — current device status unknown; automatic reminders paused</span>}
                    <span>{e.push_available === null ? 'Push availability not reported yet' : e.push_available ? 'Push device registered — receipt not guaranteed' : 'Push unavailable — no eligible registered device'}</span>
                    {!e.reminder_history_available && <span>Reminder history unavailable — refresh required before sending</span>}
                    {e.reminders.some(r => Date.now() - Date.parse(r.claimed_at) < 15 * 60_000) && <span className="text-warning">Recently reminded — wait 15 minutes</span>}
                    {(['automatic', 'manual'] as const).map(kind => { const last = e.reminders.find(r => r.kind === kind); return <span key={kind}>Last {kind} reminder: {!e.reminder_history_available ? 'Unknown' : last ? `${when(last.claimed_at)} · ${last.status === 'accepted' ? 'Accepted by push service (not confirmed delivered)' : last.status}${last.initiator ? ` · by ${last.initiator}` : ''}` : 'None'}</span>; })}
                  </div>
                  {isOpen && (
                    <div className="mt-3 space-y-3 text-xs">
                      {e.alerts.length > 0 && <p className="text-warning">{e.alerts.map((k) => PHOTO_ALERT_LABEL[k as PhotoAlertKind] ?? k).join(" · ")}</p>}
                      <div className="grid gap-3 sm:grid-cols-2">
                        <div className="rounded-lg bg-clay-100/60 p-3">
                          <p className="font-medium">Confirmed on the server now</p>
                          <dl className="mt-1 space-y-0.5 text-muted-foreground">
                            <div>Photos saved for these appointments: <span className="text-foreground tabular-nums">{e.server_uploaded ?? 'Unavailable'}</span></div>
                            <div>Last photo received from {e.name.split(" ")[0]}: <span className="text-foreground">{e.server_last_upload === undefined ? 'Unavailable' : when(e.server_last_upload)}</span></div>
                          </dl>
                        </div>
                        <div className="rounded-lg bg-clay-100/60 p-3">
                          <p className="font-medium">Last reported by the phone · {when(e.last_report)}</p>
                          <dl className="mt-1 space-y-0.5 text-muted-foreground">
                            <div>Pending: <span className="text-foreground tabular-nums">{e.pending}</span> · Failed: <span className="text-foreground tabular-nums">{e.failed}</span> · Held for office review: <span className="text-foreground tabular-nums">{e.review}</span></div>
                            <div>Last successful upload: <span className="text-foreground">{when(e.last_success_at)}</span></div>
                            <div>Last attempt: <span className="text-foreground">{when(e.last_attempt_at)}</span></div>
                            <div>Most recent problem: <span className="text-foreground">{describePhotoError(e.last_error) ?? "None reported"}</span></div>
                            <div>Retry attempts on one photo: <span className="text-foreground tabular-nums">{e.retry_attempts}</span></div>
                            <div>Photo shrinking: <span className="text-foreground">{e.compression === "unknown" ? "Not reported yet (the phone has not opened the updated app)" : e.compression === "on" ? "On" : "Off — two shrinking attempts were interrupted, so originals are sent for now. It tries again by itself within a day; the phone’s exact cause is unknown."}</span></div>
                          </dl>
                        </div>
                      </div>
                      <ul className="divide-y divide-border/60 rounded-lg ring-1 ring-black/5">
                        {e.jobs.map((j) => (
                          <li key={j.job_id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-3 py-2">
                            <div className="min-w-0">
                              <p className="truncate text-foreground">{j.label} · {day(j.date)}</p>
                              <p className="text-muted-foreground">{j.pending} pending · {j.failed} failed{j.review > 0 && ` · ${j.review} held for office review`} · reported {when(j.last_report)}</p>
                            </div>
                            <div className="flex shrink-0 items-center gap-3">
                              <Link to="/jobs/$jobId" params={{ jobId: j.job_id }} search={{ cleaner: e.employee_id }} className="font-medium text-brand hover:underline">Open appointment</Link>
                              <button type="button" className="text-muted-foreground hover:underline" disabled={hide.isPending}
                                onClick={() => { if (confirm("Hide this phone report? No photos are deleted. It comes back if the phone reports again.")) hide.mutate({ job_id: j.job_id, employee_id: e.employee_id }); }}>Hide</button>
                            </div>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}
