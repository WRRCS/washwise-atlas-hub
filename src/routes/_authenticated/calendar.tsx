import { canSeeScheduleHours, scheduleFirstNames } from "@/lib/schedule-names";
import { cancelTextNote } from "@/lib/cancel-text";
import { useAskCancelText } from "@/components/cancel-text-ask";
import { jobLocation } from "@/lib/job-location";
import { ScheduleAppointmentDetails, scheduleColorText } from "@/components/schedule-appointment-details";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useMemo, useRef, useState } from "react";
import { PageHeader } from "@/components/app-shell";
import { EmployeeClockControls } from "@/components/employee-clock-controls";
import { SendClientScheduleButton } from "@/components/send-client-schedule-dialog";
import { listJobs, createJob, checkConflicts, moveJob, publishSchedule, listUnavailability, deleteJob, countPendingCancelNotices, duplicateJobToEmployee, closeJobs, setCleanerHours, moveCleanerToDay, changeJobClient, updateJobAssignees, type CleanerHoursResult } from "@/lib/jobs.functions";
import { shiftByDaysKeepTime, daysBetweenKeys } from "@/lib/schedule-publish";
import { scheduleChangeNote } from "@/lib/schedule-change";
import { withOwnHours, needsSplitChoice } from "@/lib/cleaner-hours";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { CheckCircle2 } from "lucide-react";
import { listClients, listServiceTypes, listEmployees, setClientColor } from "@/lib/entities.functions";
import { myPermissions } from "@/lib/team.functions";
import { newJobPriceCents } from "@/lib/property-pricing";
import { listClientProperties, upsertClientProperty, listScheduleLocations, type ScheduleLocation } from "@/lib/client-properties.functions";
import { schedulePropertyOptions, schedulePropertySelection, schedulePropertyValue } from "@/lib/schedule-property-options";
import { claimOpenShift, closeOpenSpot } from "@/lib/visits.functions";
import { canPickUp, isOpenShift, openSpotsLeft } from "@/lib/open-shifts";
import { startOfWeek, addDays, format, startOfDay, endOfDay, differenceInMinutes } from "date-fns";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { Plus, AlertTriangle, Send, Users, LayoutGrid, List as ListIcon, Check, ExternalLink, Clock, Trash2, Copy, ClipboardPaste, X, GripHorizontal } from "lucide-react";
import { toast } from "sonner";
import { useT, dateLocaleOpts } from "@/lib/i18n";
import { useBusinessTz } from "@/hooks/use-business-tz";
import { ScheduleAddTabs, TimeOffDialog } from "@/components/time-off-dialog";
import { listScheduleTimeOff, type ScheduleTimeOff } from "@/lib/time-off-schedule.functions";
import { timeOffCoversDay, timeOffReasonLabel, timeOffCategoryLabel } from "@/lib/time-off";
import { dayKeyTZ, fmtTimeTZ, fmtDateTZ, hourMinuteTZ, zonedToUTCISO } from "@/lib/tz";
import { ZoomPanSurface } from "@/components/zoom-pan-surface";
import { RecurrenceFields, defaultRecurrence, effectiveStartDate, recurrenceEndValue, type RecurrenceValue } from "@/components/recurrence-fields";
import { JobDetailView } from "./jobs.$jobId";
import { canOpenAppointment } from "@/lib/appointment-access";
import { PropertyTypeField } from "@/components/property-type-field";
import { ClientPicker } from "@/components/client-picker";
import { schedulableClients } from "@/lib/client-picker";
import { getScheduleTeamOrder, saveScheduleTeamOrder } from "@/lib/schedule-order.functions";
import { applyTeamOrder, moveTeamMember } from "@/lib/schedule-order";
import { selectedPropertyType, defaultServiceTypeId, serviceDefaultOverridden, type PropertyTypeDraft } from "@/lib/property-type";



