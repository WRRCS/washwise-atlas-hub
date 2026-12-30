import { remindLeavingPhotos } from "@/lib/photo-send-all";
import { PhotoUploadStatus } from "@/components/photo-upload-status";
import { AppointmentPhotoSync } from "@/components/appointment-photo-sync";
import { EmployeeClockControls } from "@/components/employee-clock-controls";
import { useAskCancelText } from "@/components/cancel-text-ask";
import { ReliablePhoto } from "@/components/reliable-photo";
import { LocalPhotoThumb } from "@/components/local-photo-thumb";
import { ContinuousCamera } from "@/components/continuous-camera";
import { closeJobs } from "@/lib/jobs.functions";
import { jobLocation } from "@/lib/job-location";
import { JobLocationEditor } from "@/components/job-location-editor";
import { JobAssigneesEditor } from "@/components/job-assignees-editor";
import { CheckCircle2 } from "lucide-react";
import { createFileRoute, Link, useParams } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { getJob, toggleSopItem, updateJobStatus, moveJob, confirmJobSop } from "@/lib/jobs.functions";
import { listJobGps, getMyShift, clockInDay, endMyShift } from "@/lib/time.functions";
import { getMyJobVisit, arriveAtJob, leaveJob } from "@/lib/visits.functions";
import { listJobPhotos, deleteJobPhoto, type JobPhotoRow, type PhotoType } from "@/lib/photos.functions";
import { supabase } from "@/integrations/supabase/client";
import { myPermissions } from "@/lib/team.functions";
import { myCapabilities } from "@/lib/entities.functions";
import { directionsUrl } from "@/lib/maps";
import { PageHeader } from "@/components/app-shell";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { SopViewer } from "@/components/sop-viewer";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { usePick, useT, activeLocales, dateLocaleOpts } from "@/lib/i18n";
import { JobGpsMap } from "@/components/job-gps-map";
import { format } from "date-fns";
import { useBusinessTz } from "@/hooks/use-business-tz";
import { dayKeyTZ, hourMinuteTZ, zonedToUTCISO, fmtTimeTZ } from "@/lib/tz";
import { Camera, Check, ImagePlus, Navigation, Send, Trash2, X, Link2 } from "lucide-react";
import { PhotoShareDialog } from "@/components/photo-share-dialog";
import { usePhotoDownloads } from "@/components/photo-download-controls";
import { Checkbox } from "@/components/ui/checkbox";
import type { PhotoExportContext } from "@/lib/photo-downloads";
import { toast } from "sonner";
import { photoQueryKey } from "@/lib/photo-ownership";
import { jobPhotoQueue } from "@/lib/job-photo-queue";
import { reuseSignedUrls } from "@/lib/photo-url-reuse";
import { getJobInventory } from "@/lib/property-inventory.functions";
import { JobInventoryTab, jobInventoryKey } from "@/components/job-inventory-tab";
import { jobNotesAndAccess, type JobAccessSpecs, jobApartment } from "@/lib/job-notes";
import { checklistProgress, checklistsByCleaner, itemHistory, sentLater, type ChecklistEvent } from "@/lib/sop-checklist";
import { addTick, applyPending, flushChecklistOutbox, readTicks, CHECKLIST_OUTBOX_EVENT, type PendingTick } from "@/lib/checklist-outbox";
import { recordSentChecklistTick } from "@/lib/checklist-cache";


