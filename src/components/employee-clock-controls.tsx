import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Clock, Coffee, LogOut, Play } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { employeeClockAction } from "@/lib/employee-clock.functions";
import { canClockOutForDay } from "@/lib/employee-clock-state";
import { getMyShift } from "@/lib/time.functions";
import { myShiftQuery } from "@/lib/shift-query";
import { useT, useLanguage } from "@/lib/i18n";
import { remindOutstandingPhotos } from "@/lib/photo-send-all";

type ClockAction = "start_work" | "start_lunch" | "end_lunch" | "clock_out";
const BIG = "h-auto min-h-[52px] w-full whitespace-normal text-base font-semibold justify-center";

/** My Clock: separate Workday and Lunch sections; the only clock-out control on a screen. */
export function EmployeeClockControls({ endOfDayOnly = false, compact = false }: { endOfDayOnly?: boolean; compact?: boolean }) {
  const getShift = useServerFn(getMyShift);
  const action = useServerFn(employeeClockAction);
  const qc = useQueryClient();
  const t = useT();
  const { lang } = useLanguage();
  const q = useQuery(myShiftQuery(() => getShift()));
  const [open, setOpen] = useState(false);
  const [confirmOut, setConfirmOut] = useState(false);
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  // Brief lock after the screen changes so a quick second tap can't hit a newly shown button.
  const [cooling, setCooling] = useState(false);
  const lock = useRef(false);
  const kind = q.data?.kind ?? "none";
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    setCooling(true);
    const id = setTimeout(() => setCooling(false), 700);
    return () => clearTimeout(id);
  }, [kind]);
  const run = async (value: ClockAction) => {
    if (lock.current) return;
    lock.current = true; setBusy(true);
    try {
      await action({ data: { action: value, description: value === "start_work" ? description : undefined } });
      setOpen(false); setConfirmOut(false);
      await Promise.all(["my-shift", "my-jobs", "job-visit", "my-timesheet", "timesheet", "jobs", "reports", "report-timesheets", "report-payroll"].map(key => qc.invalidateQueries({ queryKey: [key] })));
      toast.success(t(value === "start_lunch" ? "On unpaid lunch" : value === "clock_out" ? "Clocked out" : "Paid work tracking started"));
      // Clock-out is already saved; this only mentions photos still on the phone.
      if (value === "clock_out") void remindOutstandingPhotos();
    } catch (error) { toast.error(error instanceof Error ? error.message : t("Unable to update clock")); }
    finally { lock.current = false; setBusy(false); }
  };
  const shift = q.data;
  const off = busy || cooling;
  const time = (iso: string) => new Date(iso).toLocaleTimeString(lang === "uk" ? "uk-UA" : "en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/Los_Angeles" });
  const label = (s: string) => (busy ? t("Saving…") : t(s));
  const status = q.isLoading ? t("Loading clock…") : q.error ? t("Clock unavailable") : shift ? <><strong className={shift.kind === "lunch" ? "text-accent-foreground" : ""}>{t(shift.kind === "lunch" ? "On unpaid lunch" : shift.on_site_since ? "On site" : shift.kind === "work" ? "Unscheduled work" : "Drive / other")}</strong><span className="text-muted-foreground"> · {t("since")} {time(shift.kind === "lunch" ? shift.started_at : shift.on_site_since ?? shift.last_left_at ?? shift.started_at)}</span>{shift.kind === "work" && <div className="text-muted-foreground break-words">{shift.description}</div>}</> : t("Clocked out");
  const buttonSize = compact ? "h-auto min-h-11 w-full whitespace-normal text-sm font-semibold justify-center px-2 py-2 leading-snug" : BIG;
  const clockOutButton = canClockOutForDay(shift) && !q.isLoading && !q.error ? (
    <Button variant="outline" className={`${buttonSize} border-destructive text-destructive hover:bg-destructive/5`} disabled={off} onClick={() => setConfirmOut(true)}><LogOut className="size-5 shrink-0" />{t("Clock out for the day")}</Button>
  ) : null;
  const confirmDialog = (
    <Dialog open={confirmOut} onOpenChange={v => { if (!busy) setConfirmOut(v); }}>
      <DialogContent>
        <DialogHeader><DialogTitle>{t("Clock out and end your workday?")}</DialogTitle><DialogDescription>{t("Nothing is saved until you press Clock out.")}</DialogDescription></DialogHeader>
        <div className="flex flex-col-reverse gap-4 sm:flex-row sm:justify-between">
          <Button variant="outline" className="min-h-[52px] text-base" disabled={busy} onClick={() => setConfirmOut(false)}>{t("Cancel")}</Button>
          <Button variant="destructive" className="min-h-[52px] text-base" disabled={busy} onClick={() => run("clock_out")}><LogOut className="size-5" />{label("Clock out")}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );

  if (endOfDayOnly) {
    return (
      <section aria-label={t("End workday")} className="rounded-2xl border border-border bg-card p-4 sm:p-5">
        <h2 className="text-lg font-semibold">{t("End workday")}</h2>
        <div role="status" aria-live="polite" className="mt-1 text-sm">{status}</div>
        {clockOutButton && <div className="mt-5 border-t border-border pt-5">{clockOutButton}</div>}
        {confirmDialog}
      </section>
    );
  }

  return (
    <section aria-label={t("Employee clock")} className={compact ? "min-w-0 grid grid-cols-2 content-start gap-2 rounded-xl border border-border bg-card p-3" : "mb-6 rounded-2xl border border-border bg-card p-4 sm:p-5"}>
      <div className={compact ? "col-span-2 flex flex-wrap items-baseline gap-x-2 gap-y-1 min-w-0" : ""}>
        <h2 className={compact ? "text-sm font-semibold" : "text-lg font-semibold"}>{t("My clock")}</h2>
        <div role="status" aria-live="polite" className={compact ? "text-xs min-w-0 break-words" : "mt-1 text-sm"}>{status}</div>
      </div>

      {!q.isLoading && !q.error && !shift && (
        <div className={compact ? "col-span-2" : "mt-5"}>
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">{t("Workday")}</h3>
          <Button className={buttonSize} disabled={off} onClick={() => { setDescription(""); setOpen(true); }}><Clock className="size-5 shrink-0" />{t("Clock in without a scheduled job")}</Button>
        </div>
      )}

      {shift && (
        <>
          <div className={compact ? "min-w-0 flex flex-col" : "mt-6 border-t border-border pt-5"}>
            <h3 className={compact ? "sr-only" : "mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground"}>{t("Lunch")}</h3>
            {shift.kind === "lunch"
              ? <Button className={`${buttonSize} ${compact ? "flex-1" : ""}`} disabled={off} onClick={() => run("end_lunch")}><Play className="size-5 shrink-0" />{label("End lunch / Resume work")}</Button>
              : <Button variant="outline" className={`${buttonSize} ${compact ? "flex-1" : ""}`} disabled={off} onClick={() => run("start_lunch")}><Coffee className="size-5 shrink-0" />{label("Start unpaid lunch")}</Button>}
          </div>
          {clockOutButton && (
            <div className={compact ? "min-w-0 flex [&>button]:flex-1" : "mt-8 border-t border-border pt-5"}>
              <h3 className={compact ? "sr-only" : "mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground"}>{t("End workday")}</h3>
              {clockOutButton}
            </div>
          )}
        </>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent><DialogHeader><DialogTitle>{t("Clock in without a scheduled job")}</DialogTitle></DialogHeader>
          <form onSubmit={e => { e.preventDefault(); void run("start_work"); }} className="space-y-4">
            <label className="block text-sm font-medium">{t("Work description")}<input autoFocus required minLength={3} maxLength={300} value={description} onChange={e => setDescription(e.target.value)} className="mt-2 w-full rounded-md border border-input bg-background px-3 py-2" /></label>
            <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={() => setOpen(false)}>{t("Cancel")}</Button><Button disabled={busy || description.trim().length < 3}><Play className="size-4" />{t("Clock in")}</Button></div>
          </form>
        </DialogContent>
      </Dialog>
      {confirmDialog}
    </section>
  );
}