export const Route = createFileRoute("/_authenticated/calendar")({
  head: () => ({ meta: [{ title: "Schedule | WRRCS" }, { name: "description", content: "View appointments and their selected service locations." }, { property: "og:title", content: "Schedule | WRRCS" }, { property: "og:description", content: "View appointments and their selected service locations." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" }] }),
  component: SchedulePage,
  errorComponent: ({ error }) => <div className="p-8 text-sm text-destructive">{(error as Error).message}</div>,
});

type View = "grid" | "list";

function initials(name: string | null | undefined) {
  if (!name) return "?";
  return name.split(/\s+/).map((p) => p[0]).filter(Boolean).slice(0, 2).join("").toUpperCase();
}

// Palette users can pick from per client (24 distinct variations)
const CHIP_PALETTE = [
  "#e11d48", "#f43f5e", "#be123c", "#f97316", "#f59e0b", "#eab308",
  "#22c55e", "#10b981", "#14b8a6", "#0ea5e9", "#0891b2",
  "#6366f1", "#7c3aed", "#8b5cf6", "#ec4899", "#64748b",
  "#65a30d", "#ca8a04", "#2563eb", "#4f46e5", "#7e22ce",
  "#db2777", "#475569", "#c2410c",
];
// Picker: 5 shades per color family, shown in a scrollable list
const PICKER_FAMILIES: { name: string; shades: string[] }[] = [
  { name: "Red", shades: ["#fca5a5", "#f87171", "#ef4444", "#dc2626", "#991b1b"] },
  { name: "Rose", shades: ["#fda4af", "#fb7185", "#f43f5e", "#e11d48", "#9f1239"] },
  { name: "Orange", shades: ["#fdba74", "#fb923c", "#f97316", "#ea580c", "#9a3412"] },
  { name: "Amber", shades: ["#fcd34d", "#fbbf24", "#f59e0b", "#d97706", "#92400e"] },
  { name: "Yellow", shades: ["#fde047", "#facc15", "#eab308", "#ca8a04", "#854d0e"] },
  { name: "Lime", shades: ["#bef264", "#a3e635", "#84cc16", "#65a30d", "#3f6212"] },
  { name: "Green", shades: ["#86efac", "#4ade80", "#22c55e", "#16a34a", "#166534"] },
  { name: "Teal", shades: ["#5eead4", "#2dd4bf", "#14b8a6", "#0d9488", "#115e59"] },
  { name: "Cyan", shades: ["#67e8f9", "#22d3ee", "#06b6d4", "#0891b2", "#155e75"] },
  { name: "Sky", shades: ["#7dd3fc", "#38bdf8", "#0ea5e9", "#0284c7", "#075985"] },
  { name: "Blue", shades: ["#93c5fd", "#60a5fa", "#3b82f6", "#2563eb", "#1e40af"] },
  { name: "Indigo", shades: ["#a5b4fc", "#818cf8", "#6366f1", "#4f46e5", "#3730a3"] },
  { name: "Purple", shades: ["#d8b4fe", "#c084fc", "#a855f7", "#9333ea", "#6b21a8"] },
  { name: "Pink", shades: ["#f9a8d4", "#f472b6", "#ec4899", "#db2777", "#9d174d"] },
  { name: "Brown", shades: ["#d6b89a", "#b08968", "#8b5e3c", "#6f4518", "#4a2c0f"] },
  { name: "Gray", shades: ["#cbd5e1", "#94a3b8", "#64748b", "#475569", "#1e293b"] },
];

function chipColor(seed: string | null | undefined) {
  const s = seed ?? "x";
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return CHIP_PALETTE[h % CHIP_PALETTE.length];
}



function SchedulePage() {
  const qc = useQueryClient();
  const tr = useT();
  const tz = useBusinessTz();
  const [anchor, setAnchor] = useState(() => startOfWeek(new Date(), { weekStartsOn: 1 }));
  const [view, setView] = useState<View>("grid");
  // Bumped by the Today button so the schedule scrolls to and highlights today.
  const [todayJump, setTodayJump] = useState(0);
  const [flashToday, setFlashToday] = useState(false);
  const handledTodayJump = useRef(0);
  const autoJumpedToToday = useRef(false);
  const [dialogSeed, setDialogSeed] = useState<{ date: Date; employeeId?: string; timeOff?: ScheduleTimeOff } | null>(null);

  const jobsFn = useServerFn(listJobs);
  const empFn = useServerFn(listEmployees);
  const unavFn = useServerFn(listUnavailability);
  const timeOffFn = useServerFn(listScheduleTimeOff);
  const moveFn = useServerFn(moveJob);
  const publishFn = useServerFn(publishSchedule);
  const setColorFn = useServerFn(setClientColor);
  const [colorEditId, setColorEditId] = useState<string | null>(null);
  const permsHeaderFn = useServerFn(myPermissions);
  const { data: headerPerms } = useQuery({ queryKey: ["my-permissions"], queryFn: () => permsHeaderFn() });
  const canManageSchedule = !!headerPerms?.isOwner;
  // Pay/earnings are never shown on the schedule; hours only.
  const canSeeWages = false;
  // Owners/managers see everyone's hours; employees only their own.
  const hoursViewer = { isOwnerOrManager: !!headerPerms?.isOwnerOrManager, userId: headerPerms?.userId };
  const seesAllHours = hoursViewer.isOwnerOrManager;
  // Employees get a narrow team column with first names so more of their shift fits on screen.
  const compactNames = !!headerPerms && !headerPerms.isOwnerOrManager;
  // Everyone sees the whole schedule; only their own appointments can be tapped open.
  const canOpen = (j: any, rowEmployeeId?: string) => canOpenAppointment({
    viewerId: headerPerms?.userId,
    isReviewer: !!headerPerms?.isOwnerOrManager,
    assigneeIds: (j.assignees ?? []).map((a: any) => a.id),
    assignedTo: j.assigned_to,
    rowEmployeeId,
  });

  const colorMut = useMutation({
    mutationFn: (v: { clientId: string; propertyId?: string | null; color: string | null }) =>
      setColorFn({ data: { id: v.clientId, property_id: v.propertyId ?? null, color: v.color } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["jobs"] });
      qc.invalidateQueries({ queryKey: ["clients"] });
      toast.success("Color saved");
    },
    onError: (e: any) => toast.error(e?.message ?? "Could not save color"),
  });

  const from = startOfDay(anchor).toISOString();
  const to = endOfDay(addDays(anchor, 6)).toISOString();

  const { data: jobs = [], isFetching: jobsFetching } = useQuery({ queryKey: ["jobs", "week", from, to], queryFn: () => jobsFn({ data: { from, to, hide_canceled: true } }) });
  const { data: pendingCancel = { count: 0 } } = useQuery({ queryKey: ["pending-cancel-notices", from, to], queryFn: () => countPendingCancelNotices({ data: { from, to } }) });
  const { data: employees = [] } = useQuery({ queryKey: ["employees"], queryFn: () => empFn({}) });
  const { data: unavailability = [] } = useQuery({ queryKey: ["unavail", from, to], queryFn: () => unavFn({ data: { from, to } }) });
  const { data: timeOffRows = [] } = useQuery({ queryKey: ["schedule-time-off", from, to], queryFn: () => timeOffFn({ data: { from, to } }) });

  const orderFn = useServerFn(getScheduleTeamOrder);
  const saveOrderFn = useServerFn(saveScheduleTeamOrder);
  const { data: teamOrder = [] } = useQuery({ queryKey: ["schedule-team-order"], queryFn: () => orderFn() });
  const cleaners = useMemo(
    () => applyTeamOrder(
      employees.filter((e: any) => e.is_active !== false && (e.role === "employee" || e.role === "manager" || e.role === "owner")),
      teamOrder,
    ),
    [employees, teamOrder],
  );
  const orderMut = useMutation({
    mutationFn: (ids: string[]) => saveOrderFn({ data: { employee_ids: ids } }),
    onMutate: async (ids) => {
      await qc.cancelQueries({ queryKey: ["schedule-team-order"] });
      const prev = qc.getQueryData<string[]>(["schedule-team-order"]);
      qc.setQueryData(["schedule-team-order"], ids);
      return { prev };
    },
    onError: (e: Error, _ids, ctx) => {
      qc.setQueryData(["schedule-team-order"], ctx?.prev ?? []);
      toast.error(e.message);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ["schedule-team-order"] }),
  });
  const [memberDrag, setMemberDrag] = useState<{ id: string; place: "before" | "after" } | null>(null);
  const memberDropPlace = (e: React.DragEvent): "before" | "after" => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    return e.clientY < r.top + r.height / 2 ? "before" : "after";
  };
  const onMemberDrop = (e: React.DragEvent, targetId: string) => {
    const movingId = e.dataTransfer.getData("application/x-atlas-member");
    setMemberDrag(null);
    if (!movingId || !canManageSchedule) return;
    e.preventDefault();
    e.stopPropagation();
    const next = moveTeamMember(cleaners.map((c: any) => c.id as string), movingId, targetId, memberDropPlace(e));
    if (next.join() !== cleaners.map((c: any) => c.id).join()) orderMut.mutate(next);
  };
  // Only one shift pop-up is open at a time; it can be dragged by its top bar.
  const [openShiftKey, setOpenShiftKey] = useState<string | null>(null);
  const [popOffset, setPopOffset] = useState({ x: 0, y: 0 });
  const popDrag = useRef<{ px: number; py: number; ox: number; oy: number } | null>(null);
  useEffect(() => { setPopOffset({ x: 0, y: 0 }); }, [openShiftKey]);

  const days = Array.from({ length: 7 }, (_, i) => addDays(anchor, i));
  // "Today" follows the business time zone, not the device clock.
  const todayKeyTZ = dayKeyTZ(new Date(), tz);

  // Opening Schedule on a phone should put the current day beside the names,
  // rather than leaving cleaners to scroll from Monday to find their shift.
  useEffect(() => {
    if (autoJumpedToToday.current || !window.matchMedia("(max-width: 767px)").matches) return;
    autoJumpedToToday.current = true;
    setAnchor(startOfWeek(new Date(`${dayKeyTZ(new Date(), tz)}T12:00:00`), { weekStartsOn: 1 }));
    setTodayJump((n) => n + 1);
  }, [tz]);

  useEffect(() => {
    if (todayJump === 0 || handledTodayJump.current === todayJump) return;
    const todayKey = dayKeyTZ(new Date(), tz);
    // In list view, wait until this week's appointments have loaded.
    if (view === "list" && jobsFetching) return;
    const frame = window.requestAnimationFrame(() => {
      const behavior: ScrollBehavior = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
      let target: HTMLElement | null = null;
      if (view === "grid") {
        target = document.querySelector<HTMLElement>("[data-schedule-today]");
        const scroller = target?.closest<HTMLElement>(".schedule-scroll");
        if (target && scroller) {
          const sticky = scroller.querySelector<HTMLElement>(".schedule-row > :first-child")?.offsetWidth ?? 0;
          const cellLeft = target.getBoundingClientRect().left - scroller.getBoundingClientRect().left + scroller.scrollLeft;
          scroller.scrollTo({ left: Math.max(0, cellLeft - sticky), behavior });
        }
      } else {
        const rows = Array.from(document.querySelectorAll<HTMLElement>("[data-schedule-day]"));
        target = rows.find((r) => (r.dataset.scheduleDay ?? "") >= todayKey) ?? null;
        target?.scrollIntoView({ block: "center", behavior });
      }
      handledTodayJump.current = todayJump;
      setFlashToday(true);
    });
    const timer = window.setTimeout(() => setFlashToday(false), 1800);
    return () => { window.cancelAnimationFrame(frame); window.clearTimeout(timer); };
  }, [todayJump, view, jobs, jobsFetching, anchor, tz]);

  const moveMut = useMutation({
    mutationFn: (v: { id: string; start: Date; end: Date }) =>
      moveFn({ data: { id: v.id, scheduled_start: v.start.toISOString(), scheduled_end: v.end.toISOString() } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["jobs"] });
      toast.success("Shift moved");
    },
    onError: (e: any) => toast.error(e?.message ?? "Move failed"),
  });

  // A cleaner's hours went outside the cleaning, so its overall (client-facing) time grew.
  const [grownAlert, setGrownAlert] = useState<{ cleaner: string; result: CleanerHoursResult } | null>(null);
  // Moving one of several cleaners to another day: ask whether it's a separate invoice.
  const [splitAsk, setSplitAsk] = useState<{ jobId: string; employeeId: string; cleaner: string; start: Date; end: Date } | null>(null);
  const hoursFn = useServerFn(setCleanerHours);
  const hoursMut = useMutation({
    mutationFn: (v: { jobId: string; employeeId: string; cleaner: string; start: Date; end: Date }) =>
      hoursFn({ data: { job_id: v.jobId, employee_id: v.employeeId, scheduled_start: v.start.toISOString(), scheduled_end: v.end.toISOString() } }),
    onSuccess: (r, v) => {
      qc.invalidateQueries({ queryKey: ["jobs"] });
      toast.success(r.single ? "Shift moved" : `${v.cleaner}'s hours saved — everyone else stays the same`);
      if (r.grew) setGrownAlert({ cleaner: v.cleaner, result: r });
    },
    onError: (e: any) => toast.error(e?.message ?? "Could not save hours"),
  });
  const splitFn = useServerFn(moveCleanerToDay);
  const splitMut = useMutation({
    mutationFn: (v: { jobId: string; employeeId: string; cleaner: string; start: Date; end: Date; invoice: "same" | "separate" }) =>
      splitFn({ data: { job_id: v.jobId, employee_id: v.employeeId, scheduled_start: v.start.toISOString(), scheduled_end: v.end.toISOString(), invoice: v.invoice } }),
    onSuccess: (r, v) => {
      qc.invalidateQueries({ queryKey: ["jobs"] });
      setSplitAsk(null);
      toast.success(v.invoice === "same"
        ? `${v.cleaner} moved — still one cleaning and one invoice`
        : r.result === "separate" && r.placed.result === "added"
          ? `${v.cleaner} moved and joined that day's cleaning for ${r.placed.client}`
          : `${v.cleaner} moved to a separate cleaning with its own invoice`);
      if (r.cleaning?.grew) setGrownAlert({ cleaner: v.cleaner, result: r.cleaning });
    },
    onError: (e: any) => toast.error(e?.message ?? "Could not move cleaner"),
  });
  /** Change one cleaner's hours; a different day on a shared cleaning asks about the invoice first. */
  const changeCleanerHours = (j: any, employeeId: string, cleaner: string, start: Date, end: Date) => {
    if (needsSplitChoice(j.assignees?.length ?? 0, dayKeyTZ(withOwnHours(j, employeeId).scheduled_start, tz), dayKeyTZ(start, tz))) {
      setSplitAsk({ jobId: j.id, employeeId, cleaner, start, end });
      return;
    }
    hoursMut.mutate({ jobId: j.id, employeeId, cleaner, start, end });
  };

  // Pop-up quick edits: who works the shift, which client it's for, and which day.
  const fullJob = (j: any) => (jobs as any[]).find((x) => x.id === j.id) ?? j;
  const cleanerName = (id: string) => employees.find((c: any) => c.id === id)?.full_name ?? "This cleaner";
  const locationsFn = useServerFn(listScheduleLocations);
  const { data: locations = [], isSuccess: locationsLoaded } = useQuery({ queryKey: ["schedule-locations"], queryFn: () => locationsFn(), enabled: canManageSchedule });
  const assigneesFn = useServerFn(updateJobAssignees);
  const swapMut = useMutation({
    mutationFn: async (v: { job: any; fromId: string; toId: string }) => {
      const ids = (v.job.assignees ?? []).map((a: any) => (a.id === v.fromId ? v.toId : a.id));
      await assigneesFn({ data: { id: v.job.id, employee_ids: ids, scope: "this" } });
      // The new cleaner keeps the hours the old one had on a shared cleaning.
      const link = (v.job.assignees ?? []).find((a: any) => a.id === v.fromId);
      if (link?.scheduled_start && link?.scheduled_end) {
        await hoursFn({ data: { job_id: v.job.id, employee_id: v.toId, scheduled_start: link.scheduled_start, scheduled_end: link.scheduled_end } });
      }
    },
    onSuccess: (_r, v) => {
      qc.invalidateQueries({ queryKey: ["jobs"] });
      setOpenShiftKey(null);
      toast.success(`${cleanerName(v.toId)} now has this shift instead of ${cleanerName(v.fromId)}`);
    },
    onError: (e: any) => toast.error(e?.message ?? "Could not change the cleaner"),
  });
  const clientFn = useServerFn(changeJobClient);
  const clientMut = useMutation({
    mutationFn: (v: { jobId: string; employeeId: string; clientId: string; propertyId: string; scope: "all" | "this" }) =>
      clientFn({ data: { id: v.jobId, employee_id: v.employeeId, client_id: v.clientId, property_id: v.propertyId, scope: v.scope } }),
    onSuccess: (r, v) => {
      qc.invalidateQueries({ queryKey: ["jobs"] });
      setOpenShiftKey(null);
      if (r.result === "unchanged") return;
      toast.success(r.result === "this"
        ? `${cleanerName(v.employeeId)} moved to ${r.client}${r.placed?.result === "added" ? " — joined that cleaning" : ""}`
        : `Cleaning changed to ${r.client}`);
    },
    onError: (e: any) => toast.error(e?.message ?? "Could not change the client"),
  });
  // Shared cleaning: ask whether a client or day change is for everyone on it or just this cleaner.
  const [scopeAsk, setScopeAsk] = useState<{ title: string; cleaner: string; others: string; run: (scope: "all" | "this") => void } | null>(null);
  const withScope = (j: any, employeeId: string, title: string, run: (scope: "all" | "this") => void) => {
    const job = fullJob(j);
    const team = (job.assignees ?? []) as any[];
    if (team.length <= 1) { run("all"); return; }
    setOpenShiftKey(null);
    const first = (id: string) => firstNames.get(id) ?? cleanerName(id);
    setScopeAsk({ title, cleaner: first(employeeId), others: team.map((a) => first(a.id)).join(", "), run });
  };
  const changeDay = (j: any, employeeId: string, targetKey: string) => {
    const job = fullJob(j);
    const own = withOwnHours(job, employeeId);
    const delta = daysBetweenKeys(dayKeyTZ(own.scheduled_start, tz), targetKey);
    if (!delta) return;
    withScope(job, employeeId, `Move to ${format(new Date(`${targetKey}T12:00:00`), "EEEE, MMM d")}?`, (scope) => {
      setOpenShiftKey(null);
      if (scope === "all") {
        const { start, end } = shiftByDaysKeepTime(job.scheduled_start, job.scheduled_end, delta, tz);
        moveMut.mutate({ id: job.id, start, end });
      } else {
        const { start, end } = shiftByDaysKeepTime(own.scheduled_start, own.scheduled_end, delta, tz);
        changeCleanerHours(job, employeeId, cleanerName(employeeId), start, end);
      }
    });
  };
  const changeClient = (j: any, employeeId: string, value: string) => {
    const [clientId, propertyId] = value.split("|");
    if (!clientId || !propertyId) return;
    const loc = (locations as any[]).find((l) => l.property_id === propertyId);
    withScope(j, employeeId, `Change to ${loc?.client_name ?? "this client"}?`, (scope) =>
      clientMut.mutate({ jobId: j.id, employeeId, clientId, propertyId, scope }));
  };

  const dupFn = useServerFn(duplicateJobToEmployee);
  const dupMut = useMutation({
    mutationFn: (v: { id: string; employeeId: string; start: Date; end: Date; mode?: "auto" | "new" }) =>
      dupFn({ data: { id: v.id, employee_id: v.employeeId, scheduled_start: v.start.toISOString(), scheduled_end: v.end.toISOString(), mode: v.mode ?? "auto" } }),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ["jobs"] });
      const when = format(new Date(r.start), "EEE, MMM d");
      if (r.result === "already") toast.info(`${r.cleaner} is already on this job`);
      else if (r.result === "added") toast.success(`Added ${r.cleaner} to ${r.client} — ${when}`);
      else toast.success(`New job created for ${r.cleaner} — ${r.client}, ${when}`);
      if (r.result === "added" && r.cleaning?.grew) setGrownAlert({ cleaner: r.cleaner, result: r.cleaning });
    },
    onError: (e: any) => toast.error(e?.message ?? "Copy failed"),
  });

  const claimFn = useServerFn(claimOpenShift);
  const claimMut = useMutation({
    mutationFn: (v: { job_id: string; employee_id?: string }) => claimFn({ data: v }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["jobs"] });
      toast.success(tr("Shift assigned"));
    },
    onError: (e: any) => toast.error(e?.message ?? tr("Could not assign shift")),
  });

  const closeSpotFn = useServerFn(closeOpenSpot);
  const closeSpotMut = useMutation({
    mutationFn: (jobId: string) => closeSpotFn({ data: { job_id: jobId } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["jobs"] });
      toast.success(tr("Open spot removed"));
    },
    onError: (e: any) => toast.error(e?.message ?? tr("Could not remove open spot")),
  });

  const openByDay = useMemo(() => {
    const m = new Map<string, any[]>();
    for (const j of jobs as any[]) {
      if (!isOpenShift(j)) continue;
      const k = dayKeyTZ(j.scheduled_start, tz);
      if (!m.has(k)) m.set(k, []);
      m.get(k)!.push(j);
    }
    return m;
  }, [jobs, tz]);

  const deleteFn = useServerFn(deleteJob);
  const { ask: askCancelText, dialog: cancelTextDialog } = useAskCancelText();
  const deleteMut = useMutation({
    mutationFn: (v: { id: string; employeeId?: string; notifyOnPublish?: boolean }) =>
      deleteFn({ data: { id: v.id, employee_id: v.employeeId, notify_on_publish: v.notifyOnPublish } }),
    onSuccess: (r: any) => {
      qc.invalidateQueries({ queryKey: ["jobs"] });
      qc.invalidateQueries({ queryKey: ["pending-cancel-notices"] });
      const description = r?.cancelPending ? "The cancellation text will be sent when you publish this week's schedule." : undefined;
      toast.success(r?.unassigned ? "Removed from this team member" : "Shift deleted", description ? { description } : undefined);
    },
    onError: (e: any) => toast.error(e?.message ?? "Delete failed"),
  });

  const closeFn = useServerFn(closeJobs);
  const closeMut = useMutation({
    mutationFn: (ids: string[]) => closeFn({ data: { ids } }),
    onSuccess: (r: any) => {
      qc.invalidateQueries({ queryKey: ["jobs"] });
      qc.invalidateQueries({ queryKey: ["invoices"] });
      toast.success(r.closed ? `Closed ${r.closed} job${r.closed === 1 ? "" : "s"} — draft invoice${r.closed === 1 ? "" : "s"} created` : "Nothing to close");
    },
    onError: (e: any) => toast.error(e?.message ?? "Could not close job"),
  });

  const [publishOpen, setPublishOpen] = useState(false);
  const [pubNotify, setPubNotify] = useState<"everyone" | "impacted" | "none">("impacted");
  const publishMut = useMutation({
    mutationFn: (o: { notify: "everyone" | "impacted" | "none"; client_channel: "none" | "email" | "sms" }) =>
      publishFn({ data: { from, to, ...o } }),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ["jobs"] });
      qc.invalidateQueries({ queryKey: ["pending-cancel-notices"] });
      setPublishOpen(false);
      toast.success(r.count
        ? `Published ${r.count} shift${r.count === 1 ? "" : "s"}${r.drafts ? ` · ${r.drafts} client message draft${r.drafts === 1 ? "" : "s"} ready to review` : ""}`
        : r.cancelCount ? "Cancellation notices processed" : "Nothing new to publish");
      const note = scheduleChangeNote(r.notice);
      if (note) toast.message("SCHEDULE CHANGE messages", { description: note, duration: 15000 });
      const cancelNote = cancelTextNote(r.cancelText);
      if (cancelNote) toast.message("Cancellation texts", { description: cancelNote, duration: 15000 });
    },
  });

  // Build lookup: for each employee, jobs on each day
  const jobsByEmpDay = useMemo(() => {
    const m = new Map<string, Map<string, any[]>>();
    for (const j of jobs) {
      for (const a of j.assignees) {
        // Each cleaner's block shows their own hours on a shared cleaning.
        const own = withOwnHours(j, a.id);
        const dayKey = dayKeyTZ(own.scheduled_start, tz);
        if (!m.has(a.id)) m.set(a.id, new Map());
        const dm = m.get(a.id)!;
        if (!dm.has(dayKey)) dm.set(dayKey, []);
        dm.get(dayKey)!.push(own);
      }
    }
    return m;
  }, [jobs, tz]);

  // Archived people are never offered as cleaners, but any week where they
  // still have cleanings (their past work) keeps their row so history stays visible.
  const scheduleRows = useMemo(() => {
    const activeIds = new Set(cleaners.map((c: any) => c.id));
    const archivedWithWork = employees.filter((e: any) => !activeIds.has(e.id) && jobsByEmpDay.has(e.id));
    return [...cleaners, ...archivedWithWork];
  }, [cleaners, employees, jobsByEmpDay]);
  const isArchivedRow = (id: string) => !cleaners.some((c: any) => c.id === id);
  const firstNames = useMemo(() => scheduleFirstNames(scheduleRows), [scheduleRows]);

  const unavByEmpDay = useMemo(() => {
    const m = new Map<string, Map<string, any[]>>();
    for (const u of unavailability) {
      const dayKey = dayKeyTZ(u.starts_at, tz);
      if (!m.has(u.employee_id)) m.set(u.employee_id, new Map());
      const dm = m.get(u.employee_id)!;
      if (!dm.has(dayKey)) dm.set(dayKey, []);
      dm.get(dayKey)!.push(u);
    }
    return m;
  }, [unavailability, tz]);

  // Time off appears on every day it covers (whole days) or its one day (part days).
  const timeOffByEmpDay = useMemo(() => {
    const m = new Map<string, Map<string, ScheduleTimeOff[]>>();
    for (const t of timeOffRows) {
      for (const d of days) {
        const dayKey = format(d, "yyyy-MM-dd");
        if (!timeOffCoversDay(t, dayKey)) continue;
        if (!m.has(t.employee_id)) m.set(t.employee_id, new Map());
        const dm = m.get(t.employee_id)!;
        if (!dm.has(dayKey)) dm.set(dayKey, []);
        dm.get(dayKey)!.push(t);
      }
    }
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timeOffRows, anchor]);

  // Wages / hours per day, per employee (aggregate)
  const dailyTotals = useMemo(() => {
    return days.map((d) => {
      const dayKey = format(d, "yyyy-MM-dd");
      let hours = 0;
      let wages = 0;
      for (const emp of scheduleRows) {
        const rate = (emp.hourly_rate_cents ?? 0) / 100;
        const list = jobsByEmpDay.get(emp.id)?.get(dayKey) ?? [];
        for (const j of list) {
          const mins = differenceInMinutes(new Date(j.scheduled_end), new Date(j.scheduled_start));
          hours += mins / 60;
          wages += (mins / 60) * rate;
        }
      }
      return { dayKey, hours, wages };
    });
  }, [days, scheduleRows, jobsByEmpDay]);

  const weekTotals = useMemo(
    () =>
      dailyTotals.reduce((acc, d) => ({ hours: acc.hours + d.hours, wages: acc.wages + d.wages }), { hours: 0, wages: 0 }),
    [dailyTotals],
  );

  const empWeekTotals = useMemo(() => {
    const m = new Map<string, { hours: number; wages: number }>();
    for (const emp of scheduleRows) {
      const rate = (emp.hourly_rate_cents ?? 0) / 100;
      let hours = 0;
      const dm = jobsByEmpDay.get(emp.id);
      if (dm) for (const list of dm.values()) for (const j of list) hours += differenceInMinutes(new Date(j.scheduled_end), new Date(j.scheduled_start)) / 60;
      m.set(emp.id, { hours, wages: hours * rate });
    }
    return m;
  }, [scheduleRows, jobsByEmpDay]);

  const draftCount = jobs.filter((j: any) => !j.published_at).length;
  const pendingCancelCount = pendingCancel.count;
  const publishCount = draftCount + pendingCancelCount;
  const pastOpenIds = jobs
    .filter((j: any) => (j.status === "scheduled" || j.status === "in_progress") && new Date(j.scheduled_end).getTime() < Date.now())
    .map((j: any) => j.id as string);

  const [copiedShift, setCopiedShift] = useState<{ id: string; startISO: string; endISO: string; label: string; mode: "auto" | "new" } | null>(null);
  const [openJob, setOpenJob] = useState<{ jobId: string; employeeId?: string } | null>(null);

  const pasteShift = (employeeId: string, day: Date) => {
    if (!copiedShift || !canManageSchedule) return;
    const oldStart = new Date(copiedShift.startISO);
    const oldEnd = new Date(copiedShift.endISO);
    const dayKey = format(day, "yyyy-MM-dd");
    const { hour, minute } = hourMinuteTZ(oldStart, tz);
    const newStart = new Date(
      zonedToUTCISO(dayKey, `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`, tz),
    );
    const newEnd = new Date(newStart.getTime() + (oldEnd.getTime() - oldStart.getTime()));
    dupMut.mutate({ id: copiedShift.id, employeeId, start: newStart, end: newEnd, mode: copiedShift.mode });
  };

  const onDropOnCell = (e: React.DragEvent, employeeId: string, day: Date) => {
    e.preventDefault();
    const data = e.dataTransfer.getData("application/x-atlas-shift");
    if (!data) return;
    const { id, srcDayKey, srcEmpId, startISO, endISO, open } = JSON.parse(data);
    const dayKey = format(day, "yyyy-MM-dd");
    if (open) {
      if (!canManageSchedule) return;
      const dropped = (jobs as any[]).find((x) => x.id === id);
      const shared = (dropped?.assignees?.length ?? 0) > 0;
      claimMut.mutate({ job_id: id, employee_id: employeeId }, {
        onSuccess: () => {
          // Filling an open spot never moves the cleaning for the people already on it.
          if (dayKey === srcDayKey || shared) return;
          const s = new Date(startISO), en = new Date(endISO);
          const { hour, minute } = hourMinuteTZ(s, tz);
          const ns = new Date(zonedToUTCISO(dayKey, `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`, tz));
          moveMut.mutate({ id, start: ns, end: new Date(ns.getTime() + (en.getTime() - s.getTime())) });
        },
      });
      return;
    }
    const sameEmp = !srcEmpId || srcEmpId === employeeId;
    if (dayKey === srcDayKey && sameEmp) return; // no-op
    // preserve time-of-day; only date changes
    const oldStart = new Date(startISO);
    const oldEnd = new Date(endISO);
    const { hour, minute } = hourMinuteTZ(oldStart, tz);
    const newStart = new Date(
      zonedToUTCISO(dayKey, `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`, tz),
    );
    const newEnd = new Date(newStart.getTime() + (oldEnd.getTime() - oldStart.getTime()));
    if (!canManageSchedule) return;
    if (sameEmp) {
      const job = (jobs as any[]).find((x) => x.id === id);
      const cleaner = cleaners.find((c: any) => c.id === employeeId)?.full_name ?? "This cleaner";
      // Only this cleaner moves; a shared cleaning asks whether the new day is a separate invoice.
      if (job && srcEmpId && (job.assignees?.length ?? 0) > 1) changeCleanerHours(job, employeeId, cleaner, newStart, newEnd);
      else moveMut.mutate({ id, start: newStart, end: newEnd });
    } else {
      dupMut.mutate({ id, employeeId, start: newStart, end: newEnd });
    }
  };

  return (
    <>
      {cancelTextDialog}
      <PageHeader
        dense
        title={tr("Schedule")}
        subtitleClassName="font-bold text-foreground"
        subtitle={`${format(anchor, dateLocaleOpts() ? "d MMM" : "MMM d", dateLocaleOpts())} — ${format(addDays(anchor, 6), dateLocaleOpts() ? "d MMM yyyy" : "MMM d, yyyy", dateLocaleOpts())}`}
        action={
          <div className="flex flex-wrap gap-2 items-center">
            <div className="inline-flex rounded-lg border border-border/60 p-0.5 bg-clay-100">
              <button onClick={() => setView("grid")} className={`px-2.5 py-1 text-xs rounded flex items-center gap-1 ${view === "grid" ? "bg-background shadow-sm font-medium" : "text-muted-foreground"}`}>
                <LayoutGrid className="size-3.5" /> {tr("Week grid")}
              </button>
              <button onClick={() => setView("list")} className={`px-2.5 py-1 text-xs rounded flex items-center gap-1 ${view === "list" ? "bg-background shadow-sm font-medium" : "text-muted-foreground"}`}>
                <ListIcon className="size-3.5" /> {tr("List")}
              </button>
            </div>
            <Button variant="outline" size="sm" onClick={() => setAnchor(addDays(anchor, -7))}>←</Button>
            <Button variant="outline" size="sm" onClick={() => { setAnchor(startOfWeek(new Date(`${dayKeyTZ(new Date(), tz)}T12:00:00`), { weekStartsOn: 1 })); setTodayJump((n) => n + 1); }}>{tr("Today")}</Button>
            <Button variant="outline" size="sm" onClick={() => setAnchor(addDays(anchor, 7))}>→</Button>
            {canManageSchedule ? (
              <>
                {pastOpenIds.length > 0 && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={closeMut.isPending}
                    onClick={() => {
                      if (window.confirm(`Close ${pastOpenIds.length} past job${pastOpenIds.length === 1 ? "" : "s"} this week that were never marked complete, and create their invoices?`))
                        closeMut.mutate(pastOpenIds);
                    }}
                  >
                    <CheckCircle2 className="size-3.5 mr-1" /> Close past jobs ({pastOpenIds.length})
                  </Button>
                )}
                <Button
                  size="sm"
                  variant={publishCount ? "default" : "outline"}
                  onClick={() => setPublishOpen(true)}
                  disabled={publishMut.isPending || !publishCount}
                  className={publishCount ? "bg-brand text-brand-foreground hover:opacity-90" : ""}
                >
                  <Send className="size-3.5 mr-1" />
                  {publishCount ? `Publish (${publishCount})` : "Published"}
                </Button>
                <Dialog open={publishOpen} onOpenChange={setPublishOpen}>
                  <DialogContent>
                    <DialogHeader><DialogTitle>Publish schedule</DialogTitle></DialogHeader>
                    <div className="space-y-4 text-sm">
                      <p className="text-xs text-muted-foreground">Publishing only tells your team. Clients are never notified — use Send schedule to clients when you're ready.</p>
                      {pendingCancelCount > 0 && (
                        <p className="rounded-md bg-muted p-3 text-xs">
                          {pendingCancelCount} cancellation notice{pendingCancelCount === 1 ? " is" : "s are"} waiting. The affected cleaners will be texted only when you publish; no cancellation text has been sent yet.
                        </p>
                      )}
                      <div className="space-y-2">
                        <Label>Send a "SCHEDULE CHANGE" email and text to</Label>
                        {([["impacted","Only people on these shifts"],["everyone","Everyone on the team"],["none","No one"]] as const).map(([v,l]) => (
                          <label key={v} className="flex items-center gap-2 cursor-pointer">
                            <input type="radio" name="pubNotify" checked={pubNotify === v} onChange={() => setPubNotify(v)} /> {l}
                          </label>
                        ))}
                        <p className="text-xs text-muted-foreground">Each person gets one email, one text and a phone alert. Text messages are billed by your texting service.</p>
                        {pendingCancelCount > 0 && <p className="text-xs text-muted-foreground">Choosing No one leaves the waiting cancellation texts unsent.</p>}
                      </div>
                    </div>
                    <DialogFooter>
                      <Button variant="outline" onClick={() => setPublishOpen(false)}>Cancel</Button>
                      <Button className="bg-brand text-brand-foreground hover:opacity-90" disabled={publishMut.isPending}
                        onClick={() => publishMut.mutate({ notify: pubNotify, client_channel: "none" })}>
                        Publish
                      </Button>
                    </DialogFooter>
                  </DialogContent>
                </Dialog>
                <SendClientScheduleButton from={from} to={to} weekLabel={`${format(anchor, "MMM d")} – ${format(addDays(anchor, 6), "MMM d")}`} />
                <Button size="sm" className="bg-brand text-brand-foreground hover:opacity-90" onClick={() => setDialogSeed({ date: new Date() })}>
                  <Plus className="size-4" /> New Job
                </Button>
              </>
            ) : (
              <Button asChild size="sm" className="bg-brand text-brand-foreground hover:opacity-90">
                <Link to="/my-jobs">
                  <Clock className="size-4" /> {tr("Clock in")}
                </Link>
              </Button>
            )}
          </div>
        }
      />

      {headerPerms && !headerPerms.isOwnerOrManager && !openJob && (
        <div className="px-4 pt-4 md:px-6">
          <EmployeeClockControls endOfDayOnly />
        </div>
      )}

      {!canManageSchedule && headerPerms && !jobsFetching && jobs.length === 0 && addDays(anchor, 7).getTime() > Date.now() && (
        <div className="mx-4 md:mx-6 mt-4 rounded-md border border-border/60 bg-clay-50 px-3 py-2 text-sm text-muted-foreground">
          {tr("This week's schedule hasn't been published yet.")}
        </div>
      )}
      {view === "grid" ? (
        <div className="w-full px-2 md:px-3 py-2">
          <ZoomPanSurface scrollClassName={`schedule-scroll ${compactNames ? "schedule-compact-names" : ""}`}>
            {/* Header row */}
            <div className="schedule-row schedule-head grid w-full">
              <div className="sticky left-0 z-20 px-2 py-1.5 text-sm font-semibold text-muted-foreground border-b border-border/60 bg-clay-50 flex items-center gap-1.5">

                <Users className="size-4 shrink-0" /> {compactNames ? <span className="truncate">{cleaners.length}</span> : <span className="text-xs whitespace-nowrap truncate">{tr("Team members")} ({cleaners.length})</span>}
              </div>
              {days.map((d) => {
                const today = format(d, "yyyy-MM-dd") === todayKeyTZ;
                return (
                  <div key={d.toISOString()} data-schedule-today={today ? "" : undefined} aria-current={today ? "date" : undefined} className={`min-w-0 px-1 py-1.5 flex items-baseline justify-center gap-1.5 border-b border-l border-border/60 transition-shadow ${today ? "bg-brand/5" : "bg-clay-50"} ${today && flashToday ? "ring-2 ring-inset ring-brand" : ""}`}>
                    <span className={`text-[11px] uppercase ${today ? "text-brand font-semibold" : "text-muted-foreground"}`}>{format(d, "EEE", dateLocaleOpts())}</span>
                    <span className={`text-base font-semibold leading-none ${today ? "text-brand" : ""}`}>{format(d, "d")}</span>
                  </div>
                );
              })}
            </div>

            {/* Open shifts row — jobs nobody is assigned to yet */}
            <div className="schedule-row grid w-full border-t border-border/60 bg-accent/10">
              <div className="sticky left-0 z-10 min-w-0 px-2 py-1 flex items-center gap-1.5 bg-clay-50 border-r border-border/60">
                {!compactNames && <div className="size-7 rounded-full bg-accent/30 grid place-items-center shrink-0"><Clock className="size-3.5" /></div>}
                <div className="min-w-0">
                  <p className="schedule-employee font-medium text-sm break-words">{tr("Open shifts")}</p>
                  {!compactNames && <p className="text-xs text-muted-foreground truncate">{tr(canManageSchedule ? "Drag onto a person" : "Tap to pick up")}</p>}
                </div>
              </div>
              {days.map((d) => {
                const dayKey = format(d, "yyyy-MM-dd");
                const open = openByDay.get(dayKey) ?? [];
                return (
                  <div key={dayKey} className="min-w-0 border-l border-border/60 p-1 space-y-1 min-h-[36px]">
                    {open.map((j: any) => (
                      <div
                        key={j.id}
                        draggable={canManageSchedule}
                        onDragStart={(e) => e.dataTransfer.setData("application/x-atlas-shift", JSON.stringify({ id: j.id, srcDayKey: dayKey, open: true, startISO: j.scheduled_start, endISO: j.scheduled_end }))}
                        className={`schedule-card rounded-md border border-dashed border-border bg-card text-card-foreground text-xs leading-snug ${compactNames ? "px-2 py-2" : "px-1.5 py-1"}`}
                        title={`${fmtTimeTZ(j.scheduled_start, tz)}-${fmtTimeTZ(j.scheduled_end, tz)} — ${jobLocation(j).display}`}
                      >
                        <ScheduleAppointmentDetails job={j} tz={tz} compact brief={!compactNames} />
                        {(compactNames || !jobLocation(j).label) && <p className={compactNames ? "mt-1 text-xs text-muted-foreground break-words" : "text-xs text-muted-foreground line-clamp-1 break-words"}>{[j.client?.first_name, j.client?.last_name].filter(Boolean).join(" ") || tr("Job")}</p>}
                        {(j.assignees?.length ?? 0) > 0 && (
                          <p className={`${compactNames ? "mt-1" : "mt-0.5"} text-xs font-medium break-words`}>
                            {openSpotsLeft(j) === 1 ? tr("1 open spot") : `${openSpotsLeft(j)} ${tr("open spots")}`}
                            <span className="font-normal text-muted-foreground"> · {tr("with")} {j.assignees.map((a: any) => (canManageSchedule ? a.full_name : firstNames.get(a.id) ?? a.full_name?.split(" ")[0]) ?? tr("Team member")).join(", ")}</span>
                          </p>
                        )}
                        {!canManageSchedule ? (
                          canPickUp(j, headerPerms?.userId) ? (
                            <button
                              className="mt-1 w-full rounded bg-brand text-brand-foreground py-0.5 font-medium disabled:opacity-50"
                              disabled={claimMut.isPending}
                              onClick={() => { if (confirm(tr("Pick up this shift?"))) claimMut.mutate({ job_id: j.id }); }}
                            >{tr("Pick up")}</button>
                          ) : null
                        ) : (
                          <div className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px]">
                            <button className="text-brand underline" onClick={() => setOpenJob({ jobId: j.id })}>{tr("Open")}</button>
                            {(j.assignees?.length ?? 0) > 0 && (
                              <button
                                className="text-muted-foreground underline disabled:opacity-50"
                                disabled={closeSpotMut.isPending}
                                onClick={() => { if (confirm(tr("Remove this open spot? The cleaners already on it keep it."))) closeSpotMut.mutate(j.id); }}
                              >{tr("Remove spot")}</button>
                            )}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                );
              })}
            </div>

            {/* Employee rows */}
            {cleaners.length === 0 && (
              <div className="p-6 text-sm text-muted-foreground">{tr("No employees yet. Add employees to see the schedule grid.")}</div>
            )}
            {scheduleRows.map((emp: any) => {
              const totals = empWeekTotals.get(emp.id) ?? { hours: 0, wages: 0 };
              const canReorder = canManageSchedule && !isArchivedRow(emp.id);
              return (
                <div
                  key={emp.id}
                  className={`schedule-row grid w-full border-t border-border/60 ${memberDrag?.id === emp.id ? (memberDrag?.place === "before" ? "!border-t-2 !border-t-brand" : "border-b-2 border-b-brand") : ""}`}
                  onDragOver={canReorder ? (e) => {
                    if (!e.dataTransfer.types.includes("application/x-atlas-member")) return;
                    e.preventDefault();
                    const place = memberDropPlace(e);
                    if (memberDrag?.id !== emp.id || memberDrag?.place !== place) setMemberDrag({ id: emp.id, place });
                  } : undefined}
                  onDragLeave={canReorder ? (e) => {
                    if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) setMemberDrag((m) => (m?.id === emp.id ? null : m));
                  } : undefined}
                  onDrop={canReorder ? (e) => onMemberDrop(e, emp.id) : undefined}
                >
                  <div className="sticky left-0 z-10 min-w-0 px-2 py-1 flex items-center gap-1.5 bg-clay-50 border-r border-border/60">
                    {!compactNames && (
                      <div
                        draggable={canReorder}
                        onDragStart={canReorder ? (e) => {
                          e.dataTransfer.setData("application/x-atlas-member", emp.id);
                          e.dataTransfer.effectAllowed = "move";
                        } : undefined}
                        onDragEnd={() => setMemberDrag(null)}
                        title={canReorder ? "Drag to move this person up or down" : undefined}
                        aria-label={canReorder ? `Move ${emp.full_name ?? "team member"}` : undefined}
                        className={`size-7 rounded-full bg-brand/15 text-brand grid place-items-center text-[11px] font-semibold shrink-0 ${canReorder ? "cursor-grab active:cursor-grabbing hover:ring-2 hover:ring-brand/40" : ""}`}
                      >
                        {initials(emp.full_name)}
                      </div>
                    )}
                    <div className="min-w-0">
                      <p className="schedule-employee font-medium text-sm break-words leading-tight" title={emp.full_name ?? undefined}>
                        {compactNames ? firstNames.get(emp.id) : emp.full_name ?? emp.email}
                      </p>
                      {canSeeScheduleHours(hoursViewer, emp.id) && (
                        <p className="text-xs text-muted-foreground tabular-nums truncate">
                          {totals.hours.toFixed(2)} {tr("hrs")}{canSeeWages ? ` / $${totals.wages.toFixed(2)}` : ""}
                        </p>
                      )}
                    </div>
                  </div>
                  {days.map((d) => {
                    const dayKey = format(d, "yyyy-MM-dd");
                    const shifts = jobsByEmpDay.get(emp.id)?.get(dayKey) ?? [];
                    const unavs = unavByEmpDay.get(emp.id)?.get(dayKey) ?? [];
                    const offs = timeOffByEmpDay.get(emp.id)?.get(dayKey) ?? [];
                    const today = format(d, "yyyy-MM-dd") === todayKeyTZ;
                    return (
                      <div
                        key={dayKey}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={(e) => onDropOnCell(e, emp.id, d)}
                        className={`schedule-cell group/cell relative min-w-0 border-l border-border/60 p-1 space-y-1 transition-colors ${compactNames ? "min-h-[100px]" : "min-h-[48px]"} ${canManageSchedule && (shifts.length > 0 || unavs.length > 0 || offs.length > 0) ? "pb-4" : ""} ${today ? (flashToday ? "bg-brand/10" : "bg-brand/[0.02]") : ""}`}
                      >
                        {unavs.map((u: any) => (
                          <div key={u.id} className="rounded-md bg-clay-200/70 border-l-2 border-clay-400 px-2 py-1 text-[10px] leading-tight">
                            <p className="font-semibold text-muted-foreground">{tr("Unavailable")}</p>
                            <p className="text-muted-foreground">
                              {u.all_day ? tr("All Day") : `${fmtTimeTZ(u.starts_at, tz)}-${fmtTimeTZ(u.ends_at, tz)}`}
                            </p>
                          </div>
                        ))}
                        {offs.map((t) => {
                          const body = (
                            <>
                              <p className="font-semibold text-foreground truncate">{tr("Time off")}</p>
                              <p className="text-muted-foreground truncate">{t.all_day ? tr("All Day") : `${fmtTimeTZ(t.starts_at, tz)}-${fmtTimeTZ(t.ends_at, tz)}`}</p>
                              <p className="text-muted-foreground truncate">{tr(timeOffCategoryLabel(t.category))} · {tr(timeOffReasonLabel(t.reason))}</p>
                            </>
                          );
                          const cls = "schedule-time-off block w-full text-left rounded-md border border-dashed border-muted-foreground/50 bg-muted px-2 py-1 text-[10px] leading-tight";
                          return canManageSchedule ? (
                            <button
                              key={t.id}
                              type="button"
                              className={`${cls} hover:border-foreground/60 transition`}
                              onClick={() => setDialogSeed({ date: d, employeeId: emp.id, timeOff: t })}
                              title={t.note ? `${tr("Time off")}: ${t.note}` : tr("Time off")}
                              aria-label={`${tr("Time off")} ${emp.full_name ?? ""}`}
                            >
                              {body}
                            </button>
                          ) : (
                            <div key={t.id} className={cls}>{body}</div>
                          );
                        })}
                        {shifts
                          .sort((a: any, b: any) => a.scheduled_start.localeCompare(b.scheduled_start))
                          .map((j: any) => {
                            const label =
                              j.property?.label ||
                              j.notes ||
                              [j.client?.first_name, j.client?.last_name].filter(Boolean).join(" ") ||
                              j.service?.name ||
                              "Shift";
                            const clientId = j.client?.id as string | undefined;
                            const propertyId = j.property?.id as string | undefined;
                            const customColor = (propertyId ? j.property?.color : j.client?.color) as string | undefined | null;
                            const c = customColor || chipColor(propertyId ?? clientId ?? j.notes);
                            const draft = !j.published_at;
                            const s = new Date(j.scheduled_start).getTime();
                            const e = new Date(j.scheduled_end).getTime();
                            const conflict = shifts.some((k: any) => k.id !== j.id && new Date(k.scheduled_start).getTime() < e && new Date(k.scheduled_end).getTime() > s);
                            const statusIcons = j.status === "completed" || conflict ? (
                              <>
                                {j.status === "completed" && <CheckCircle2 aria-label={tr("Completed")} className="size-3.5 shrink-0" />}
                                {conflict && <AlertTriangle aria-label={tr("Overlaps another shift")} className="size-3 shrink-0" />}
                              </>
                            ) : null;
                            const cardBody = (
                              <>
                                <ScheduleAppointmentDetails job={j} tz={tz} compact brief={!compactNames} icons={statusIcons} />
                                {!jobLocation(j).label && <p className={compactNames ? "mt-1 text-xs font-medium break-words" : "schedule-location font-semibold line-clamp-2 break-words leading-tight"}>{label}</p>}
                              </>
                            );
                            if (!canManageSchedule && !canOpen(j, emp.id)) {
                              return (
                                <div
                                  key={j.id}
                                  className={`schedule-card w-full h-auto text-left block rounded-md text-xs leading-snug ${compactNames ? "px-2 py-2" : "px-1.5 py-1"} ${scheduleColorText(c)} ${draft ? "ring-2 ring-dashed ring-border" : ""}`}
                                  style={{ backgroundColor: c }}
                                  title={`${fmtTimeTZ(j.scheduled_start, tz)}-${fmtTimeTZ(j.scheduled_end, tz)} — ${jobLocation(j).display}${jobLocation(j).label ? "" : ` — ${label}`}${draft ? ` (${tr("draft")})` : ""}`}
                                >
                                  {cardBody}
                                </div>
                              );
                            }
                            if (!canManageSchedule) {
                              return (
                                <button
                                  key={j.id}
                                  type="button"
                                  onClick={() => setOpenJob({ jobId: j.id, employeeId: emp.id })}
                                  className={`schedule-card w-full h-auto text-left block rounded-md text-xs leading-snug ${compactNames ? "px-2 py-2" : "px-1.5 py-1"} ${scheduleColorText(c)} cursor-pointer hover:opacity-95 transition ${draft ? "ring-2 ring-dashed ring-border" : ""}`}
                                  style={{ backgroundColor: c }}
                                  title={`${fmtTimeTZ(j.scheduled_start, tz)}-${fmtTimeTZ(j.scheduled_end, tz)} — ${jobLocation(j).display}${jobLocation(j).label ? "" : ` — ${label}`}${draft ? ` (${tr("draft")})` : ""}`}
                                >
                                  {cardBody}
                                </button>
                              );
                            }
                            return (
                              <Popover key={j.id} open={openShiftKey === `${j.id}:${emp.id}`} onOpenChange={(o) => setOpenShiftKey(o ? `${j.id}:${emp.id}` : null)}>
                                <PopoverTrigger asChild>
                                  <button
                                    type="button"
                                    draggable
                                    onDragStart={(ev) => {
                                      ev.dataTransfer.setData(
                                        "application/x-atlas-shift",
                                        JSON.stringify({ id: j.id, srcDayKey: dayKey, srcEmpId: emp.id, startISO: j.scheduled_start, endISO: j.scheduled_end }),
                                      );
                                      ev.dataTransfer.effectAllowed = "move";
                                    }}
                                    className={`schedule-card w-full h-auto text-left block rounded-md text-xs leading-snug ${compactNames ? "px-2 py-2" : "px-1.5 py-1"} ${scheduleColorText(c)} cursor-pointer hover:opacity-95 transition ${draft ? "ring-2 ring-dashed ring-border" : ""}`}
                                    style={{ backgroundColor: c }}
                                    title={`${fmtTimeTZ(j.scheduled_start, tz)}-${fmtTimeTZ(j.scheduled_end, tz)} — ${jobLocation(j).display}${jobLocation(j).label ? "" : ` — ${label}`}${draft ? ` (${tr("draft")})` : ""}`}
                                  >
                                    {cardBody}
                                  </button>
                                </PopoverTrigger>
                                <PopoverContent className="w-64 p-3 pt-0" align="start" style={{ translate: `${popOffset.x}px ${popOffset.y}px` }}>
                                  <div
                                    role="presentation"
                                    title="Drag to move"
                                    className="-mx-3 mb-2 flex h-6 cursor-grab touch-none select-none items-center justify-center rounded-t-md text-muted-foreground hover:bg-clay-100 active:cursor-grabbing"
                                    onPointerDown={(e) => {
                                      e.preventDefault();
                                      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                                      popDrag.current = { px: e.clientX, py: e.clientY, ox: popOffset.x, oy: popOffset.y };
                                    }}
                                    onPointerMove={(e) => {
                                      const d = popDrag.current;
                                      if (!d) return;
                                      setPopOffset({ x: d.ox + e.clientX - d.px, y: d.oy + e.clientY - d.py });
                                    }}
                                    onPointerUp={() => { popDrag.current = null; }}
                                    onPointerCancel={() => { popDrag.current = null; }}
                                  >
                                    <GripHorizontal className="size-4" />
                                  </div>
                                  <div className="mb-3"><ScheduleAppointmentDetails job={j} tz={tz} linkAddress /></div>
                                  {canManageSchedule && (
                                    <TooltipProvider delayDuration={200}>
                                      <div className="mb-2 flex items-center gap-1" role="group" aria-label="Shift actions">
                                        <Tooltip>
                                          <TooltipTrigger asChild>
                                            <Button type="button" variant="ghost" size="icon" className="size-8" aria-label="Copy shift" onClick={() => {
                                           setCopiedShift({ id: j.id, startISO: j.scheduled_start, endISO: j.scheduled_end, label, mode: "auto" });
                                           setOpenShiftKey(null);
                                           toast.success("Shift copied — tap \"Paste here\" on a team member to add them to this cleaning.");
                                         }}>
                                              <Copy className="size-4" />
                                            </Button>
                                          </TooltipTrigger>
                                          <TooltipContent>Copy shift</TooltipContent>
                                        </Tooltip>
                                        {(j.status === "scheduled" || j.status === "in_progress") && (
                                          <Tooltip>
                                            <TooltipTrigger asChild>
                                              <Button type="button" variant="ghost" size="icon" className="size-8" aria-label="Mark complete" disabled={closeMut.isPending} onClick={() => {
                                            if (window.confirm("Mark this job complete? Its invoice is created, and anyone still clocked in on it is clocked out of the job.")) closeMut.mutate([j.id]);
                                          }}>
                                                <CheckCircle2 className="size-4" />
                                              </Button>
                                            </TooltipTrigger>
                                            <TooltipContent>Mark complete</TooltipContent>
                                          </Tooltip>
                                        )}
                                        <Tooltip>
                                          <TooltipTrigger asChild>
                                            <Button type="button" variant="ghost" size="icon" className="size-8 text-destructive hover:text-destructive" aria-label={(j.assignees?.length ?? 0) > 1 ? "Remove from this person" : "Delete shift"} disabled={deleteMut.isPending} onClick={() => {
                                          const many = (j.assignees?.length ?? 0) > 1;
                                          const msg = many
                                            ? `Remove ${emp.full_name ?? "this team member"} from this shift? Everyone else stays scheduled.`
                                            : "Delete this shift? This cannot be undone.";
                                          if (!window.confirm(msg)) return;
                                          if (many) { deleteMut.mutate({ id: j.id, employeeId: emp.id }); return; }
                                          void askCancelText(j.id).then((choice) => {
                                            if (choice !== null) deleteMut.mutate({ id: j.id, employeeId: emp.id, notifyOnPublish: choice === "notify" });
                                          });
                                        }}>
                                              <Trash2 className="size-4" />
                                            </Button>
                                          </TooltipTrigger>
                                          <TooltipContent>{(j.assignees?.length ?? 0) > 1 ? "Remove from this person" : "Delete shift"}</TooltipContent>
                                        </Tooltip>
                                      </div>
                                    </TooltipProvider>
                                  )}
                                  {canManageSchedule && colorEditId === j.id && (
                                    <>
                                  <p className="text-[11px] text-muted-foreground mb-2">
                                    {clientId ? propertyId ? "Pick a color for this property — only its appointments change." : "Pick a color for this client's main address." : "Assign a client to save a persistent color."}
                                  </p>
                                  <div className="max-h-64 overflow-y-auto pr-1 mb-3 space-y-2">
                                    {PICKER_FAMILIES.map((fam) => (
                                      <div key={fam.name}>
                                        <p className="text-xs text-muted-foreground mb-1">{fam.name}</p>
                                        <div className="grid grid-cols-5 gap-1.5">
                                          {fam.shades.map((swatch) => {
                                            const selected = (customColor ?? "").toLowerCase() === swatch.toLowerCase();
                                            return (
                                              <button
                                                key={swatch}
                                                type="button"
                                                disabled={!clientId || colorMut.isPending}
                                                onClick={() => clientId && colorMut.mutate({ clientId, propertyId, color: swatch })}
                                                className="relative size-8 rounded-md ring-1 ring-black/10 disabled:opacity-50 hover:scale-105 transition"
                                                style={{ backgroundColor: swatch }}
                                                aria-label={`Set color ${fam.name} ${swatch}`}
                                              >
                                                {selected && <Check className="size-4 text-white absolute inset-0 m-auto drop-shadow" />}
                                              </button>
                                            );
                                          })}
                                        </div>
                                      </div>
                                    ))}
                                  </div>
                                  <button
                                    type="button"
                                    disabled={!clientId || !customColor || colorMut.isPending}
                                    onClick={() => clientId && colorMut.mutate({ clientId, propertyId, color: null })}
                                    className="mb-2 text-[11px] text-muted-foreground hover:text-foreground disabled:opacity-40"
                                  >
                                    Reset to default
                                  </button>
                                    </>
                                  )}
                                  <div className="flex items-center justify-between gap-2">
                                    {canManageSchedule ? (
                                      <button
                                        type="button"
                                        onClick={() => setColorEditId(colorEditId === j.id ? null : j.id)}
                                        className="text-xs font-semibold text-brand-accent hover:opacity-80"
                                      >
                                        {colorEditId === j.id ? "Hide colors" : "Change color"}
                                      </button>
                                    ) : <span />}
                                    <button type="button" onClick={() => setOpenJob({ jobId: j.id, employeeId: emp.id })} className="text-xs font-semibold text-brand-accent inline-flex items-center gap-1 hover:opacity-80">
                                      {tr("Open job")} <ExternalLink className="size-3" />
                                    </button>
                                  </div>
                                  {canManageSchedule && (
                                    <div className="mt-3 pt-3 border-t border-border/60 space-y-2">
                                      {j.status === "scheduled" && (
                                        <div className="space-y-2">
                                          <label className="block">
                                            <span className="text-[11px] font-medium">Cleaner</span>
                                            <select
                                              aria-label="Cleaner on this shift"
                                              value={emp.id}
                                              disabled={swapMut.isPending}
                                              onChange={(ev) => {
                                                const toId = ev.target.value;
                                                if (toId && toId !== emp.id) swapMut.mutate({ job: fullJob(j), fromId: emp.id, toId });
                                              }}
                                              className="mt-0.5 w-full rounded-md border border-input bg-background px-2 py-1 text-[11px]"
                                            >
                                              {isArchivedRow(emp.id) && (
                                                <option value={emp.id}>{emp.full_name ?? emp.email} (archived)</option>
                                              )}
                                              {cleaners.map((c: any) => {
                                                const onIt = c.id !== emp.id && (j.assignees ?? []).some((a: any) => a.id === c.id);
                                                return (
                                                  <option key={c.id} value={c.id} disabled={onIt}>
                                                    {c.full_name ?? c.email}{onIt ? " (already on it)" : ""}
                                                  </option>
                                                );
                                              })}
                                            </select>
                                          </label>
                                          <label className="block">
                                            <span className="text-[11px] font-medium">Client</span>
                                            <select
                                              aria-label="Client for this shift"
                                              value={clientId && propertyId ? `${clientId}|${propertyId}` : ""}
                                              disabled={clientMut.isPending}
                                              onChange={(ev) => changeClient(j, emp.id, ev.target.value)}
                                              className="mt-0.5 w-full rounded-md border border-input bg-background px-2 py-1 text-[11px]"
                                            >
                                              {!(clientId && propertyId) && <option value="">Choose a client…</option>}
                                              {(locations as any[]).map((l) => (
                                                <option key={l.property_id} value={`${l.client_id}|${l.property_id}`}>
                                                  {l.client_name}{l.label && l.label !== "Main address" && l.label !== l.client_name ? ` · ${l.label}` : ""}
                                                </option>
                                              ))}
                                            </select>
                                          </label>
                                          <div>
                                            <span className="text-[11px] font-medium">Day</span>
                                            <div className="mt-0.5 grid grid-cols-7 gap-0.5" role="group" aria-label="Day of this shift">
                                              {days.map((d) => {
                                                const key = format(d, "yyyy-MM-dd");
                                                const current = key === dayKey;
                                                return (
                                                  <button
                                                    key={key}
                                                    type="button"
                                                    aria-pressed={current}
                                                    title={format(d, "EEEE, MMM d")}
                                                    disabled={moveMut.isPending || hoursMut.isPending || splitMut.isPending}
                                                    onClick={() => { if (!current) changeDay(j, emp.id, key); }}
                                                    className={`rounded-full py-1 text-[10px] font-medium border transition ${current ? "bg-brand text-brand-foreground border-brand" : "border-border/70 hover:bg-clay-100"}`}
                                                  >
                                                    {format(d, "EEE").slice(0, 2)}
                                                  </button>
                                                );
                                              })}
                                            </div>
                                          </div>
                                        </div>
                                      )}
                                      <EditTimesInline
                                        tz={tz}
                                        startISO={j.scheduled_start}
                                        endISO={j.scheduled_end}
                                        saving={hoursMut.isPending || splitMut.isPending}
                                        onSave={(startISO, endISO) =>
                                          changeCleanerHours((jobs as any[]).find((x) => x.id === j.id) ?? j, emp.id, emp.full_name ?? "This cleaner", new Date(startISO), new Date(endISO))
                                        }
                                      />
                                    </div>
                                  )}
                                </PopoverContent>
                              </Popover>
                            );
                          })}
                         {canManageSchedule && copiedShift && (
                           <button
                             type="button"
                             onClick={() => pasteShift(emp.id, d)}
                             disabled={dupMut.isPending}
                             title={`Paste "${copiedShift.label}" here`}
                             className="w-full rounded-md border border-dashed border-brand/60 text-brand text-[10px] font-medium py-1 inline-flex items-center justify-center gap-1 hover:bg-brand/10 transition disabled:opacity-50"
                           >
                             <ClipboardPaste className="size-3" /> Paste here
                           </button>
                         )}
                         {canManageSchedule && (
                           <button
                             onClick={() => setDialogSeed({ date: d, employeeId: emp.id })}
                            title={`Add a shift for ${emp.full_name ?? "this team member"}`}
                            aria-label={`Add a shift for ${emp.full_name ?? "this team member"}`}
                            className={
                              shifts.length === 0 && unavs.length === 0 && offs.length === 0
                                ? "schedule-add-empty w-full h-full min-h-[40px] opacity-0 hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-40 grid place-items-center text-muted-foreground text-lg"
                                : "absolute inset-x-1 bottom-0 h-4 rounded grid place-items-center text-muted-foreground opacity-0 group-hover/cell:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-40 hover:bg-brand/10 hover:text-brand transition"
                            }
                          >
                            <Plus className="size-3.5" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })}

            {/* Wages / hours footer — everyone's hours, so owners/managers only */}
            {seesAllHours && <div className="schedule-row grid w-full border-t-2 border-border">
              <div className="sticky left-0 z-10 px-2 py-2 bg-clay-50 border-r border-border/60">
                {canSeeWages && <p className="text-[10px] uppercase tracking-widest text-muted-foreground">Wages</p>}
                <p className="text-[10px] uppercase tracking-widest text-muted-foreground">{tr("Hours")}</p>
              </div>
              {dailyTotals.map((t) => (
                <div key={t.dayKey} className="min-w-0 px-1 py-2 border-l border-border/60 bg-clay-50 text-right tabular-nums overflow-hidden">
                  {canSeeWages && <p className="text-[10px] font-semibold truncate">${t.wages.toFixed(2)}</p>}
                  <p className="text-[10px] text-muted-foreground truncate">{t.hours.toFixed(2)}</p>
                </div>
              ))}
            </div>}
          </ZoomPanSurface>

          {seesAllHours ? (
          <div className="mt-3 flex justify-end text-xs text-muted-foreground tabular-nums">
            <span>
              {tr("Week total:")}{" "}
              {canSeeWages && (
                <>
                  <span className="font-semibold text-foreground">${weekTotals.wages.toFixed(2)}</span> •{" "}
                </>
              )}
              {weekTotals.hours.toFixed(2)} {tr("hrs")}
            </span>
          </div>
          ) : headerPerms?.userId && cleaners.some((e: any) => e.id === headerPerms.userId) ? (
            <div className="mt-3 flex justify-end text-xs text-muted-foreground tabular-nums">
              <span>
                {tr("Your week total:")}{" "}
                <span className="font-semibold text-foreground">{(empWeekTotals.get(headerPerms.userId)?.hours ?? 0).toFixed(2)} {tr("hrs")}</span>
              </span>
            </div>
          ) : null}
        </div>
      ) : (
        <div className="max-w-4xl mx-auto w-full px-6 md:px-8 py-6 space-y-2">
          {jobs.length === 0 && <p className="text-sm text-muted-foreground">{tr("No jobs scheduled this week.")}</p>}
          {jobs.map((j: any) => {
            const rowClass = `block bg-card rounded-lg ring-1 p-4 transition ${flashToday && dayKeyTZ(j.scheduled_start, tz) === todayKeyTZ ? "ring-2 ring-brand" : "ring-black/5"}`;
            const body = (
              <div className="flex flex-wrap items-start gap-3 sm:gap-4">
                <div className="w-full sm:w-28 shrink-0">
                  <p className="text-xs text-muted-foreground">{fmtDateTZ(j.scheduled_start, tz)}</p>
                </div>
                <span className="text-[10px] font-medium uppercase tracking-wider px-2 py-0.5 rounded-full" style={{ background: (j.service?.color ?? "#eee") + "22", color: j.service?.color ?? "#333" }}>
                  {j.service?.name ? tr(j.service.name) : null}
                </span>
                <div className="w-full sm:w-auto flex-1 min-w-0 text-card-foreground">
                  <ScheduleAppointmentDetails job={j} tz={tz} />
                  <p className="mt-1 text-xs text-muted-foreground break-words">{[j.client?.first_name, j.client?.last_name].filter(Boolean).join(" ") || "—"}</p>
                </div>
                <div className="flex -space-x-1">
                  {j.assignees.slice(0, 3).map((a: any) => (
                    <div key={a.id} className="size-7 rounded-full bg-clay-200 grid place-items-center text-[10px] font-medium ring-2 ring-card">{initials(a.full_name)}</div>
                  ))}
                  {j.assignees.length === 0 && <span className="text-xs text-muted-foreground">{tr("Unassigned")}</span>}
                </div>
              </div>
            );
            // Other cleaners' appointments are visible on the schedule but cannot be opened.
            return canOpen(j) ? (
              <Link key={j.id} to="/jobs/$jobId" params={{ jobId: j.id }} data-schedule-day={dayKeyTZ(j.scheduled_start, tz)} className={`${rowClass} hover:ring-brand/30`}>{body}</Link>
            ) : (
              <div key={j.id} data-schedule-day={dayKeyTZ(j.scheduled_start, tz)} className={rowClass}>{body}</div>
            );
          })}
        </div>
      )}

      <AlertDialog open={!!scopeAsk} onOpenChange={(o) => { if (!o) setScopeAsk(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{scopeAsk?.title}</AlertDialogTitle>
            <AlertDialogDescription>
              This appointment has more than one cleaner ({scopeAsk?.others}). Should the change apply to all of them, or only {scopeAsk?.cleaner}?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="flex-col gap-2 sm:flex-col sm:space-x-0">
            <Button onClick={() => { const a = scopeAsk; setScopeAsk(null); a?.run("all"); }}>
              All cleaners at this appointment
            </Button>
            <Button variant="outline" onClick={() => { const a = scopeAsk; setScopeAsk(null); a?.run("this"); }}>
              Only {scopeAsk?.cleaner}
            </Button>
            <AlertDialogCancel className="mt-0">Cancel</AlertDialogCancel>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={!!splitAsk} onOpenChange={(o) => { if (!o && !splitMut.isPending) setSplitAsk(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Move {splitAsk?.cleaner} to {splitAsk ? fmtDateTZ(splitAsk.start.toISOString(), tz) : ""}?</AlertDialogTitle>
            <AlertDialogDescription>
              Only {splitAsk?.cleaner} moves; everyone else stays on the original day. Should this day be billed on its own invoice, or stay part of the same cleaning with one invoice for the whole job?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="flex-col gap-2 sm:flex-col sm:space-x-0">
            <Button disabled={splitMut.isPending} onClick={() => splitAsk && splitMut.mutate({ ...splitAsk, invoice: "separate" })}>
              Separate cleaning — its own invoice
            </Button>
            <Button variant="outline" disabled={splitMut.isPending} onClick={() => splitAsk && splitMut.mutate({ ...splitAsk, invoice: "same" })}>
              Same cleaning across days — one invoice
            </Button>
            <AlertDialogCancel disabled={splitMut.isPending} className="mt-0">Cancel</AlertDialogCancel>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={!!grownAlert} onOpenChange={(o) => { if (!o) setGrownAlert(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <div className="mx-auto sm:mx-0 grid size-11 place-items-center rounded-full bg-destructive/15 text-destructive" aria-hidden>
              <span className="text-2xl font-black leading-none">!</span>
            </div>
            <AlertDialogTitle className="text-destructive">Check the cleaning's time</AlertDialogTitle>
            <AlertDialogDescription>
              {grownAlert?.cleaner}'s hours go outside this cleaning, so its overall time — what the client sees — changed
              from <strong>{grownAlert ? `${fmtDateTZ(grownAlert.result.old_start, tz)} ${fmtTimeTZ(grownAlert.result.old_start, tz)}–${fmtTimeTZ(grownAlert.result.old_end, tz)}` : ""}</strong>
              {" "}to <strong>{grownAlert ? `${fmtDateTZ(grownAlert.result.new_start, tz)} ${fmtTimeTZ(grownAlert.result.new_start, tz)}–${dayKeyTZ(grownAlert.result.new_start, tz) === dayKeyTZ(grownAlert.result.new_end, tz) ? "" : `${fmtDateTZ(grownAlert.result.new_end, tz)} `}${fmtTimeTZ(grownAlert.result.new_end, tz)}` : ""}</strong>.
              If that's a mistake, change {grownAlert?.cleaner}'s hours back. No one was notified about this.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogAction onClick={() => setGrownAlert(null)}>OK</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {dialogSeed?.timeOff && (
        <TimeOffDialog
          date={dialogSeed.timeOff.start_date}
          existing={dialogSeed.timeOff}
          people={scheduleRows}
          onClose={() => setDialogSeed(null)}
        />
      )}
      {dialogSeed && !dialogSeed.timeOff && (
        <NewJobDialog
          date={dialogSeed.date}
          employeeId={dialogSeed.employeeId}
          locations={locations}
          locationsLoaded={locationsLoaded}
          onClose={() => setDialogSeed(null)}
          onSaved={(savedDate) => {
            // Jump the schedule to the week containing the date that was saved,
            // so the new shift is visible even if it was entered for another week.
            setAnchor(startOfWeek(new Date(`${savedDate}T12:00:00`), { weekStartsOn: 1 }));
          }}
        />
      )}
      {copiedShift && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2 rounded-full bg-brand text-white text-xs font-medium pl-3 pr-1.5 py-1.5 shadow-lg">
          <ClipboardPaste className="size-3.5" />
          <span className="max-w-56 truncate">{copiedShift.mode === "new" ? `Duplicating “${copiedShift.label}” as a new job — tap Paste here` : `“${copiedShift.label}” copied — tap Paste here on any day`}</span>
          <button
            type="button"
            onClick={() => setCopiedShift(null)}
            className="rounded-full p-1 hover:bg-white/20"
            aria-label="Clear copied shift"
          >
            <X className="size-3.5" />
          </button>
        </div>
      )}
      <Dialog
        open={!!openJob}
        onOpenChange={(o) => {
          if (!o) {
            setOpenJob(null);
            qc.invalidateQueries();
          }
        }}
      >
        <DialogContent className="block max-w-4xl w-[95vw] max-h-[90dvh] overflow-y-auto overflow-x-hidden overscroll-contain p-0 sm:p-0 [&>button]:z-20">
          <DialogHeader className="sr-only"><DialogTitle>{tr("Job details")}</DialogTitle></DialogHeader>
          {openJob && (
            <JobDetailView
              key={`${openJob.jobId}-${openJob.employeeId ?? "combined"}`}
              jobId={openJob.jobId}
              employeeId={openJob.employeeId}
              scheduleClockOut={!headerPerms?.isOwnerOrManager}
              onBack={() => {
                setOpenJob(null);
                qc.invalidateQueries();
              }}
            />
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

function NewJobDialog({ date, employeeId, locations, locationsLoaded, onClose, onSaved }: { date: Date; employeeId?: string; locations: ScheduleLocation[]; locationsLoaded: boolean; onClose: () => void; onSaved?: (savedDate: string) => void }) {
  const qc = useQueryClient();
  const tz = useBusinessTz();
  const clientsFn = useServerFn(listClients);
  const svcFn = useServerFn(listServiceTypes);
  const empFn = useServerFn(listEmployees);
  const create = useServerFn(createJob);
  const check = useServerFn(checkConflicts);
  const permsFn = useServerFn(myPermissions);

  const { data: clients = [] } = useQuery({ queryKey: ["clients"], queryFn: () => clientsFn({}) });
  const { data: services = [] } = useQuery({ queryKey: ["services"], queryFn: () => svcFn({}) });
  const { data: employees = [] } = useQuery({ queryKey: ["employees"], queryFn: () => empFn({}) });
  const { data: perms } = useQuery({ queryKey: ["my-permissions"], queryFn: () => permsFn() });
  const canSeePricing = !!(perms?.isOwner || perms?.canViewPricing);

  const cleaners = useMemo(() => employees.filter((e: any) => e.role === "employee" || e.role === "manager" || e.role === "owner"), [employees]);

  const [clientId, setClientId] = useState("");
  const [serviceId, setServiceId] = useState("");
  const [saveDefaults, setSaveDefaults] = useState(false);
  const [assignees, setAssignees] = useState<string[]>(employeeId ? [employeeId] : []);
  const [startTime, setStartTime] = useState("10:00");
  const [dateStr, setDateStr] = useState(format(date, "yyyy-MM-dd"));
  const [endTime, setEndTime] = useState("12:00");
  const [priceStr, setPriceStr] = useState("");
  const priceCents = Math.round((parseFloat(priceStr) || 0) * 100);
  const [notes, setNotes] = useState("");
  const [apartment, setApartment] = useState("");
  const [recur, setRecur] = useState<RecurrenceValue>(() => defaultRecurrence(format(date, "yyyy-MM-dd")));

  const [saving, setSaving] = useState(false);
  const [conflicts, setConflicts] = useState<{ employee_id: string }[] | null>(null);
  const [timeOffClash, setTimeOffClash] = useState<{ employee_id: string }[]>([]);
  const [mode, setMode] = useState<"shift" | "time_off">("shift");

  const [propertyId, setPropertyId] = useState("");
  const [typeDraft, setTypeDraft] = useState<PropertyTypeDraft>({ key: "", value: "" });
  const propsFn = useServerFn(listClientProperties);
  const { data: properties = [], isSuccess: propsLoaded } = useQuery({ queryKey: ["client-properties", clientId], queryFn: () => propsFn({ data: { client_id: clientId } }), enabled: !!clientId });
  const selectedProperty = properties.find((p) => p.id === propertyId) ?? null;
  const typeKey = `${clientId}:${propertyId}`;
  const propertyType = selectedPropertyType(typeKey, selectedProperty?.property_type, typeDraft);
  const selectedClient = clients.find((c: any) => c.id === clientId);
  const mainAddress: string = (selectedClient?.service_address ?? "").trim();
  const propertyOptions = useMemo(() => schedulePropertyOptions(schedulableClients(clients, clientId), locations), [clients, locations, clientId]);
  const selectedPropertyValue = clientId && propertyId ? schedulePropertyValue(clientId, propertyId) : "";
  useEffect(() => {
    if (!clientId || !propsLoaded) return;
    if (propertyId === "__main" || (propertyId && properties.some((p) => p.id === propertyId))) return;
    setPropertyId((properties.find((p) => p.is_primary) ?? properties[0])?.id ?? (mainAddress ? "__main" : ""));
  }, [clientId, propsLoaded, properties, propertyId, mainAddress]);
  const [addingProp, setAddingProp] = useState(false);
  const [newPropLabel, setNewPropLabel] = useState("");
  const [newPropAddress, setNewPropAddress] = useState("");
  const [savingProp, setSavingProp] = useState(false);
  const upsertPropFn = useServerFn(upsertClientProperty);
  const saveNewProperty = async () => {
    if (!newPropLabel.trim() || !newPropAddress.trim()) { toast.error("Name and address required"); return; }
    setSavingProp(true);
    try {
      const { id } = await upsertPropFn({ data: { client_id: clientId, label: newPropLabel.trim(), address: newPropAddress.trim() } });
      await qc.invalidateQueries({ queryKey: ["client-properties", clientId] });
      await qc.invalidateQueries({ queryKey: ["schedule-locations"] });
      setPropertyId(id);
      setAddingProp(false); setNewPropLabel(""); setNewPropAddress("");
      toast.success("Property added");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed");
    } finally { setSavingProp(false); }
  };
  const effDate = effectiveStartDate(recur, dateStr);
  const startISO = zonedToUTCISO(effDate, startTime, tz);
  const endBase = zonedToUTCISO(effDate, endTime, tz);
  // If the end time is at or before the start, treat it as the next day.
  const endISO = new Date(endBase).getTime() <= new Date(startISO).getTime()
    ? new Date(new Date(endBase).getTime() + 86_400_000).toISOString()
    : endBase;
  const lengthMin = Math.round((new Date(endISO).getTime() - new Date(startISO).getTime()) / 60_000);

  const addMinutesToTime = (time: string, mins: number) => {
    const [h, m] = time.split(":").map(Number);
    const total = ((h * 60 + m + mins) % 1440 + 1440) % 1440;
    return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
  };

  const onSelectService = (id: string) => {
    setServiceId(id);
    const s = services.find((x: any) => x.id === id);
    if (s) {
      setEndTime(addMinutesToTime(startTime, s.default_duration_minutes));
      setPriceStr(s.default_price_cents ? (s.default_price_cents / 100).toFixed(2) : "");
    }
  };

  // Pre-fill the price from the property's set price when one is selected.
  useEffect(() => {
    // Wait for a real property to load; main addresses and hourly properties stay blank.
    if (propertyId && propertyId !== "__main" && !selectedProperty) return;
    const cents = newJobPriceCents(selectedProperty);
    setPriceStr(cents != null ? String(cents / 100) : "");
  }, [propertyId, selectedProperty]);

  // Load the selected property's saved service default; switching properties
  // replaces (never retains) the previous property's value.
  const propertyDefaultService = defaultServiceTypeId(selectedProperty);
  useEffect(() => {
    setServiceId(propertyDefaultService);
    setSaveDefaults(false);
    if (propertyDefaultService) {
      const s = services.find((x: any) => x.id === propertyDefaultService);
      if (s) setEndTime(addMinutesToTime(startTime, s.default_duration_minutes));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [propertyId, propertyDefaultService]);

  const serviceOverridden = serviceDefaultOverridden(selectedProperty, serviceId);

  const toggleAssignee = (id: string) => {
    setAssignees((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
    setConflicts(null);
    setTimeOffClash([]);
  };

  const doSave = async (force = false, addAnother = false) => {
    if (!clientId || !serviceId) { toast.error("Client and service required"); return; }
    if (!propertyType.trim()) { toast.error("Enter the property type before saving"); return; }
    if (!propsLoaded || addingProp || (!selectedProperty && !mainAddress)) { toast.error("Select a service location before saving"); return; }
    setSaving(true);
    try {
      if (!force && assignees.length) {
        const res = await check({ data: { employee_ids: assignees, scheduled_start: startISO, scheduled_end: endISO } });
        if (res.conflicts.length || res.timeOff.length) {
          setConflicts(res.conflicts);
          setTimeOffClash(res.timeOff);
          setSaving(false);
          return;
        }
      }
      await create({
        data: {
          client_id: clientId,
          property_id: selectedProperty?.id ?? null,
          property_type: propertyType,
          service_address: selectedProperty?.address ?? mainAddress,
          service_type_id: serviceId,
          scheduled_start: startISO,
          scheduled_end: endISO,
          assigned_employee_ids: assignees,
          notes: [apartment.trim() && `Apartment: ${apartment.trim()}`, notes.trim()].filter(Boolean).join("\n") || undefined,
          price_cents: priceCents,
          is_recurring: recur.mode === "recurring",
          save_property_defaults: saveDefaults,
          recurrence_rule: recur.mode === "recurring" ? recur.rule : null,
          recurrence_end: recurrenceEndValue(recur, dateStr),
        },
      });
      toast.success(recur.mode === "recurring" ? "Recurring visits created" : "Job created");
      qc.invalidateQueries({ queryKey: ["jobs"] });
      await qc.invalidateQueries({ queryKey: ["client-properties", clientId] });
      if (addAnother) {
        // Keep date + assigned team members; clear the rest for the next shift.
        setConflicts(null);
        setTimeOffClash([]);
        setClientId("");
        setPropertyId(""); setTypeDraft({ key: "", value: "" });
        setServiceId(""); setSaveDefaults(false);
        setNotes("");
        setApartment("");
        setPriceStr("");
        setStartTime("10:00");
        setEndTime("12:00");
        setRecur(defaultRecurrence(dateStr));
      } else {
        onSaved?.(effDate);
        onClose();
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed");
    } finally {
      setSaving(false);
    }
  };

  if (mode === "time_off") {
    return (
      <TimeOffDialog
        date={dateStr}
        employeeId={assignees[0] ?? employeeId}
        people={cleaners.filter((c: any) => c.is_active !== false)}
        onClose={onClose}
        onSwitchToShift={() => setMode("shift")}
      />
    );
  }

  const offNames = timeOffClash.map((c) => employees.find((e: any) => e.id === c.employee_id)?.full_name?.split(" ")[0] ?? "Someone");
  const hasClash = (conflicts?.length ?? 0) > 0 || timeOffClash.length > 0;

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>New Job</DialogTitle>
        </DialogHeader>
        <ScheduleAddTabs mode="shift" onChange={setMode} />

        {clients.length === 0 && (
          <div className="rounded-lg bg-warning/10 text-sm p-3">
            Add a client first. <Link to="/clients" className="font-medium text-brand hover:underline">Go to Clients →</Link>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Field label="Client">
            <ClientPicker clients={clients} value={clientId} onChange={(id) => { setClientId(id); setPropertyId(""); setTypeDraft({ key: "", value: "" }); setAddingProp(false); }} />
          </Field>
          <Field label="Service">
            <select value={serviceId} onChange={(e) => onSelectService(e.target.value)} className="w-full h-9 rounded-md border border-input bg-background px-3 text-sm">
              <option value="">Select…</option>
              {services.map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
            {serviceOverridden && (
              <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer pt-1">
                <input type="checkbox" checked={saveDefaults} onChange={(e) => setSaveDefaults(e.target.checked)} className="size-3.5" />
                Save as this property's defaults
              </label>
            )}
          </Field>
          <Field label="Property">
            {addingProp ? (
              <div className="space-y-2">
                <Input value={newPropLabel} onChange={(e) => setNewPropLabel(e.target.value)} placeholder="Property name (e.g. Beach house)" />
                <Input value={newPropAddress} onChange={(e) => setNewPropAddress(e.target.value)} placeholder="Address" />
                <div className="flex gap-2">
                  <Button type="button" size="sm" onClick={saveNewProperty} disabled={savingProp}>{savingProp ? "Saving…" : "Save property"}</Button>
                  <Button type="button" size="sm" variant="ghost" onClick={() => setAddingProp(false)}>Cancel</Button>
                </div>
              </div>
            ) : (
              <select
                aria-label="Property"
                disabled={!locationsLoaded}
                value={selectedPropertyValue}
                onChange={(e) => {
                  setTypeDraft({ key: "", value: "" });
                  if (e.target.value === "__new") { setAddingProp(true); return; }
                  const selected = schedulePropertySelection(propertyOptions, e.target.value);
                  if (!selected) return;
                  setClientId(selected.clientId);
                  setPropertyId(selected.propertyId);
                  setAddingProp(false);
                }}
                className="w-full h-9 rounded-md border border-input bg-background px-3 text-sm"
              >
                <option value="">{locationsLoaded ? "Select…" : "Loading properties…"}</option>
                {propertyOptions.map((p) => (
                  <option key={schedulePropertyValue(p.clientId, p.propertyId)} value={schedulePropertyValue(p.clientId, p.propertyId)}>
                    {p.label} — {p.address.replace(/\n/g, ", ")}
                  </option>
                ))}
                <option value="__new" disabled={!clientId}>+ Add another property…</option>
              </select>
            )}
          </Field>
          <Field label="Apartment">
            <Input aria-label="Apartment" value={apartment} onChange={(e) => setApartment(e.target.value)} placeholder="Unit # (e.g. K-102)" />
          </Field>
          <Field label="Property type">
            <PropertyTypeField value={propertyType} saved={!!selectedProperty?.property_type?.trim()} disabled={!propertyId || addingProp || (propertyId !== "__main" && !propsLoaded)}
              onChange={(value) => setTypeDraft({ key: typeKey, value })} />
          </Field>
          <Field label="Date">
            <Input type="date" value={dateStr} onChange={(e) => setDateStr(e.target.value)} />
          </Field>
          {canSeePricing && (
            <div className="md:col-span-2 md:w-1/2 md:pr-2"><Field label="Price ($)">
              <Input type="number" min={0} step="0.01" placeholder="Blank = billed hourly" value={priceStr} onChange={(e) => setPriceStr(e.target.value)} />
            </Field></div>
          )}
          <Field label="Start time">
            <Input type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} />
          </Field>
          <Field label="End time">
            <Input type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} />
            <p className="text-xs text-muted-foreground">
              {(lengthMin / 60).toFixed(2).replace(/\.00$/, "")} hours
            </p>
          </Field>
        </div>

        <div>
          <Label className="mb-2 block">Assigned cleaners</Label>
          <div className="grid grid-cols-2 gap-2 max-h-40 overflow-y-auto p-2 rounded-md border border-input">
            {cleaners.length === 0 && <p className="text-xs text-muted-foreground col-span-2">No employees yet.</p>}
            {cleaners.map((e: any) => (
              <label key={e.id} className="flex items-center gap-2 text-sm cursor-pointer">
                <Checkbox checked={assignees.includes(e.id)} onCheckedChange={() => toggleAssignee(e.id)} />
                <span>{e.full_name ?? e.email}</span>
              </label>
            ))}
          </div>
        </div>

        <Field label="Notes">
          <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Access code, special instructions…" />
        </Field>

        <RecurrenceFields value={recur} onChange={setRecur} startDate={dateStr} />


        {hasClash && (
          <div className="rounded-md bg-destructive/10 text-destructive p-3 text-sm flex items-start gap-2">
            <AlertTriangle className="size-4 mt-0.5 shrink-0" />
            <div>
              <p className="font-medium">Scheduling conflict</p>
              {conflicts && conflicts.length > 0 && (
                <p className="text-xs">
                  {conflicts.length} of the selected cleaners already have overlapping job(s).
                </p>
              )}
              {offNames.length > 0 && (
                <p className="text-xs">{offNames.join(", ")} {offNames.length === 1 ? "has" : "have"} time off during this shift.</p>
              )}
              <p className="text-xs">Save anyway?</p>
            </div>
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          {hasClash ? (
            <>
              <Button variant="outline" onClick={() => doSave(true, true)} disabled={saving}>
                Save anyway & add another
              </Button>
              <Button onClick={() => doSave(true)} disabled={saving} className="bg-destructive text-destructive-foreground hover:opacity-90">
                Save anyway
              </Button>
            </>
          ) : (
            <>
              <Button variant="outline" onClick={() => doSave(false, true)} disabled={saving}>
                {saving ? "Saving…" : "Save & add another"}
              </Button>
              <Button onClick={() => doSave(false)} disabled={saving} className="bg-brand text-brand-foreground hover:opacity-90">
                {saving ? "Saving…" : "Create job"}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label>{label}</Label>
      {children}
    </div>
  );
}

/** Inline start/end time editor for a scheduled shift (business timezone). */
function EditTimesInline({
  tz,
  startISO,
  endISO,
  saving,
  onSave,
}: {
  tz: string;
  startISO: string;
  endISO: string;
  saving: boolean;
  onSave: (startISO: string, endISO: string) => void;
}) {
  const pad = (n: number) => String(n).padStart(2, "0");
  const s = hourMinuteTZ(startISO, tz);
  const e = hourMinuteTZ(endISO, tz);
  const [day, setDay] = useState(() => dayKeyTZ(startISO, tz));
  const [start, setStart] = useState(`${pad(s.hour)}:${pad(s.minute)}`);
  const [end, setEnd] = useState(`${pad(e.hour)}:${pad(e.minute)}`);

  const submit = () => {
    const startUTC = zonedToUTCISO(day, start, tz);
    let endUTC = zonedToUTCISO(day, end, tz);
    if (new Date(endUTC) <= new Date(startUTC)) {
      // treat as overnight
      const next = new Date(new Date(`${day}T00:00:00Z`).getTime() + 86400000).toISOString().slice(0, 10);
      endUTC = zonedToUTCISO(next, end, tz);
    }
    onSave(startUTC, endUTC);
  };

  return (
    <div className="space-y-1.5">
      <p className="text-[11px] font-medium inline-flex items-center gap-1">
        <Clock className="size-3" /> Edit times
      </p>
      <input
        type="date"
        value={day}
        onChange={(ev) => setDay(ev.target.value)}
        className="w-full rounded-md border border-input bg-background px-2 py-1 text-[11px]"
      />
      <div className="flex items-center gap-1.5">
        <input
          type="time"
          value={start}
          onChange={(ev) => setStart(ev.target.value)}
          className="flex-1 rounded-md border border-input bg-background px-2 py-1 text-[11px]"
        />
        <span className="text-[11px] text-muted-foreground">to</span>
        <input
          type="time"
          value={end}
          onChange={(ev) => setEnd(ev.target.value)}
          className="flex-1 rounded-md border border-input bg-background px-2 py-1 text-[11px]"
        />
      </div>
      <button
        type="button"
        disabled={saving}
        onClick={submit}
        className="w-full rounded-md bg-brand text-brand-foreground text-[11px] font-medium py-1.5 hover:opacity-90 disabled:opacity-50"
      >
        Save times
      </button>
    </div>
  );
}