export const Route = createFileRoute("/_authenticated/jobs/$jobId")({
  validateSearch: (search:Record<string,unknown>): {cleaner?:string} => ({ cleaner: typeof search.cleaner==='string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(search.cleaner) ? search.cleaner : undefined }),
  head: () => ({ meta: [{ title: "Appointment details | WRRCS" }, { name: "description", content: "Review appointment location, cleaner checklists and photos." }, { property: "og:title", content: "Appointment details | WRRCS" }, { property: "og:description", content: "Review appointment location, cleaner checklists and photos." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" }] }),
  component: JobDetail,
  errorComponent: ({ error }) => <div className="p-8 text-sm text-destructive">{(error as Error).message}</div>,
  notFoundComponent: () => <div className="p-8">Job not found.</div>,
});


function JobDetail() {
  const { jobId } = useParams({ from: "/_authenticated/jobs/$jobId" });
  const { cleaner } = Route.useSearch();
  return <JobDetailView key={`${jobId}-${cleaner ?? 'all'}`} jobId={jobId} employeeId={cleaner} />;
}

/** Clock in → Arrived → Leaving, plus a separate Clock out for the day. Leaving keeps the day clock running for drive time. */
function VisitButtons({ jobId, unfinishedChecklist = false, onReviewChecklist }: { jobId: string; unfinishedChecklist?: boolean; onReviewChecklist?: () => void }) {
  const [askChecklist, setAskChecklist] = useState(false);
  const setStatus = useServerFn(updateJobStatus);
  const qc = useQueryClient();
  const getFn = useServerFn(getMyJobVisit);
  const arriveFn = useServerFn(arriveAtJob);
  const leaveFn = useServerFn(leaveJob);
  const shiftFn = useServerFn(getMyShift);
  const dayInFn = useServerFn(clockInDay);
  const dayOutFn = useServerFn(endMyShift);
  const [busy, setBusy] = useState(false);
  const tr = useT();
  const { data: visit } = useQuery({ queryKey: ["job-visit", jobId], queryFn: () => getFn({ data: { job_id: jobId } }) });
  const { data: shift } = useQuery({ queryKey: ["my-shift"], queryFn: () => shiftFn(), refetchInterval: 60000 });
  const runLock = useRef(false);
  const run = async (f: () => Promise<unknown>, msg: string) => {
    if (runLock.current) return; // ignore extra taps while this one is saving
    runLock.current = true;
    setBusy(true);
    try {
      await f(); toast.success(msg);
      qc.invalidateQueries({ queryKey: ["job", jobId] });
      ["timesheet", "my-shift", "my-jobs", "jobs"].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
      // Keep the buttons disabled until this appointment shows the new state.
      await qc.invalidateQueries({ queryKey: ["job-visit"] });
    }
    catch (e) { toast.error(e instanceof Error ? e.message : tr("Something went wrong")); }
    finally { runLock.current = false; setBusy(false); }
  };
  const t = (iso: string) => new Date(iso).toLocaleTimeString(activeLocales(), { hour: "numeric", minute: "2-digit" });
  const onSite = visit && !visit.left_at;
  const leaveNow = () => run(async () => { await leaveFn({ data: { visit_id: visit!.id } }); await setStatus({ data: { id: jobId, status: "completed" } }); void remindLeavingPhotos(); }, tr("Left job — drive time is counting"));
  if (shift?.kind === "lunch") return <EmployeeClockControls compact />;
  if (!shift) {
    return (
      <button disabled={busy} onClick={() => run(() => dayInFn({ data: { job_id: jobId, gps: null } }), tr("Clocked in"))}
        className="min-h-11 w-full sm:w-auto text-sm font-semibold bg-brand text-brand-foreground rounded-xl px-3 py-2 hover:opacity-90 disabled:opacity-50">
        {tr("Clock in for the day")}
      </button>
    );
  }
  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 items-start gap-2">
      <div className="col-span-2 sm:col-span-1 min-w-0 flex flex-col gap-2">
      <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{tr("Job actions")}</h3>
      {onSite ? (
        <button disabled={busy} onClick={() => { if (unfinishedChecklist) setAskChecklist(true); else leaveNow(); }}
          className="min-h-11 w-full text-sm leading-snug font-semibold bg-accent text-accent-foreground rounded-xl px-3 py-2 hover:opacity-90 disabled:opacity-50">
          {tr("Leaving — start drive time")} ({tr("here since")} {t(visit!.arrived_at)})
        </button>
      ) : (
        <button disabled={busy} onClick={() => run(() => arriveFn({ data: { job_id: jobId } }), tr("Arrival time saved"))}
          className="min-h-11 w-full text-sm leading-snug font-semibold border border-brand text-brand rounded-xl px-3 py-2 hover:bg-brand/5 disabled:opacity-50">
          {visit?.left_at ? `${tr("Arrived again")} (${tr("left")} ${t(visit.left_at)})` : tr("Arrived — start this job")}
        </button>
      )}
      </div>
      <div className="col-span-2 min-w-0"><EmployeeClockControls compact /></div>
      {/* A reminder only: Continue Leaving always works, and nothing here touches the clock. */}
      <Dialog open={askChecklist} onOpenChange={setAskChecklist}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>{tr("Unfinished checklist")}</DialogTitle></DialogHeader>
          <p className="text-sm">{tr("You have unfinished checklist items. Please review your checklist before leaving the property.")}</p>
          <div className="grid gap-2 sm:grid-cols-2">
            <Button type="button" variant="outline" className="min-h-11" onClick={() => { setAskChecklist(false); onReviewChecklist?.(); }}>{tr("Review Checklist")}</Button>
            <Button type="button" className="min-h-11" onClick={() => { setAskChecklist(false); leaveNow(); }}>{tr("Continue Leaving")}</Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** Job detail body — also shown in a pop-up on the schedule. */
export function JobDetailView({ jobId, employeeId, onBack, scheduleClockOut = false }: { jobId: string; employeeId?: string; onBack?: () => void; scheduleClockOut?: boolean }) {
  const [combinedPhotos, setCombinedPhotos] = useState(false);
  const qc = useQueryClient();
  const [sopOpen, setSopOpen] = useState(false);
  const [detailTab, setDetailTab] = useState("sop");
  const [cameraRequest, setCameraRequest] = useState(0);
  useEffect(() => {
    if (window.location.hash === "#photos") setDetailTab("photos");
    if (window.location.hash === "#camera") { setDetailTab("photos"); setCameraRequest((n) => n + 1); history.replaceState(null, "", "#photos"); }
  }, [jobId]);
  useEffect(() => { if(window.location.hash === "#clock-actions") requestAnimationFrame(()=>document.getElementById("clock-actions")?.scrollIntoView({block:"center"})); }, [jobId]);
  const fetchJob = useServerFn(getJob);
  const toggle = useServerFn(toggleSopItem);
  // Ticks waiting on this phone (weak signal) are shown on top of the saved checklist.
  const [viewerId, setViewerId] = useState<string | null>(null);
  const [pendingTicks, setPendingTicks] = useState<PendingTick[]>([]);
  useEffect(() => { void supabase.auth.getSession().then(({ data: { session } }) => setViewerId(session?.user.id ?? null)); }, []);
  useEffect(() => {
    const sync = () => setPendingTicks(readTicks(viewerId));
    sync();
    window.addEventListener(CHECKLIST_OUTBOX_EVENT, sync);
    return () => window.removeEventListener(CHECKLIST_OUTBOX_EVENT, sync);
  }, [viewerId]);
  const [lockTick, setLockTick] = useState(0);
  const lockAt = (qc.getQueryData(["job", jobId]) as { sopLocksAt?: string | null } | undefined)?.sopLocksAt ?? null;
  useEffect(() => {
    if (!lockAt) return;
    const ms = new Date(lockAt).getTime() - Date.now();
    if (ms <= 0) return;
    const timer = window.setTimeout(() => setLockTick((n) => n + 1), Math.min(ms + 500, 6 * 60_000));
    return () => window.clearTimeout(timer);
  }, [lockAt]);
  const confirmSop = useServerFn(confirmJobSop);
  const setStatus = useServerFn(updateJobStatus);
  const { ask: askCancelText, dialog: cancelTextDialog } = useAskCancelText();
  const permsFn = useServerFn(myPermissions);
  const capsFn = useServerFn(myCapabilities);

  const { data: perms } = useQuery({
    queryKey: ["my-permissions"],
    queryFn: () => permsFn(),
  });
  // Only owners/managers may message clients — employees never see the option.
  const { data: caps } = useQuery({
    queryKey: ["my-capabilities"],
    queryFn: () => capsFn(),
  });
  const canMessageClient = !!(caps?.isOwner || caps?.isStaff);

  const { data: job, isLoading, error: jobError, refetch: refetchJob, isFetching: jobFetching } = useQuery({
    queryKey: ["job", jobId],
    queryFn: () => fetchJob({ data: { id: jobId } }),
    // A blocked appointment stays blocked; don't keep asking.
    retry: (count, e) => !/another cleaner/.test((e as Error)?.message ?? "") && count < 2,
  });

  const inventoryFn = useServerFn(getJobInventory);
  const { data: inventory } = useQuery({
    queryKey: jobInventoryKey(jobId),
    queryFn: () => inventoryFn({ data: { job_id: jobId } }),
  });

  const pick = usePick();
  const t = useT();
  const closeFn = useServerFn(closeJobs);

  if (isLoading) return <div className="p-8 text-sm text-muted-foreground">{t("Loading…")}</div>;
  if (jobError && /another cleaner/.test((jobError as Error).message)) return <div className="p-8 text-sm text-muted-foreground">{t("This appointment belongs to another cleaner, so it can't be opened.")}</div>;
  // A failed load is not a missing cleaning or a missing checklist: say so and offer a retry.
  if (jobError && !job) return (
    <div className="p-8 space-y-3" role="alert">
      <p className="text-sm">{t("Couldn't load this cleaning. Check your connection and try again.")}</p>
      <Button type="button" variant="outline" disabled={jobFetching} onClick={() => refetchJob()}>{t("Try again")}</Button>
    </div>
  );
  if (!job) return <div className="p-8">{t("Not found.")}</div>;

  const savedSop = (job.sop ?? []).slice().sort((a, b) => a.position - b.position);
  const sop = canMessageClient ? savedSop : applyPending(savedSop, pendingTicks);
  const done = sop.filter((s) => s.completed).length;
  // Owners/managers reviewing a multi-cleaner job get one tab per cleaner.
  const sopByEmployee = (job as { sopByEmployee?: { employee_id: string; name: string; items: typeof sop }[] | null }).sopByEmployee ?? null;
  const isReviewer = canMessageClient; // owners/managers only
  const sopEvents = ((job as { sopEvents?: (ChecklistEvent & { actor_name: string | null })[] }).sopEvents ?? []);
  const sopLocksAt = (job as { sopLocksAt?: string | null }).sopLocksAt ?? null;
  void lockTick;
  const sopLocked = !!(job as { sopLocked?: boolean }).sopLocked || (!!sopLocksAt && Date.now() > new Date(sopLocksAt).getTime());
  const sopState = (job as { sopState?: "ready" | "none" | "not_recorded" }).sopState ?? "ready";
  const cleanerNames = new Map<string, string>([
    ...(job.assignees ?? []).map((a) => [a.id, a.full_name ?? "Cleaner"] as const),
    ...(sopByEmployee ?? []).map((c) => [c.employee_id, c.name] as const),
  ]);
  const assignedIds = new Set((job.assignees ?? []).map((a) => a.id));
  const cleanerTabs = isReviewer && (sopByEmployee?.length || job.assignees?.length)
    ? checklistsByCleaner((sopByEmployee ?? []).flatMap((c) => c.items), (job.assignees ?? []).map((a) => a.id))
        .map((c) => ({ ...c, name: cleanerNames.get(c.employee_id) ?? "Cleaner", assigned: assignedIds.has(c.employee_id) }))
    : null;
  const stamp = (iso: string) => new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));

  // Tick the box immediately and keep it on this phone until the office has it,
  // so a tick made on a weak signal is sent later with the time it was made.
  const onToggle = async (id: string, completed: boolean) => {
    const key = ["job", jobId];
    if (isReviewer || !viewerId) {
      try { await toggle({ data: { id, completed } }); }
      catch (e) { toast.error(e instanceof Error ? t(e.message) : t("Could not save")); }
      finally { qc.invalidateQueries({ queryKey: key }); }
      return;
    }
    addTick(viewerId, { item_id: id, job_id: jobId, completed, at: new Date().toISOString() });
    const r = await flushChecklistOutbox(viewerId, (tick) => toggle({ data: { id: tick.item_id, completed: tick.completed, at: tick.at } }), (tick) => recordSentChecklistTick(qc, tick));
    if (r.refused.length) toast.error(t(r.refused[0]));
    else if (r.waiting) toast.info(t("Saved on this phone. It will send when your signal returns."), { id: "checklist-waiting" });
    qc.invalidateQueries({ queryKey: key });
  };
  const onStatus = async (status: "in_progress" | "completed" | "canceled") => {
    if (status === "canceled" && !confirm("Cancel this job?")) return;
    const choice = status === "canceled" ? await askCancelText(jobId) : ("modify" as const);
    if (choice === null) return;
    const res: any = await setStatus({ data: { id: jobId, status, notify_on_publish: choice === "notify" } });
    const description = res?.cancelPending ? "The cancellation text will be sent when you publish this week's schedule." : undefined;
    toast.success(status === "completed" ? "Job completed" : status === "canceled" ? "Job canceled" : "Job started", description ? { description } : undefined);
    qc.invalidateQueries({ queryKey: ["job", jobId] });
    qc.invalidateQueries({ queryKey: ["jobs"] });
    qc.invalidateQueries({ queryKey: ["pending-cancel-notices"] });
  };




  return (
    <>
      {cancelTextDialog}
      <PageHeader
        stacked
        back={onBack}
        title={jobApartment(job.notes) ? `${t(job.service?.name ?? "Job")} — ${t("Apt")} ${jobApartment(job.notes)}` : t(job.service?.name ?? "Job")}
        subtitle={`${jobLocation(job).display} · ${format(new Date(job.scheduled_start), "PPp", dateLocaleOpts())}`}
        action={
          <div className="flex flex-wrap items-start gap-2 [&>button]:justify-center">
            {job.status !== "canceled" && job.status !== "completed" && <div className="w-full min-w-0" id="clock-actions" ref={el=>{if(el && window.location.hash==="#clock-actions")el.scrollIntoView({block:"center"});}}><VisitButtons jobId={jobId} unfinishedChecklist={!isReviewer && sop.length > 0 && done < sop.length} onReviewChecklist={() => { setDetailTab("sop"); requestAnimationFrame(() => document.getElementById("sop-checklist")?.scrollIntoView({ block: "start", behavior: "smooth" })); }} /></div>}
            {canMessageClient && job.status !== "completed" && job.status !== "canceled" && (
              <button onClick={async () => {
                if (!confirm("Mark this job complete? Its invoice is created, and anyone still clocked in on it is clocked out of the job.")) return;
                try { await closeFn({ data: { ids: [jobId] } }); toast.success("Job marked complete"); qc.invalidateQueries(); }
                catch (e) { toast.error((e as Error).message); }
              }} className="text-sm font-medium bg-foreground text-background rounded-lg px-3 py-2 hover:opacity-90 inline-flex items-center gap-1.5"><CheckCircle2 className="size-4" /> Mark complete</button>
            )}
            {canMessageClient && job.status !== "canceled" && job.status !== "completed" && (
              <button onClick={() => onStatus("canceled")} className="text-sm font-medium border border-destructive/40 text-destructive rounded-lg px-3 py-2 hover:bg-destructive/5">Cancel job</button>
            )}
          </div>
        }
      />

      {scheduleClockOut && perms && !perms.isOwnerOrManager && job.status === "completed" && (
        <div className="mx-auto w-full max-w-4xl px-6 pt-6 md:px-8">
          <EmployeeClockControls endOfDayOnly />
        </div>
      )}

      {/* Notes & access sit straight under the title/address so the cleaner sees the unit before anything else. */}
      {(() => {
        const { rows, clientNotes, hasAny } = jobNotesAndAccess({
          notes: job.notes,
          property_specs: ((job as { property_specs?: JobAccessSpecs | null }).property_specs ?? null),
          client_notes: (job as { client_notes?: Array<{ id: string; note: string; created_at: string }> }).client_notes ?? [],
        });
        if (!hasAny) {
          return perms?.isOwner && job.client?.id ? (
            <div className="max-w-4xl mx-auto w-full px-6 md:px-8 pt-6">
              <p className="text-xs text-muted-foreground">
                {t("No access info on file.")}{" "}
                <Link to="/clients/$clientId" params={{ clientId: job.client.id }} className="text-brand hover:underline">
                  {t("Add door codes & property specs →")}
                </Link>
              </p>
            </div>
          ) : null;
        }
        return (
          <div className="max-w-4xl mx-auto w-full px-6 md:px-8 pt-6">
            <section className="bg-card p-4 sm:p-5 rounded-xl ring-1 ring-black/5 space-y-3">
              <h4 className="text-xs uppercase tracking-wider text-muted-foreground">{t("Notes & access")}</h4>
              <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
                {rows.map((r) => (
                  <div key={r.label} className={r.label === "Job notes" ? "sm:col-span-2" : "min-w-0"}>
                    <dt className="text-[11px] uppercase tracking-wider text-muted-foreground">{t(r.label)}</dt>
                    <dd className={`text-sm whitespace-pre-wrap [overflow-wrap:anywhere] ${r.label === "Job notes" ? "font-medium" : ""}`}>{r.text}</dd>
                  </div>
                ))}
              </dl>
              {clientNotes.length > 0 && (
                <div>
                  <div className="text-[11px] uppercase tracking-wider text-muted-foreground">{t("Client notes")}</div>
                  <ul className="space-y-2 mt-1">
                    {clientNotes.map((n) => (
                      <li key={n.id} className="text-sm whitespace-pre-wrap border-l-2 border-brand/30 pl-2">
                        {n.note}
                        <div className="text-[10px] text-muted-foreground">{format(new Date(n.created_at), "MMM d, yyyy", dateLocaleOpts())}</div>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </section>
          </div>
        );
      })()}

      <div className="max-w-4xl mx-auto w-full px-6 md:px-8 pt-4 pb-8 grid md:grid-cols-3 gap-8">
        <section className="md:col-span-2 bg-card p-6 rounded-xl ring-1 ring-black/5">
          <Tabs value={detailTab} onValueChange={setDetailTab}>
            <TabsList className="h-auto flex-wrap gap-2 bg-transparent p-0">
              <TabsTrigger value="sop" className="rounded-lg border-2 border-primary/40 bg-primary/10 text-primary font-semibold px-3 py-2 data-[state=active]:bg-primary data-[state=active]:text-primary-foreground">{t("SOP Checklist")}</TabsTrigger>
              <Button variant="outline" type="button" onClick={() => setSopOpen(true)} className="h-auto rounded-lg border-2 border-brand/40 bg-brand/10 text-brand font-semibold px-3 py-2 hover:bg-brand hover:text-brand-foreground">{t("SOP")}</Button>
              {inventory && inventory.length > 0 && <TabsTrigger value="inventory" className="rounded-lg border-2 border-inventory/40 bg-inventory/10 text-inventory font-semibold px-3 py-2 data-[state=active]:bg-inventory data-[state=active]:text-inventory-foreground">{t("Inventory")}</TabsTrigger>}
              <TabsTrigger value="photos" className="rounded-lg border-2 border-success/40 bg-success/10 text-success font-semibold px-3 py-2 data-[state=active]:bg-success data-[state=active]:text-primary-foreground">{t("Photos")}</TabsTrigger>
              <TabsTrigger value="gps" className="rounded-lg border-2 border-warning/40 bg-warning/10 text-warning font-semibold px-3 py-2 data-[state=active]:bg-warning data-[state=active]:text-primary-foreground">{t("Location")}</TabsTrigger>
            </TabsList>
            {!isReviewer && job.status !== "canceled" && (
              <Button type="button" onClick={() => { setDetailTab("photos"); setCameraRequest((n) => n + 1); }} className="mt-3 w-full h-12 text-base font-semibold">
                <Camera className="size-5 mr-2" /> {t("Take job photos")}
              </Button>
            )}
            {!isReviewer && <PhotoUploadStatus jobId={jobId} sendAll />}
            <TabsContent value="sop" className="mt-4">
              {cleanerTabs ? (
                <div className="space-y-3">
                  <p className="text-xs text-muted-foreground">Each cleaner has their own checklist. Tap a name to open it. These records are kept permanently.</p>
                  {cleanerTabs.map((c) => {
                    const p = checklistProgress(c.items);
                    return (
                      <details key={c.employee_id} className="group rounded-lg ring-1 ring-border" data-testid="cleaner-checklist">
                        <summary className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 cursor-pointer select-none p-4 list-none [&::-webkit-details-marker]:hidden">
                          <h3 className="text-sm font-semibold min-w-0">
                            <span className="inline-block mr-1.5 text-muted-foreground transition-transform group-open:rotate-90">›</span>
                            {c.name}{!c.assigned && <span className="font-normal text-muted-foreground"> (no longer on this cleaning)</span>}
                          </h3>
                          <span className="flex items-center gap-2 text-xs">
                            {p.total > 0 ? (
                              <>
                                <span className="text-muted-foreground">{p.done}/{p.total} complete ({p.percent}%)</span>
                                <span className={`rounded-full px-2 py-0.5 font-medium ${p.incomplete ? "bg-warning/15 text-warning" : "bg-success/15 text-success"}`}>{p.incomplete ? "Incomplete" : "Complete"}</span>
                              </>
                            ) : (
                              <span className="rounded-full px-2 py-0.5 font-medium bg-warning/15 text-warning">No checklist recorded</span>
                            )}
                          </span>
                        </summary>
                        <div className="px-4 pb-4">
                          {p.total === 0 ? (
                            <p className="text-sm text-muted-foreground">No checklist was recorded for this cleaner on this cleaning, so nothing is credited to them.</p>
                          ) : (
                            <ul className="space-y-2.5">
                              {c.items.map((s) => {
                                const history = itemHistory(sopEvents, s.id);
                                return (
                                  <li key={s.id} className="flex items-start gap-3">
                                    <span className={`size-4 mt-0.5 rounded border-2 shrink-0 grid place-items-center ${s.completed ? "border-brand bg-brand" : "border-input"}`} aria-label={s.completed ? "Checked" : "Not checked"}>
                                      {s.completed && <Check className="size-3 text-brand-foreground" strokeWidth={3} />}
                                    </span>
                                    <div className="min-w-0">
                                      <div className={`text-sm ${s.completed ? "text-muted-foreground line-through" : "text-foreground"}`}>
                                        {pick(s.label, (s as { label_uk?: string | null }).label_uk)}
                                      </div>
                                      {history.length > 0 ? (
                                        <ul className="text-[11px] text-muted-foreground">
                                          {history.map((e) => (
                                            <li key={e.id}>
                                              {e.completed ? "Checked" : "Unchecked"} {stamp(e.created_at)}
                                              {e.is_correction && ` — correction by ${e.actor_name ?? "the system"}`}
                                              {sentLater(e) && e.recorded_at && ` (sent from the phone later, ${stamp(e.recorded_at)})`}
                                            </li>
                                          ))}
                                        </ul>
                                      ) : (
                                        <div className="text-[11px] text-muted-foreground">{s.completed ? "Checked (time not recorded)" : "Never checked"}</div>
                                      )}
                                    </div>
                                  </li>
                                );
                              })}
                            </ul>
                          )}
                        </div>
                      </details>
                    );
                  })}
                  {sop.length > 0 && (
                    <section className="rounded-lg ring-1 ring-dashed ring-border p-4">
                      <div className="flex justify-between items-center mb-3">
                        <h3 className="text-sm font-semibold text-muted-foreground">Older shared record — not tied to one cleaner (needs review)</h3>
                        <span className="text-xs text-muted-foreground">{done} / {sop.length} complete</span>
                      </div>
                      <ul className="space-y-2.5">
                        {sop.map((s) => (
                          <li key={s.id} className="flex items-start gap-3">
                            <span className={`size-4 mt-0.5 rounded border-2 shrink-0 grid place-items-center ${s.completed ? "border-brand bg-brand" : "border-input"}`}>
                              {s.completed && <Check className="size-3 text-brand-foreground" strokeWidth={3} />}
                            </span>
                            <span className={`text-sm ${s.completed ? "text-muted-foreground line-through" : "text-foreground"}`}>{pick(s.label, (s as { label_uk?: string | null }).label_uk)}</span>
                          </li>
                        ))}
                      </ul>
                    </section>
                  )}
                </div>
              ) : (
                <>
                  <div id="sop-checklist" className="flex justify-between items-center mb-4 scroll-mt-4">
                    <h3 className="text-sm font-semibold">{t("SOP Checklist")}</h3>
                    <span className="text-xs text-muted-foreground">{done} / {sop.length} {t("complete")}</span>
                  </div>
                  {!sopLocked && sopLocksAt && sop.length > 0 && <p className="mb-3 text-xs text-muted-foreground">{t("You can update this checklist until")} {new Date(sopLocksAt).toLocaleTimeString(activeLocales(), { hour: "numeric", minute: "2-digit" })}.</p>}
                  {sopLocked && sop.length > 0 && <p className="mb-3 text-xs text-muted-foreground">{t("This checklist is saved as a record and can no longer be changed.")}</p>}
                  {sop.length === 0 ? (
                    <p className="text-sm text-muted-foreground">{t(sopState === "not_recorded" ? "No checklist was recorded for you on this cleaning." : "No checklist items for this service.")}</p>
                  ) : (
                    <ul className="space-y-3">
                      {sop.map((s) => (
                        <li key={s.id} className="flex items-start gap-3">
                          <button
                            onClick={() => onToggle(s.id, !s.completed)}
                            disabled={sopLocked}
                            aria-pressed={s.completed}
                            className={`disabled:cursor-not-allowed size-4 mt-0.5 rounded border-2 shrink-0 grid place-items-center transition-colors ${
                              s.completed ? "border-brand bg-brand" : "border-input hover:border-brand/50"
                            }`}
                          >
                            {s.completed && <Check className="size-3 text-brand-foreground" strokeWidth={3} />}
                          </button>
                          <span className={`text-sm ${s.completed ? "text-muted-foreground line-through" : "text-foreground"}`}>{pick(s.label, (s as { label_uk?: string | null }).label_uk)}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              )}
            </TabsContent>
            {inventory && inventory.length > 0 && (
              <TabsContent value="inventory" className="mt-4">
                <JobInventoryTab jobId={jobId} items={inventory} readOnly={job.status === "canceled"} />
              </TabsContent>
            )}
            <TabsContent value="photos" className="mt-4">
              {isReviewer && <AppointmentPhotoSync jobId={jobId} cleaners={job.assignees ?? []} />}
              {isReviewer && employeeId && !combinedPhotos ? (
                <section>
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold">{job.assignees?.find(a => a.id === employeeId)?.full_name ?? "Cleaner"} · Photos</h3>
                  </div>
                  <PhotosTab key={`${jobId}-${employeeId}`} jobId={jobId} employeeId={employeeId} cleanerName={job.assignees?.find(a => a.id === employeeId)?.full_name ?? "Cleaner"} readOnly showDownloadAll={false} exportContext={{ date: dayKeyTZ(job.scheduled_start, "America/Los_Angeles"), property: jobLocation(job).label ?? jobLocation(job).address ?? "Location-needs-review" }} />
                </section>
              ) : cleanerTabs ? (
                <div className="space-y-6">
                  {employeeId && <Button size="sm" variant="outline" onClick={() => setCombinedPhotos(false)}>Back to this cleaner’s photos</Button>}
                  {cleanerTabs.map((c) => (
                    <section key={c.employee_id}>
                      <h3 className="text-sm font-semibold mb-3">{c.name}</h3>
                      <PhotosTab key={`${jobId}-${c.employee_id}`} jobId={jobId} employeeId={c.employee_id} cleanerName={c.name} readOnly showDownloadAll={false} exportContext={{ date: dayKeyTZ(job.scheduled_start, "America/Los_Angeles"), property: jobLocation(job).label ?? jobLocation(job).address ?? "Location-needs-review" }} />
                    </section>
                  ))}
                  <section>
                    <h3 className="text-sm font-semibold mb-3">All appointment photos</h3>
                    <PhotosTab key={`${jobId}-combined`} jobId={jobId} allCleaners showDownloadAll={false} exportContext={{ date: dayKeyTZ(job.scheduled_start, "America/Los_Angeles"), property: jobLocation(job).label ?? jobLocation(job).address ?? "Location-needs-review" }} />
                  </section>
                </div>
              ) : (
                <PhotosTab key={`${jobId}-combined`} jobId={jobId} allCleaners={isReviewer} showDownloadAll={!isReviewer} cameraRequest={cameraRequest} onCameraConsumed={() => setCameraRequest(0)} exportContext={{ date: dayKeyTZ(job.scheduled_start, "America/Los_Angeles"), property: jobLocation(job).label ?? jobLocation(job).address ?? "Location-needs-review" }} />
              )}
            </TabsContent>
            <TabsContent value="gps" className="mt-4">
              <GpsTab jobId={jobId} />
            </TabsContent>
          </Tabs>
          <Dialog open={sopOpen} onOpenChange={setSopOpen}>
            <DialogContent className="w-[calc(100%-1rem)] max-w-4xl max-h-[92dvh] overflow-y-auto p-4 sm:p-6">
              <DialogHeader className="pr-8"><DialogTitle>{t("SOP")}</DialogTitle></DialogHeader>
          {job.client?.client_sop && job.client.client_sop.trim() && (
            <div className="bg-card p-5 rounded-xl ring-1 ring-black/5 space-y-2 border-l-4 border-brand">
              <h4 className="text-xs uppercase tracking-wider text-brand">{t("Property SOP")}</h4>
              
              <p className="text-base whitespace-pre-wrap">{job.client.client_sop}</p>
              {(() => {
                const confirmedAt = (job as { sop_confirmed_at?: string | null }).sop_confirmed_at;
                return (
                  <label className={`mt-3 flex items-start gap-3 rounded-lg p-3 ring-1 cursor-pointer ${confirmedAt ? "bg-brand/10 ring-brand/30" : "bg-clay-50 ring-border"}`}>
                    <input
                      type="checkbox"
                      className="mt-0.5 size-5 accent-[var(--color-brand)]"
                      checked={!!confirmedAt}
                      onChange={async (e) => {
                        try {
                          await confirmSop({ data: { job_id: job.id, confirmed: e.target.checked } });
                          qc.invalidateQueries({ queryKey: ["job", jobId] });
                          toast.success(t(e.target.checked ? "SOP confirmed" : "Confirmation removed"));
                        } catch (err) {
                          toast.error(err instanceof Error ? err.message : t("Could not save"));
                        }
                      }}
                    />
                    <span className="text-sm">
                      <span className="font-medium">{t("I followed this SOP")}</span>
                      <span className="block text-xs text-muted-foreground">
                        {confirmedAt ? `${t("Confirmed")} ${format(new Date(confirmedAt), "PP p", dateLocaleOpts())}` : t("Check this when every step is done.")}
                      </span>
                    </span>
                  </label>
                );
              })()}
            </div>
          )}
              <SopViewer serviceTypeId={job.service?.id ?? null} jobId={jobId} hasTextSop={!!job.client?.client_sop?.trim()} readableText={job.client?.client_sop ?? ""} />
              <DialogClose asChild><Button variant="outline">{t("Close SOP")}</Button></DialogClose>
            </DialogContent>
          </Dialog>
        </section>
        <aside className="contents md:block md:space-y-6">
          <div className="bg-card p-5 rounded-xl ring-1 ring-black/5 space-y-3">
            <h4 className="text-xs uppercase tracking-wider text-muted-foreground">{t("Client")}</h4>
            <div>
              <p className="text-sm font-medium">{[job.client?.first_name, job.client?.last_name].filter(Boolean).join(" ") || "—"}</p>
              {perms?.isOwner ? (
                <>
                  <p className="text-xs text-muted-foreground">{job.client?.email ?? "—"}</p>
                  <p className="text-xs text-muted-foreground">{job.client?.phone ?? "—"}</p>
                </>
              ) : (
                <p className="text-xs text-muted-foreground italic">{t("Contact info hidden — owners only")}</p>
              )}
            </div>
          </div>
          <div className="bg-card p-5 rounded-xl ring-1 ring-black/5 space-y-3 order-first md:order-none">
            <h4 className="text-xs uppercase tracking-wider text-muted-foreground">{t("Service address")}</h4>
            {jobLocation(job).address ? (
              <a
                href={directionsUrl(jobLocation(job).address ?? "")}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-start gap-2 text-sm text-brand hover:underline whitespace-pre-wrap"
              >
                <Navigation className="size-4 mt-0.5 shrink-0" />
                <span>{jobLocation(job).display}</span>
              </a>
            ) : (
              <p className="text-sm text-destructive">{t("Location needs review")}</p>
            )}
            {canMessageClient && job.client_id && <JobLocationEditor jobId={jobId} clientId={job.client_id} propertyId={job.property_id} recurring={!!job.recurrence_group_id} />}
          </div>
          <div className="bg-card p-5 rounded-xl ring-1 ring-black/5 space-y-2">
            <h4 className="text-xs uppercase tracking-wider text-muted-foreground">{t("Service")}</h4>
            <p className="text-sm font-medium">{job.service?.name ? t(job.service.name) : "—"}</p>
            {(() => {
              const mins =
                job.service?.default_duration_minutes ??
                Math.max(
                  0,
                  Math.round(
                    (new Date(job.scheduled_end).getTime() -
                      new Date(job.scheduled_start).getTime()) /
                      60000,
                  ),
                );
              const h = Math.floor(mins / 60);
              const m = mins % 60;
              const label = h ? `${h}${t("h")}${m ? ` ${m}${t("m")}` : ""}` : `${m}${t("m")}`;
              return (
                <p className="text-xs text-muted-foreground">{t("Expected duration")} · {label}</p>
              );
            })()}
          </div>
          {perms?.isOwner && (
            <ScheduleCard jobId={jobId} startISO={job.scheduled_start} endISO={job.scheduled_end} />
          )}
          <div className="bg-card p-5 rounded-xl ring-1 ring-black/5 space-y-3">
            <h4 className="text-xs uppercase tracking-wider text-muted-foreground">{t("Assignment")}</h4>
            {job.assignees && job.assignees.length ? (
              <ul className="space-y-1">{job.assignees.map((a: any) => (
                <li key={a.id} className="text-sm">
                  {a.full_name ?? "—"}
                  {a.scheduled_start && a.scheduled_end && (
                    <span className="text-muted-foreground"> · {fmtTimeTZ(a.scheduled_start, "America/Los_Angeles")}–{fmtTimeTZ(a.scheduled_end, "America/Los_Angeles")}</span>
                  )}
                </li>
              ))}</ul>
            ) : <p className="text-sm text-muted-foreground">{t("Unassigned")}</p>}
            {canMessageClient && <JobAssigneesEditor jobId={jobId} assignees={job.assignees ?? []} recurring={!!job.recurrence_group_id} />}
          </div>



          {(job as any).external_source === "turno" && (job as any).external_metadata && (
            <div className="bg-card p-5 rounded-xl ring-1 ring-black/5 space-y-2">
              <h4 className="text-xs uppercase tracking-wider text-muted-foreground">{t("Turno reservation")}</h4>
              <div className="text-xs text-muted-foreground font-mono">ID: {(job as any).external_id}</div>
              {(() => {
                const m = (job as any).external_metadata as {
                  guest_name?: string | null; property_name?: string | null;
                  checkin_at?: string | null; checkout_at?: string | null;
                };
                return (
                  <div className="text-sm space-y-1">
                    {m.guest_name && <div><span className="text-muted-foreground">{t("Guest:")}</span> {m.guest_name}</div>}
                    {m.property_name && <div><span className="text-muted-foreground">{t("Property:")}</span> {m.property_name}</div>}
                    {m.checkin_at && <div><span className="text-muted-foreground">{t("Check-in:")}</span> {format(new Date(m.checkin_at), "PPp", dateLocaleOpts())}</div>}
                    {m.checkout_at && <div><span className="text-muted-foreground">{t("Check-out:")}</span> {format(new Date(m.checkout_at), "PPp", dateLocaleOpts())}</div>}
                  </div>
                );
              })()}
            </div>
          )}
          <Link to="/jobs" className="block text-center text-sm text-muted-foreground hover:text-foreground">← {t("Back to queue")}</Link>
        </aside>
      </div>
    </>
  );
}

function PhotosTab(props: { jobId: string; cameraRequest?: number; onCameraConsumed?: () => void; employeeId?: string; cleanerName?: string; readOnly?: boolean; exportContext: PhotoExportContext; allCleaners?: boolean; showDownloadAll?: boolean }) {
  const [viewerId, setViewerId] = useState<string | null>(null);
  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((_event, session) => setViewerId(session?.user.id ?? null));
    return () => data.subscription.unsubscribe();
  }, []);
  if (!viewerId) return <p className="text-sm text-muted-foreground">Loading…</p>;
  return <ScopedPhotosTab key={`${viewerId}-${props.jobId}-${props.employeeId ?? (props.allCleaners ? "combined" : "own")}`} {...props} viewerId={viewerId} />;
}

function ScopedPhotosTab({ jobId, viewerId, employeeId, cleanerName, readOnly, exportContext, allCleaners = false, showDownloadAll = true, cameraRequest = 0, onCameraConsumed }: { jobId: string; cameraRequest?: number; onCameraConsumed?: () => void; viewerId: string; employeeId?: string; cleanerName?: string; readOnly?: boolean; exportContext: PhotoExportContext; allCleaners?: boolean; showDownloadAll?: boolean }) {
  const qc = useQueryClient();
  const listFn = useServerFn(listJobPhotos);
  const delFn = useServerFn(deleteJobPhoto);
  const [lightbox, setLightbox] = useState<JobPhotoRow | null>(null);
  const [shareOpen, setShareOpen] = useState(false);
  const [photoType, setPhotoType] = useState<PhotoType>("other");
  const t = useT();
  const cameraRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);
  const listKey = photoQueryKey(jobId, viewerId, employeeId, allCleaners);

  // Photos upload in the background, a couple at a time, so the camera never waits.
  // Each one is kept on the phone until it is safely stored; the app-wide sender
  // restores kept photos after a reopen and resends them when signal returns.
  const queue = jobPhotoQueue(viewerId, jobId);
  const jobFn = useServerFn(getJob);
  const { data: captureJob } = useQuery({ queryKey: ["job", jobId], queryFn: () => jobFn({data:{id:jobId}}) });
  const queued = useSyncExternalStore(queue.subscribe, queue.getItems, queue.getItems);
  const [online, setOnline] = useState(true);
  useEffect(() => {
    const back = () => setOnline(true);
    const gone = () => setOnline(false);
    setOnline(navigator.onLine !== false);
    window.addEventListener("online", back);
    window.addEventListener("offline", gone);
    return () => {
      window.removeEventListener("online", back);
      window.removeEventListener("offline", gone);
    };
  }, []);

  const addFiles = (files: FileList | null) => {
    if (!files?.length) return;
    const takenAt = new Date().toISOString();
    queue.add(Array.from(files).filter(f => !f.type || f.type.startsWith("image/")).map(file => ({
      id: crypto.randomUUID(), file, previewUrl: URL.createObjectURL(file), meta: { photo_type: photoType, taken_at: takenAt, assignment_id: captureJob?.capture_assignment_id, property_id: captureJob?.property_id },
    })));
  };
  // Continuous camera: one open camera, every shutter tap queues one photo.
  const [cameraOpen, setCameraOpen] = useState(false);
  const [sessionIds, setSessionIds] = useState<string[]>([]);
  useEffect(() => { if (cameraRequest > 0 && !readOnly) { setSessionIds([]); setCameraOpen(true); onCameraConsumed?.(); } }, [cameraRequest, readOnly, onCameraConsumed]);
  const captureOne = (file: File, type: PhotoType) => {
    const id = crypto.randomUUID();
    queue.add([{ id, file, previewUrl: null, meta: { photo_type: type, taken_at: new Date().toISOString(), assignment_id: captureJob?.capture_assignment_id, property_id: captureJob?.property_id } }]);
    setSessionIds((ids) => [...ids, id]);
  };
  const undoLast = async () => {
    const id = sessionIds[sessionIds.length - 1];
    if (!id) return;
    setSessionIds((ids) => ids.slice(0, -1));
    // Wait for an in-flight upload to finish, then remove it wherever it ended up.
    for (let i = 0; i < 120; i++) {
      const it = queue.getItems().find((x) => x.id === id);
      if (!it) return;
      if (it.status === "uploading") { await new Promise((r) => setTimeout(r, 500)); continue; }
      if (it.status === "saved" && it.savedId) {
        try { await delFn({ data: { id: it.savedId } }); } catch { toast.error(t("Failed")); return; }
        queue.pruneSaved(new Set([it.savedId]));
        void qc.invalidateQueries({ queryKey: ["job-photos", jobId] });
      } else {
        queue.remove(id);
      }
      toast.success(t("Photo removed"));
      return;
    }
  };
  const uploadingCount = queued.filter(i => i.status === "storing" || i.status === "waiting" || i.status === "uploading").length;
  useEffect(() => {
    if (!uploadingCount) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [uploadingCount]);

  const urlCache = useRef(new Map<string, { storage_path: string; url: string | null; thumb_url: string | null; at: number }>());
  const { data: photos = [], isLoading } = useQuery({
    queryKey: listKey,
    queryFn: async () => reuseSignedUrls(await listFn({ data: { job_id: jobId, employee_id: employeeId, all_cleaners: allCleaners } }), urlCache.current),
    refetchInterval: 30000,
  });
  useEffect(() => { queue.pruneSaved(new Set(photos.map(p => p.id))); }, [photos, queue]);
  const pendingTiles = queued.filter(i => i.status !== "saved" || !photos.some(p => p.id === i.savedId));
  const downloads = usePhotoDownloads(photos, exportContext, { cleanerName, allCleaners, showDownloadAll });
  useEffect(() => {
    const channel = supabase.channel(`photos-${jobId}-${viewerId}-${employeeId ?? "own"}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "job_photos", filter: `job_id=eq.${jobId}` }, () => {
        void qc.invalidateQueries({ queryKey: ["job-photos", jobId] }, { cancelRefetch: false });
      }).subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [qc, jobId, viewerId, employeeId]);
  useEffect(() => {
    if (lightbox && !photos.some(p => p.id === lightbox.id)) setLightbox(null);
  }, [photos, lightbox]);

  const onDelete = async (p: JobPhotoRow) => {
    if (!confirm(t("Delete this photo?"))) return;
    try {
      await delFn({ data: { id: p.id } });
      qc.invalidateQueries({ queryKey: ["job-photos", jobId] });
      toast.success(t("Deleted"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t("Failed"));
    }
  };

  const typeBadge: Record<string, string> = {
    before: "bg-blue-100 text-blue-800",
    after: "bg-green-100 text-green-800",
    other: "bg-clay-200 text-muted-foreground",
    damage: "bg-destructive/15 text-destructive",
  };

  const uploader = (
    <div className="mb-4 rounded-lg border border-border/60 bg-clay-100/50 p-3">
      <input
        ref={cameraRef}
        type="file"
        accept="image/*"
        capture="environment"
        multiple
        hidden
        onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }}
      />
      <input
        ref={galleryRef}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }}
      />
      <div className="flex gap-1 mb-2">
        {(["before", "after", "damage", "other"] as PhotoType[]).map((pt) => (
          <button
            key={pt}
            type="button"
            onClick={() => setPhotoType(pt)}
            className={`text-[11px] uppercase tracking-wider px-2.5 py-1 rounded font-medium ${
              photoType === pt
                ? "bg-brand text-brand-foreground"
                : "bg-clay-100 text-muted-foreground hover:text-foreground"
            }`}
          >
            {t(pt === "before" ? "Before" : pt === "after" ? "After" : pt === "damage" ? "Damage" : "Other")}
          </button>
        ))}
      </div>
      {cameraOpen && (
        <ContinuousCamera
          initialType={photoType}
          count={sessionIds.length}
          canUndo={sessionIds.length > 0}
          onCapture={captureOne}
          onUndo={() => void undoLast()}
          onDone={(type) => { setPhotoType(type); setCameraOpen(false); }}
          onFallback={() => { setCameraOpen(false); cameraRef.current?.click(); }}
        />
      )}
      <button
        type="button"
        onClick={() => galleryRef.current?.click()}
        className="w-full inline-flex items-center justify-center gap-2 border border-border text-sm font-medium rounded-lg px-3 py-2.5 hover:bg-clay-100"
      >
        <ImagePlus className="size-4" /> {t("From gallery")}
      </button>
      {uploadingCount > 0 && (
        <p className="mt-2 text-xs text-muted-foreground" role="status">
          {!online
            ? `${t("No signal")} · ${t("photos are kept on this phone")}`
            : `${t("Uploading")} ${uploadingCount} · ${t("you can keep taking photos")}`}
        </p>
      )}
      {pendingTiles.length > 0 && (
        <div className="mt-3 grid grid-cols-4 sm:grid-cols-6 gap-2">
          {pendingTiles.map((it) => (
            <div key={it.id} className="relative aspect-square rounded-md overflow-hidden bg-clay-200 ring-1 ring-border">
              <LocalPhotoThumb file={it.file} photoKey={it.id} className="w-full h-full object-cover" dimmed={it.status === "failed" ? "opacity-40" : "opacity-70"} />
              {it.status === "failed" ? (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 p-1">
                  <button type="button" onClick={() => queue.retry(it.id)} className="text-[10px] font-medium rounded bg-brand text-brand-foreground px-1.5 py-0.5">{t("Retry")}</button>
                  <button type="button" onClick={() => { if (window.confirm(t("Remove this photo from this phone? It has not been sent and cannot be recovered."))) queue.remove(it.id); }} className="text-[10px] rounded bg-background/90 text-foreground px-1.5 py-0.5">{t("Remove")}</button>
                </div>
              ) : (
                <span className="absolute bottom-0 inset-x-0 bg-background/85 text-foreground text-[9px] text-center py-0.5">
                  {it.status === "saved" ? t("Saved") : it.status === "uploading" ? t("Saving…") : t("Waiting")}
                </span>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );

  if (isLoading) return <p className="text-sm text-muted-foreground">{t("Loading…")}</p>;

  return (
    <>
      {!readOnly && uploader}
      {readOnly && photos.length > 0 && (
        <div className="mb-3">
          <Button variant="outline" size="sm" onClick={() => setShareOpen(true)}>
            <Link2 className="size-4 mr-1" /> Share Gallery
          </Button>
        </div>
      )}
      <PhotoShareDialog jobId={jobId} photos={photos} open={shareOpen} onClose={() => setShareOpen(false)} />
      {downloads.toolbar}
      {!photos.length && <p className="text-sm text-muted-foreground">{t("No photos yet.")}</p>}
      {(["before", "after", "damage", "other"] as PhotoType[]).map((group) => {
        const groupPhotos = photos.filter((p) => p.photo_type === group);
        if (!groupPhotos.length) return null;
        return (
      <section key={group} className="mb-6">
      <div className="flex items-center justify-between mb-2">
        <h3 className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
          {t(group === "before" ? "Before" : group === "after" ? "After" : group === "damage" ? "Damage" : "Other")} · {groupPhotos.length}
        </h3>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
        {groupPhotos.map((p) => (
          <div key={p.id} className="group relative rounded-lg overflow-hidden ring-1 ring-black/5 bg-clay-100">
            <button
              type="button"
              onClick={() => setLightbox(p)}
              className="block w-full aspect-square"
            >
              <ReliablePhoto url={p.thumb_url} fallback={p.url} alt={p.caption ?? ""} className="w-full h-full object-cover" onRefresh={() => { urlCache.current.delete(p.id); void qc.invalidateQueries({ queryKey: listKey }); }} />
            </button>
            <div className="p-2 space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="flex items-center gap-2 text-xs"><Checkbox aria-label={`Select photo ${p.id}`} checked={downloads.selected.has(p.id)} disabled={downloads.busy} onCheckedChange={() => downloads.toggle(p.id)} /> {t("Select")}</label>
                {downloads.singleButton(p)}
              </div>
              <div className="flex items-center justify-between gap-1">
                <span className={`text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded font-medium ${typeBadge[p.photo_type]}`}>
                  {t(p.photo_type === "before" ? "Before" : p.photo_type === "after" ? "After" : p.photo_type === "damage" ? "Damage" : "Other")}
                </span>
                <div className="flex gap-1">
                  {!readOnly && (
                    <button
                      onClick={() => onDelete(p)}
                      className="p-1 text-muted-foreground hover:text-destructive"
                      aria-label={t("Delete")}
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  )}
                </div>
              </div>
              {p.caption && <p className="text-xs text-muted-foreground truncate">{p.caption}</p>}
              <p className="text-[10px] text-muted-foreground">
                {p.uploader_name ?? "—"} · {format(new Date(p.uploaded_at), "MMM d, h:mma", dateLocaleOpts())}
              </p>
              {p.attribution_review_reason && <p className="text-xs text-destructive" title={p.attribution_review_reason}>{t("Uploader needs admin review")}</p>}
            </div>
          </div>
        ))}
      </div>
      </section>
        );
      })}
      <Dialog open={!!lightbox} onOpenChange={open => { if (!open) setLightbox(null); }}>
        <DialogContent className="max-w-4xl max-h-[92dvh] overflow-y-auto">
          <DialogHeader><DialogTitle>{t("Job photo")}</DialogTitle></DialogHeader>
          {lightbox?.url && <ReliablePhoto url={photos.find(p => p.id === lightbox.id)?.url ?? lightbox.url} alt={lightbox.caption ?? t("Job photo")} className="max-h-[65dvh] w-full object-contain" onRefresh={() => { urlCache.current.delete(lightbox.id); void qc.invalidateQueries({queryKey:listKey}); }} />}
          {lightbox?.caption && <p className="text-sm">{lightbox.caption}</p>}
          {lightbox && downloads.singleButton(lightbox)}
          <DialogClose asChild><Button variant="outline">{t("Close photo")}</Button></DialogClose>
        </DialogContent>
      </Dialog>
    </>
  );
}

function GpsTab({ jobId }: { jobId: string }) {
  const fetchGps = useServerFn(listJobGps);
  const t = useT();
  const { data: entries = [], isLoading } = useQuery({
    queryKey: ["job-gps", jobId],
    queryFn: () => fetchGps({ data: { job_id: jobId } }),
  });
  if (isLoading) return <p className="text-sm text-muted-foreground">{t("Loading…")}</p>;
  const withGps = entries.filter(
    (e) => e.clock_in_latitude !== null || e.clock_out_latitude !== null,
  );
  if (!withGps.length) {
    return (
      <p className="text-sm text-muted-foreground">
        {t("No GPS coordinates recorded. Enable \"Track employee GPS on clock-in\" in Business profile to start capturing location.")}
      </p>
    );
  }
  return <JobGpsMap entries={withGps} />;
}

/** Owner/manager: change the scheduled start and end times of a job. */
function ScheduleCard({ jobId, startISO, endISO }: { jobId: string; startISO: string; endISO: string }) {
  const qc = useQueryClient();
  const tz = useBusinessTz();
  const move = useServerFn(moveJob);
  const pad = (n: number) => String(n).padStart(2, "0");
  const s = hourMinuteTZ(startISO, tz);
  const e = hourMinuteTZ(endISO, tz);
  const [day, setDay] = useState(() => dayKeyTZ(startISO, tz));
  const [start, setStart] = useState(`${pad(s.hour)}:${pad(s.minute)}`);
  const [end, setEnd] = useState(`${pad(e.hour)}:${pad(e.minute)}`);
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setSaving(true);
    try {
      const startUTC = zonedToUTCISO(day, start, tz);
      let endUTC = zonedToUTCISO(day, end, tz);
      if (new Date(endUTC) <= new Date(startUTC)) {
        const next = new Date(new Date(`${day}T00:00:00Z`).getTime() + 86400000).toISOString().slice(0, 10);
        endUTC = zonedToUTCISO(next, end, tz);
      }
      await move({ data: { id: jobId, scheduled_start: startUTC, scheduled_end: endUTC } });
      toast.success("Times updated");
      qc.invalidateQueries({ queryKey: ["job", jobId] });
      qc.invalidateQueries({ queryKey: ["jobs"] });
      qc.invalidateQueries({ queryKey: ["my-jobs"] });
    } catch (err: any) {
      toast.error(err?.message ?? "Could not update times");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="bg-card p-5 rounded-xl ring-1 ring-black/5 space-y-3">
      <h4 className="text-xs uppercase tracking-wider text-muted-foreground">Schedule</h4>
      <input
        type="date"
        value={day}
        onChange={(ev) => setDay(ev.target.value)}
        className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm"
      />
      <div className="flex items-center gap-2">
        <input
          type="time"
          value={start}
          onChange={(ev) => setStart(ev.target.value)}
          className="flex-1 rounded-lg border border-input bg-background px-3 py-2 text-sm"
        />
        <span className="text-xs text-muted-foreground">to</span>
        <input
          type="time"
          value={end}
          onChange={(ev) => setEnd(ev.target.value)}
          className="flex-1 rounded-lg border border-input bg-background px-3 py-2 text-sm"
        />
      </div>
      <button
        onClick={save}
        disabled={saving}
        className="w-full text-sm font-medium bg-brand text-brand-foreground rounded-lg py-2 hover:opacity-90 disabled:opacity-50"
      >
        {saving ? "Saving…" : "Save times"}
      </button>
    </div>
  );
}
