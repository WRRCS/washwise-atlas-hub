import { spotsAfterAdding } from "@/lib/open-shifts";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { resolveCanViewPricing } from "@/lib/team.functions";
import { clientContact, staffDirectory } from "@/lib/privacy";
import { planAssigneeChange, blockedRemovals, findPasteTarget, type PasteCandidate } from "@/lib/job-assignees";
import { DEFAULT_TZ, dayKeyTZ } from "@/lib/tz";
import { ownSopConfirmation } from "@/lib/sop-confirmation";
import { canOpenAppointment } from "@/lib/appointment-access";
import { cleanerChecklistState, type ChecklistEvent } from "@/lib/sop-checklist";
import { requirePropertyType } from "@/lib/property-type";
import { visibleToEmployees, showsOnSchedule } from "@/lib/schedule-publish";
import { newJobPriceCents } from "@/lib/property-pricing";
import {
  addMonthsISO,
  generateOccurrences,
  RECURRENCE_HORIZON_MONTHS,
  type RecurrenceRule,
} from "@/lib/recurrence";


/** scheduled_start/end are this cleaner's own hours; null = they follow the cleaning's time. */
export type JobAssignee = { id: string; full_name: string | null; scheduled_start?: string | null; scheduled_end?: string | null };
export type JobRow = {
  id: string;
  status: "scheduled" | "in_progress" | "completed" | "canceled";
  scheduled_start: string;
  scheduled_end: string;
  price_cents: number | null;
  notes: string | null;
  is_recurring: boolean;
  recurrence_rule: string | null;
  recurrence_end: string | null;
  published_at: string | null;
  /** Extra cleaners this cleaning still needs (Open shifts). */
  open_spots?: number;
  service_address: string | null;
  service_location_label: string | null;
  location_needs_review: boolean;
  client: { id: string; first_name: string | null; last_name: string | null; service_address: string | null } | null;
  property: { id: string; label: string; address: string; color?: string | null } | null;
  service: { id: string; kind: string; name: string; color: string | null } | null;
  assignees: JobAssignee[];
};

async function loadAssignees(supabase: any, jobIds: string[]) {
  if (!jobIds.length) return new Map<string, JobAssignee[]>();
  const { data: links } = await supabase
    .from("job_employees")
    .select("job_id, employee_id, scheduled_start, scheduled_end, profile:profiles!job_employees_employee_id_fkey(id, full_name)")
    .in("job_id", jobIds);
  const map = new Map<string, JobAssignee[]>();
  for (const l of links ?? []) {
    const arr = map.get(l.job_id) ?? [];
    const p = (l as any).profile;
    if (p) arr.push({ id: p.id, full_name: p.full_name, scheduled_start: (l as any).scheduled_start ?? null, scheduled_end: (l as any).scheduled_end ?? null });
    map.set(l.job_id, arr);
  }
  return map;
}

export const listJobs = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { from?: string; to?: string; hide_canceled?: boolean }) => input)
  .handler(async ({ data, context }): Promise<JobRow[]> => {
    let q = context.supabase
      .from("jobs")
      .select("id, service_address, service_location_label, location_needs_review, status, scheduled_start, scheduled_end, price_cents, notes, is_recurring, recurrence_rule, recurrence_end, published_at, open_spots, client:clients(id,first_name,last_name,service_address,color), property:client_properties!jobs_property_id_fkey(id,label,address,color), service:service_types(id,kind,name,color)")
      .order("scheduled_start", { ascending: true });
    // Overlap, not start: a cleaning that runs across days still shows its later cleaners.
    if (data.from) q = q.gt("scheduled_end", data.from);
    if (data.to) q = q.lt("scheduled_start", data.to);
    const { data: rows, error } = await q;
    if (error) throw new Error(error.message);
    const { data: isMgr } = await context.supabase.rpc("is_owner_or_manager");
    // Employees never see unpublished cleanings (the database enforces this too).
    let jobs = isMgr ? rows ?? [] : (rows ?? []).filter((j: any) => visibleToEmployees(j));
    // Schedules drop canceled cleanings for everyone assigned; the Jobs list keeps them as records.
    if (data.hide_canceled) jobs = jobs.filter((j: any) => showsOnSchedule(j));
    const [assigneeMap, canViewPricing] = await Promise.all([
      loadAssignees(context.supabase, jobs.map((j: any) => j.id)),
      resolveCanViewPricing(context),
    ]);
    return jobs.map((j: any) => ({
      ...j,
      price_cents: canViewPricing ? j.price_cents : null,
      assignees: assigneeMap.get(j.id) ?? [],
    })) as JobRow[];
  });

const createJobSchema = z.object({
  client_id: z.string().uuid(),
  property_id: z.string().uuid().nullable().optional(),
  property_type: z.string().trim().max(60).optional(),
  service_address: z.string().trim().max(400).optional(),
  service_type_id: z.string().uuid(),
  scheduled_start: z.string(),
  scheduled_end: z.string(),
  assigned_employee_ids: z.array(z.string().uuid()).default([]),
  notes: z.string().optional(),
  price_cents: z.number().int().nonnegative().optional(),
  is_recurring: z.boolean().default(false),
  /** When true, the chosen service/property type replace the property's saved defaults. */
  save_property_defaults: z.boolean().default(false),
  recurrence_rule: z.enum(["weekly", "biweekly", "every3weeks", "every4weeks", "monthly", "monthly_dow"]).nullable().optional(),
  /** null = open-ended series (auto-extends into future schedules) */
  recurrence_end: z.string().nullable().optional(),
});

export const checkConflicts = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { employee_ids: string[]; scheduled_start: string; scheduled_end: string; ignore_job_id?: string }) => input)
  .handler(async ({ data, context }) => {
    if (!data.employee_ids.length) return { conflicts: [] as { employee_id: string; job_id: string }[], timeOff: [] as { employee_id: string }[] };
    const { data: links } = await context.supabase
      .from("job_employees")
      .select("employee_id, scheduled_start, scheduled_end, job:jobs!inner(id, scheduled_start, scheduled_end, status)")
      .in("employee_id", data.employee_ids);
    const s = new Date(data.scheduled_start).getTime();
    const e = new Date(data.scheduled_end).getTime();
    const conflicts: { employee_id: string; job_id: string; scheduled_start: string; scheduled_end: string }[] = [];
    for (const l of links ?? []) {
      const j: any = (l as any).job;
      if (!j || j.status === "canceled" || j.id === data.ignore_job_id) continue;
      // Each cleaner is busy only for their own hours on a shared cleaning.
      const own = { start: (l as any).scheduled_start ?? j.scheduled_start, end: (l as any).scheduled_end ?? j.scheduled_end };
      const js = new Date(own.start).getTime();
      const je = new Date(own.end).getTime();
      if (js < e && je > s) conflicts.push({ employee_id: (l as any).employee_id, job_id: j.id, scheduled_start: own.start, scheduled_end: own.end });
    }
    // Time off that overlaps the new shift (owners/managers can read everyone's).
    const { data: off } = await context.supabase
      .from("employee_time_off")
      .select("employee_id")
      .in("employee_id", data.employee_ids)
      .lt("starts_at", data.scheduled_end)
      .gt("ends_at", data.scheduled_start);
    const timeOff = [...new Set((off ?? []).map((r: any) => r.employee_id as string))].map((employee_id) => ({ employee_id }));
    return { conflicts, timeOff };
  });

export const createJob = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => createJobSchema.parse(input))
  .handler(async ({ data, context }) => {
    const { data: prof } = await context.supabase.from("profiles").select("tenant_id").eq("id", context.userId).maybeSingle();
    if (!prof) throw new Error("No profile");
    const [{ data: st }, { data: tenant }] = await Promise.all([
      context.supabase.from("service_types").select("default_price_cents, sop_steps").eq("id", data.service_type_id).maybeSingle(),
      context.supabase.from("tenants").select("timezone").eq("id", prof.tenant_id).maybeSingle(),
    ]);
    let address = data.service_address?.trim() || null;
    let locationLabel: string | null = null;
    let propertyId = data.property_id ?? null;
    let propertyType: string;
    let savedServiceDefault: string | null = null;
    if (propertyId) {
      const { data: property, error } = await context.supabase.from("client_properties").select("address, label, property_type, default_service_type_id").eq("id", propertyId).eq("client_id", data.client_id).eq("tenant_id", prof.tenant_id).single();
      if (error || !property) throw new Error("Select a property belonging to this client");
      address = property.address.trim(); locationLabel = property.label;
      propertyType = requirePropertyType(property.property_type, data.property_type);
      savedServiceDefault = property.default_service_type_id ?? null;
    } else {
      if (!address) throw new Error("Select a service location before saving this appointment");
      const { data: existing, error: lookupError } = await context.supabase.from("client_properties")
        .select("id, label, property_type, default_service_type_id").eq("client_id", data.client_id).eq("tenant_id", prof.tenant_id)
        .eq("address", address).eq("is_active", true).limit(1).maybeSingle();
      if (lookupError) throw new Error(lookupError.message);
      propertyType = requirePropertyType(existing?.property_type, data.property_type);
      if (existing) { propertyId = existing.id; locationLabel = existing.label; savedServiceDefault = existing.default_service_type_id ?? null; }
      else {
        const { data: added, error: addError } = await context.supabase.from("client_properties")
          .insert({ tenant_id: prof.tenant_id, client_id: data.client_id, label: "Main address", address, property_type: propertyType, default_service_type_id: data.service_type_id })
          .select("id, label").single();
        if (addError) throw new Error(addError.message);
        propertyId = added.id; locationLabel = added.label;
        savedServiceDefault = data.service_type_id;
      }
    }
    // Remember this service for future scheduling when the property has no
    // default yet, or replace the saved defaults when the scheduler asked to.
    if (propertyId && (data.save_property_defaults || !savedServiceDefault)) {
      const defaultUpdates: { default_service_type_id: string; property_type?: string } = { default_service_type_id: data.service_type_id };
      if (data.save_property_defaults) defaultUpdates.property_type = propertyType;
      const { error: defaultError } = await context.supabase.from("client_properties").update(defaultUpdates).eq("id", propertyId);
      if (defaultError) throw new Error(defaultError.message);
    }
    if (!address) throw new Error("Select a service location before saving this appointment");
    const tz = (tenant as any)?.timezone || DEFAULT_TZ;
    const price = data.price_cents ?? st?.default_price_cents ?? 0;
    const steps = (st?.sop_steps as string[] | null) ?? [];

    // Build occurrences (wall-clock stable in the business timezone).
    const start0 = new Date(data.scheduled_start);
    const end0 = new Date(data.scheduled_end);
    const dur = end0.getTime() - start0.getTime();
    const occurrences: { start: Date; end: Date }[] = [{ start: start0, end: end0 }];
    const recurring = data.is_recurring && !!data.recurrence_rule;
    if (recurring) {
      const horizon = addMonthsISO(new Date().toISOString(), RECURRENCE_HORIZON_MONTHS);
      const seriesEnd = data.recurrence_end ? new Date(data.recurrence_end + "T23:59:59Z").toISOString() : null;
      const throughISO =
        seriesEnd && new Date(seriesEnd).getTime() < new Date(horizon).getTime() ? seriesEnd : horizon;
      for (const iso of generateOccurrences({
        anchorISO: start0.toISOString(),
        rule: data.recurrence_rule as RecurrenceRule,
        afterISO: start0.toISOString(),
        throughISO,
        tz,
      })) {
        const s = new Date(iso);
        occurrences.push({ start: s, end: new Date(s.getTime() + dur) });
      }
    }

    const groupId = recurring ? crypto.randomUUID() : null;
    const firstIds: string[] = [];

    for (const occ of occurrences) {
      const { data: job, error } = await context.supabase
        .from("jobs")
        .insert({
          tenant_id: prof.tenant_id,
          client_id: data.client_id,
          property_id: propertyId,
          property_type: propertyType,
          service_address: address,
          service_location_label: locationLabel,
          service_type_id: data.service_type_id,
          scheduled_start: occ.start.toISOString(),
          scheduled_end: occ.end.toISOString(),
          assigned_to: data.assigned_employee_ids[0] ?? null,
          notes: data.notes ?? null,
          price_cents: price,
          is_recurring: recurring,
          recurrence_rule: recurring ? data.recurrence_rule : null,
          recurrence_end: recurring ? (data.recurrence_end ?? null) : null,
          recurrence_group_id: groupId,
        })
        .select("id")
        .single();
      if (error) throw new Error(error.message);
      firstIds.push(job.id);
      if (data.assigned_employee_ids.length) {
        await context.supabase.from("job_employees").insert(
          data.assigned_employee_ids.map((eid) => ({ tenant_id: prof.tenant_id, job_id: job.id, employee_id: eid })),
        );
      }
      if (steps.length) {
        await context.supabase.from("job_sop_items").insert(
          steps.map((label, i) => ({ tenant_id: prof.tenant_id, job_id: job.id, position: i, label })),
        );
      }
    }
    return { id: firstIds[0], count: firstIds.length };
  });


export const toggleSopItem = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ id: z.string().uuid(), completed: z.boolean(), at: z.string().datetime({ offset: true }).optional() }).parse(input))
  .handler(async ({ data, context }) => {
    const { data: isMgr } = await context.supabase.rpc("is_owner_or_manager" as never);
    if (!isMgr) {
      // A cleaner's own tick: the database checks it is theirs and still inside
      // their allowed time (up to 5 minutes after their own Leaving), stamps
      // when it was made and records it in the permanent history.
      const { error } = await (context.supabase as any).rpc("set_my_checklist_item", {
        _item: data.id, _completed: data.completed, _at: data.at ?? null,
      });
      if (error) throw new Error(error.message);
      return { ok: true };
    }
    // Owner/manager change: saved as an audited correction by the database.
    const { data: updated, error } = await context.supabase
      .from("job_sop_items").update({ completed: data.completed }).eq("id", data.id).select("id");
    if (error) throw new Error(error.message);
    if (!updated?.length) throw new Error("That checklist item isn't yours to change");
    return { ok: true };
  });

/** A cleaner's own checklist lines on one cleaning (for the Leaving reminder). */
export const getMyChecklistItems = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ job_id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const { data: rows, error } = await context.supabase
      .from("job_sop_items").select("id, completed").eq("job_id", data.job_id).eq("employee_id", context.userId);
    if (error) throw new Error(error.message);
    return (rows ?? []) as { id: string; completed: boolean }[];
  });

export const getJob = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { id: string }) => input)
  .handler(async ({ data, context }) => {
    // Client CPNI (email/phone/billing address) is not column-readable via the
    // Data API; it is merged in below through the permission-checked RPC.
    const { data: job, error } = await context.supabase
      .from("jobs")
      .select("*, client:clients(id, first_name, last_name, service_address, color), property:client_properties!jobs_property_id_fkey(id,label,address,color), service:service_types(*), sop:job_sop_items(*)")
      .eq("id", data.id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!job) return null;
    // Everyone sees the schedule, but only assigned cleaners (and owners/managers) may open an appointment.
    const [{ data: reviewer, error: reviewerError }, { data: assignedLinks, error: linkError }] = await Promise.all([
      context.supabase.rpc("is_owner_or_manager" as never),
      context.supabase.from("job_employees").select("id, employee_id, scheduled_start, scheduled_end").eq("job_id", data.id),
    ]);
    if (reviewerError) throw new Error(reviewerError.message);
    if (linkError) throw new Error(linkError.message);
    if (!canOpenAppointment({
      viewerId: context.userId,
      isReviewer: !!reviewer,
      assigneeIds: (assignedLinks ?? []).map((l) => l.employee_id),
      assignedTo: (job as { assigned_to?: string | null }).assigned_to,
    })) throw new Error("This appointment belongs to another cleaner, so it can't be opened.");
    // A cleaner sees their own hours on a shared cleaning; owners/managers see the cleaning's time.
    const ownLink = (assignedLinks ?? []).find((l: any) => l.employee_id === context.userId) as any;
    if (!reviewer && ownLink?.scheduled_start && ownLink?.scheduled_end) {
      job.scheduled_start = ownLink.scheduled_start;
      job.scheduled_end = ownLink.scheduled_end;
    }
    const { data: ownConfirmation, error: confirmationError } = await context.supabase
      .from("job_sop_confirmations").select("job_id, employee_id, confirmed_at")
      .eq("job_id", data.id).eq("employee_id", context.userId).maybeSingle();
    if (confirmationError) throw new Error(confirmationError.message);
    job.sop_confirmed_at = ownSopConfirmation(ownConfirmation ? [ownConfirmation] : [], data.id, context.userId);
    job.sop_confirmed_by = ownConfirmation ? context.userId : null;
    const contact = job.client_id
      ? await clientContact(context.supabase, job.client_id)
      : null;
    type JobClient = {
      id: string;
      first_name: string | null;
      last_name: string | null;
      service_address: string | null;
      color: string | null;
      client_sop: string | null;
      email: string | null;
      phone: string | null;
      billing_address: string | null;
    };
    let propertySop: string | null = null;
    if ((job as { property_id?: string | null }).property_id) {
      const { data: prop } = await (context.supabase as any)
        .from("client_properties").select("sop").eq("id", (job as any).property_id).maybeSingle();
      propertySop = prop?.sop?.trim() ? prop.sop : null;
    }
    const jobClient: JobClient | null = job.client
      ? {
          ...(job.client as Omit<JobClient, "email" | "phone" | "billing_address" | "client_sop">),
          email: contact?.email ?? null,
          phone: contact?.phone ?? null,
          billing_address: contact?.billing_address ?? null,
          client_sop: propertySop ?? contact?.client_sop ?? null,
        }
      : null;
    const [{ data: links }, { data: specs }, { data: clientNotes }] = await Promise.all([
      context.supabase
        .from("job_employees")
        .select("employee_id, scheduled_start, scheduled_end, profile:profiles!job_employees_employee_id_fkey(id, full_name)")
        .eq("job_id", data.id),
      job.client_id
        ? context.supabase
            .from("property_specs")
            .select("key_location, access_notes, pets, parking_notes, special_instructions")
            .eq("client_id", job.client_id)
            .maybeSingle()
        : Promise.resolve({ data: null }),
      job.client_id
        ? context.supabase
            .from("client_notes")
            .select("id, note, created_at")
            .eq("client_id", job.client_id)
            .order("created_at", { ascending: false })
            .limit(5)
        : Promise.resolve({ data: [] as Array<{ id: string; note: string; created_at: string }> }),
    ]);
    const assignees: JobAssignee[] = (links ?? []).filter((l: any) => l.profile).map((l: any) => ({
      ...l.profile,
      scheduled_start: reviewer ? l.scheduled_start ?? null : null,
      scheduled_end: reviewer ? l.scheduled_end ?? null : null,
    }));
    const canViewPricing = await resolveCanViewPricing(context);

    // Per-cleaner checklists: rows with employee_id set belong to that cleaner;
    // rows with employee_id NULL are the shared template / legacy records.
    type SopItem = {
      id: string; position: number; label: string; label_uk?: string | null;
      completed: boolean; completed_at: string | null; completed_by: string | null;
      employee_id: string | null;
    };
    let sopRows = ((job as { sop?: SopItem[] }).sop ?? []) as SopItem[];
    const isMgr = reviewer;
    let sopByEmployee: { employee_id: string; name: string; items: SopItem[] }[] | null = null;
    let sopEvents: (ChecklistEvent & { actor_name: string | null })[] = [];
    let sopLocked = false;
    let sopLocksAt: string | null = null;
    let sopState: "ready" | "none" | "not_recorded" = "ready";

    if (isMgr) {
      // Admin view: each cleaner's own copy, plus the permanent check/uncheck history.
      const byEmp = new Map<string, SopItem[]>();
      for (const r of sopRows) {
        if (!r.employee_id) continue;
        if (!byEmp.has(r.employee_id)) byEmp.set(r.employee_id, []);
        byEmp.get(r.employee_id)!.push(r);
      }
      const { data: events, error: eventsError } = await (context.supabase as any)
        .from("job_sop_item_events")
        .select("id, item_id, employee_id, actor_id, completed, is_correction, created_at, recorded_at")
        .eq("job_id", data.id).order("created_at", { ascending: true }).order("id", { ascending: true });
      if (eventsError) throw new Error(eventsError.message);
      const ids = new Set<string>([...byEmp.keys()]);
      for (const e of (events ?? []) as ChecklistEvent[]) if (e.actor_id) ids.add(e.actor_id);
      const names = new Map<string, string>();
      if (ids.size) {
        const { data: profs } = await context.supabase.from("profiles").select("id, full_name").in("id", [...ids]);
        for (const p of profs ?? []) names.set(p.id, p.full_name ?? "Cleaner");
      }
      sopEvents = ((events ?? []) as ChecklistEvent[]).map((e) => ({ ...e, actor_name: e.actor_id ? names.get(e.actor_id) ?? "Former team member" : null }));
      if (byEmp.size) {
        sopByEmployee = [...byEmp.entries()].map(([employee_id, items]) => ({
          employee_id,
          name: names.get(employee_id) ?? "Cleaner",
          items,
        }));
      }
      // Shared rows are only the hidden template, unless older ticks were saved on them.
      const shared = sopRows.filter((r) => !r.employee_id);
      sopRows = shared.some((r) => r.completed) ? shared : [];
    } else {
      // Cleaner view: the database gives every assigned cleaner their own copy
      // (and refuses once the checklist is a read-only record); show only theirs.
      const { data: ensured, error: ensureError } = await (context.supabase as any).rpc("ensure_my_job_checklist", { _job: data.id });
      if (ensureError) throw new Error("Couldn't load your checklist. Check your connection and try again.");
      const { data: mine, error: mineError } = await context.supabase
        .from("job_sop_items")
        .select("id, position, label, label_uk, completed, completed_at, completed_by, employee_id")
        .eq("job_id", data.id).eq("employee_id", context.userId).order("position", { ascending: true });
      if (mineError) throw new Error("Couldn't load your checklist. Check your connection and try again.");
      sopRows = (mine ?? []) as SopItem[];
      sopLocked = !!(ensured as { locked?: boolean } | null)?.locked;
      sopLocksAt = (ensured as { locks_at?: string | null } | null)?.locks_at ?? null;
      sopState = cleanerChecklistState({ ownCount: sopRows.length, templateCount: Number((ensured as { template_count?: number } | null)?.template_count ?? 0) });
    }

    return {
      ...job,
      capture_assignment_id: ownLink?.id ?? null,
      sop: sopRows,
      sopByEmployee,
      sopEvents,
      sopLocked,
      sopLocksAt,
      sopState,
      client: jobClient,
      price_cents: canViewPricing ? job.price_cents : null,
      assignees,
      property_specs: specs ?? null,
      client_notes: clientNotes ?? [],
    };
  });

export const updateJobStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { id: string; status: "scheduled" | "in_progress" | "completed" | "canceled"; notify_on_publish?: boolean }) => input)
  .handler(async ({ data, context }) => {
    const nowIso = new Date().toISOString();
    const patch =
      data.status === "in_progress"
        ? { status: data.status, actual_start: nowIso }
        : data.status === "completed"
          ? { status: data.status, actual_end: nowIso }
          : { status: data.status };
    // A chosen cancellation is queued first; nothing is texted until Publish.
    let queuedCancelId: string | null = null;
    const { data: isMgr } = data.status === "canceled" && data.notify_on_publish ? await context.supabase.rpc("is_owner_or_manager") : { data: false };
    if (isMgr) {
      const { loadCancelTextJob, queueCancellationNotice } = await import("@/lib/cancel-text.server");
      const before = await loadCancelTextJob(data.id);
      if (before) queuedCancelId = await queueCancellationNotice(before, context.userId);
    }
    const { error } = await context.supabase.from("jobs").update(patch).eq("id", data.id);
    if (error) {
      if (queuedCancelId) {
        const { discardQueuedCancellation } = await import("@/lib/cancel-text.server");
        await discardQueuedCancellation(queuedCancelId).catch(() => undefined);
      }
      throw new Error(error.message);
    }
    return { ok: true, cancelPending: !!queuedCancelId };
  });

/** Who would be texted if this cleaning were canceled now (owner/manager only). Sends nothing. */
export const previewCancelTexts = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { id: string }) => input)
  .handler(async ({ data, context }) => {
    const { data: isMgr } = await context.supabase.rpc("is_owner_or_manager");
    if (!isMgr) return { names: [] as string[] };
    const { loadCancelTextJob, cancelTextRecipients } = await import("@/lib/cancel-text.server");
    return { names: await cancelTextRecipients(await loadCancelTextJob(data.id)) };
  });

/** Owners/managers: cancellation texts waiting for this week's Publish. */
export const countPendingCancelNotices = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { from: string; to: string }) => input)
  .handler(async ({ data, context }) => {
    const { data: isMgr } = await context.supabase.rpc("is_owner_or_manager");
    if (!isMgr) return { count: 0 };
    const { data: rows, error } = await (context.supabase as any).from("schedule_cancel_notices")
      .select("id").is("processed_at", null)
      .gte("scheduled_start", data.from).lt("scheduled_start", data.to);
    if (error) throw new Error(error.message);
    return { count: (rows ?? []).length };
  });

export const moveJob = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { id: string; scheduled_start: string; scheduled_end: string }) => input)
  .handler(async ({ data, context }) => {
    const { error } = await context.supabase
      .from("jobs")
      .update({ scheduled_start: data.scheduled_start, scheduled_end: data.scheduled_end })
      .eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const publishSchedule = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({
      from: z.string(),
      to: z.string(),
      notify: z.enum(["everyone", "impacted", "none"]).default("impacted"),
      client_channel: z.enum(["none", "email", "sms"]).default("none"),
    }).parse(input),
  )
  .handler(async ({ data, context }) => {
    // Noted before publishing so the team's SCHEDULE CHANGE email and text cover exactly these cleanings.
    const { draftJobIds, announceScheduleChange } = await import("@/lib/schedule-change.server");
    const draftIds = data.notify === "none" ? [] : await draftJobIds(context.supabase, data.from, data.to);
    const { data: res, error } = await context.supabase.rpc("publish_schedule" as never, {
      _from: data.from, _to: data.to, _notify: data.notify, _client_channel: data.client_channel,
    } as never);
    if (error) throw new Error(error.message);
    const r = (res ?? {}) as { count?: number; drafts?: number };
    let notice: import("@/lib/schedule-change").ScheduleChangeOutcome | null = null;
    if (r.count && draftIds.length) {
      try {
        const { data: prof } = await context.supabase.from("profiles").select("tenant_id").eq("id", context.userId).maybeSingle();
        if (prof?.tenant_id) notice = await announceScheduleChange({ tenantId: prof.tenant_id, actorId: context.userId, notify: data.notify, jobIds: draftIds });
      } catch (e) {
        // The schedule is already published; a messaging problem must not report the publish as failed.
        console.error("Schedule change messages failed", e);
        notice = { texted: [], emailed: [], missed: [{ name: "the team", reason: "messages could not be sent" }] };
      }
    }
    let cancelText: import("@/lib/cancel-text.server").PendingCancelTextResult | null = null;
    if (data.notify !== "none") {
      try {
        const { data: prof } = await context.supabase.from("profiles").select("tenant_id").eq("id", context.userId).maybeSingle();
        if (prof?.tenant_id) {
          const { sendPendingCancellationTexts } = await import("@/lib/cancel-text.server");
          cancelText = await sendPendingCancellationTexts({ tenantId: prof.tenant_id, actorId: context.userId, from: data.from, to: data.to });
        }
      } catch (e) {
        // Publishing succeeded; report a messaging problem without rolling it back.
        console.error("Cancellation texts failed", e);
        cancelText = { texted: [], skipped: [{ name: "affected cleaners", reason: "could not be sent" }], processed: 0 };
      }
    }
    return { count: r.count ?? 0, drafts: r.drafts ?? 0, notice, cancelText, cancelCount: cancelText?.processed ?? 0 };
  });

export const listUnavailability = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { from: string; to: string }) => input)
  .handler(async ({ data, context }) => {
    const { data: rows, error } = await context.supabase
      .from("employee_unavailability")
      .select("id, employee_id, starts_at, ends_at, all_day, reason")
      .gte("starts_at", data.from)
      .lt("starts_at", data.to);
    if (error) throw new Error(error.message);
    return rows ?? [];
  });

/** Owner/manager action: top up recurring series into future schedules now. */
export const extendRecurringNow = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data: prof } = await context.supabase
      .from("profiles").select("tenant_id").eq("id", context.userId).maybeSingle();
    if (!prof?.tenant_id) throw new Error("No workspace");
    const { extendRecurringSeries } = await import("@/lib/recurrence.server");
    return await extendRecurringSeries(context.supabase, { tenantId: prof.tenant_id, maxGroups: 100 });
  });

/**
 * Owner/manager action: remove a scheduled shift.
 * When employee_id is given and other people are still assigned to the same
 * shift, only that person is taken off it — the shift stays for everyone else.
 */
export const deleteJob = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { id: string; employee_id?: string; notify_on_publish?: boolean }) => input)
  .handler(async ({ data, context }) => {
    if (data.employee_id) {
      const { data: links } = await context.supabase
        .from("job_employees")
        .select("employee_id")
        .eq("job_id", data.id);
      const others = (links ?? []).filter((l: any) => l.employee_id !== data.employee_id);
      if (others.length) {
        const { error: unErr } = await context.supabase
          .from("job_employees")
          .delete()
          .eq("job_id", data.id)
          .eq("employee_id", data.employee_id);
        if (unErr) throw new Error(unErr.message);
        const { data: job } = await context.supabase
          .from("jobs")
          .select("assigned_to")
          .eq("id", data.id)
          .maybeSingle();
        if ((job as any)?.assigned_to === data.employee_id) {
          await context.supabase
            .from("jobs")
            .update({ assigned_to: (others[0] as any).employee_id })
            .eq("id", data.id);
        }
        return { ok: true, unassigned: true as const };
      }
    }
    // Deleting a published cleaning can queue the same cancellation text, but it
    // remains silent until the owner publishes this week.
    const { data: isMgr } = await context.supabase.rpc("is_owner_or_manager");
    const { loadCancelTextJob, queueCancellationNotice, discardQueuedCancellation } = await import("@/lib/cancel-text.server");
    // Checklist work is a permanent record: stop before anything is removed.
    const { data: kept, error: keptError } = await (context.supabase as any)
      .from("job_sop_item_events").select("id").eq("job_id", data.id).limit(1);
    if (keptError) throw new Error(keptError.message);
    if (kept?.length && isMgr) {
      const { data: tenantRow } = await context.supabase.from("jobs").select("tenant:tenants(is_practice)").eq("id", data.id).maybeSingle();
      if (!(tenantRow as any)?.tenant?.is_practice) throw new Error("This cleaning has saved checklist history, which is kept as a permanent record, so it can't be deleted. Cancel it instead.");
    }
    let queuedCancelId: string | null = null;
    if (isMgr && data.notify_on_publish) {
      const before = await loadCancelTextJob(data.id);
      if (before) queuedCancelId = await queueCancellationNotice(before, context.userId);
    }
    try {
      await context.supabase.from("job_employees").delete().eq("job_id", data.id);
      await context.supabase.from("job_sop_items").delete().eq("job_id", data.id);
      const { error } = await context.supabase.from("jobs").delete().eq("id", data.id);
      if (error) throw new Error(error.message);
    } catch (e) {
      if (queuedCancelId) await discardQueuedCancellation(queuedCancelId).catch(() => undefined);
      throw e;
    }
    return { ok: true, unassigned: false as const, cancelPending: !!queuedCancelId };
  });

/**
 * Paste a copied shift onto a team member. When the same cleaning already
 * exists (same client, property, service, day and overlapping time) the
 * cleaner joins it, so one cleaning stays one job and one invoice. A new job
 * is created only when nothing matches, or when mode is "new" (Duplicate job).
 */
export const duplicateJobToEmployee = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({
      id: z.string().uuid(),
      employee_id: z.string().uuid(),
      scheduled_start: z.string().datetime({ offset: true }).optional(),
      scheduled_end: z.string().datetime({ offset: true }).optional(),
      mode: z.enum(["auto", "new"]).default("auto"),
    }).parse(input),
  )
  .handler(async ({ data, context }) => {
    const sb = context.supabase as any;
    const { data: allowed } = await sb.rpc("is_owner_or_manager");
    if (!allowed) throw new Error("Only owners and managers can copy shifts");
    return placeCleanerOnCleaning(sb, data);
  });


type LocationOverride = { client_id: string; property_id: string; service_address: string; service_location_label: string | null; price_cents: number };
type PlaceInput = { id: string; employee_id: string; scheduled_start?: string; scheduled_end?: string; mode: "auto" | "new"; exclude_source?: boolean; location?: LocationOverride };
type PlaceResult = { result: "already" | "added" | "created"; id: string; cleaner: string; client: string; start: string; cleaning?: CleanerHoursResult | null };

/**
 * Put a cleaner on a cleaning at the given hours: join the matching cleaning
 * (same client/property/service/day, overlapping) or create one. Joining with
 * different hours gives that cleaner their own hours without moving anyone else.
 */
async function placeCleanerOnCleaning(sb: any, data: PlaceInput): Promise<PlaceResult> {
    const { data: src, error: srcErr } = await sb
      .from("jobs")
      .select("id, tenant_id, client_id, property_id, service_address, service_location_label, service_type_id, scheduled_start, scheduled_end, notes, price_cents, client:clients(first_name, last_name)")
      .eq("id", data.id)
      .maybeSingle();
    if (srcErr) throw new Error(srcErr.message);
    if (!src) throw new Error("Shift not found");
    if (data.location) {
      const { data: c } = await sb.from("clients").select("first_name, last_name").eq("id", data.location.client_id).maybeSingle();
      Object.assign(src, { ...data.location, client: c ?? null });
    }

    const roster = await staffDirectory(sb);
    const emp = roster.find((m) => m.id === data.employee_id);
    if (!emp || emp.tenant_id !== src.tenant_id) throw new Error("That cleaner isn't on your team");
    if (emp.is_active === false) throw new Error(`${emp.full_name ?? "That team member"} is no longer active`);
    const cleanerName = emp.full_name ?? "Cleaner";
    const clientName = [src.client?.first_name, src.client?.last_name].filter(Boolean).join(" ").trim() || src.service_location_label || "this client";

    const start = data.scheduled_start ?? src.scheduled_start;
    const end = data.scheduled_end ?? src.scheduled_end;

    if (data.mode === "auto" && src.client_id) {
      const { data: tenant } = await sb.from("tenants").select("timezone").eq("id", src.tenant_id).maybeSingle();
      const tz = tenant?.timezone || DEFAULT_TZ;
      let q = sb.from("jobs")
        .select("id, client_id, property_id, service_type_id, status, scheduled_start, scheduled_end, assigned_to, links:job_employees(employee_id)")
        .eq("tenant_id", src.tenant_id).eq("client_id", src.client_id).neq("status", "canceled")
        .lt("scheduled_start", end).gt("scheduled_end", start);
      if (data.exclude_source) q = q.neq("id", src.id);
      q = src.property_id ? q.eq("property_id", src.property_id) : q.is("property_id", null);
      const { data: rows, error: cErr } = await q;
      if (cErr) throw new Error(cErr.message);
      const candidates: Array<PasteCandidate & { assigned_to: string | null }> = (rows ?? []).map((r: any) => ({
        ...r, assignee_ids: (r.links ?? []).map((l: any) => l.employee_id),
      }));
      const match = findPasteTarget(src, { start, end, dayKey: dayKeyTZ(start, tz) }, candidates, (iso) => dayKeyTZ(iso, tz)) as (typeof candidates)[number] | null;
      if (match) {
        if (match.assignee_ids.includes(data.employee_id)) {
          return { result: "already" as const, id: match.id, cleaner: cleanerName, client: clientName, start: match.scheduled_start };
        }
        const { error: insErr } = await sb.from("job_employees")
          .insert({ tenant_id: src.tenant_id, job_id: match.id, employee_id: data.employee_id });
        if (insErr) {
          if ((insErr as any).code === "23505") return { result: "already" as const, id: match.id, cleaner: cleanerName, client: clientName, start: match.scheduled_start };
          throw new Error(insErr.message);
        }
        if (!match.assigned_to) await sb.from("jobs").update({ assigned_to: data.employee_id }).eq("id", match.id);
        let cleaning: CleanerHoursResult | null = null;
        if (Date.parse(match.scheduled_start) !== Date.parse(start) || Date.parse(match.scheduled_end) !== Date.parse(end)) {
          cleaning = await setHoursRpc(sb, match.id, data.employee_id, start, end);
        }
        return { result: "added" as const, id: match.id, cleaner: cleanerName, client: clientName, start, cleaning };
      }
    }

    const { data: job, error } = await sb
      .from("jobs")
      .insert({
        tenant_id: src.tenant_id,
        client_id: src.client_id,
        property_id: src.property_id,
        service_address: src.service_address,
        service_location_label: src.service_location_label,
        service_type_id: src.service_type_id,
        scheduled_start: start,
        scheduled_end: end,
        notes: src.notes,
        price_cents: src.price_cents,
        assigned_to: data.employee_id,
      })
      .select("id")
      .single();
    if (error) throw new Error(error.message);

    await sb.from("job_employees").insert({ tenant_id: src.tenant_id, job_id: job.id, employee_id: data.employee_id });

    const { data: allSteps } = await sb.from("job_sop_items").select("position, label, label_uk").eq("job_id", data.id).is("employee_id", null).order("position");
    // Copy the checklist once, not each cleaner's personal copy.
    const seen = new Set<string>();
    const steps = (allSteps ?? []).filter((s: any) => { const k = `${s.position}|${s.label}`; if (seen.has(k)) return false; seen.add(k); return true; });
    if (steps.length) {
      await sb.from("job_sop_items").insert(
        steps.map((s: any) => ({ tenant_id: src.tenant_id, job_id: job.id, position: s.position, label: s.label, label_uk: s.label_uk ?? null })),
      );
    }
    return { result: "created" as const, id: job.id as string, cleaner: cleanerName, client: clientName, start };
}

export type CleanerHoursResult = { single: boolean; grew: boolean; old_start: string; old_end: string; new_start: string; new_end: string };

async function setHoursRpc(sb: any, jobId: string, employeeId: string, start: string, end: string): Promise<CleanerHoursResult> {
  const { data, error } = await sb.rpc("set_cleaner_hours", { _job: jobId, _employee: employeeId, _start: start, _end: end });
  if (error) throw new Error(error.message);
  return data as CleanerHoursResult;
}

/**
 * Owner/manager: change one cleaner's hours on a cleaning. Everyone else keeps
 * their hours; the cleaning's overall time only grows, and `grew` says so.
 */
export const setCleanerHours = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({
      job_id: z.string().uuid(),
      employee_id: z.string().uuid(),
      scheduled_start: z.string().datetime({ offset: true }),
      scheduled_end: z.string().datetime({ offset: true }),
    }).parse(input),
  )
  .handler(async ({ data, context }) => setHoursRpc(context.supabase, data.job_id, data.employee_id, data.scheduled_start, data.scheduled_end));

/**
 * Owner/manager: move one cleaner of a shared cleaning to another day.
 * "same" keeps them on this cleaning (one invoice across days); "separate"
 * moves them onto that day's cleaning (its own invoice) and off this one.
 */
export const moveCleanerToDay = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({
      job_id: z.string().uuid(),
      employee_id: z.string().uuid(),
      scheduled_start: z.string().datetime({ offset: true }),
      scheduled_end: z.string().datetime({ offset: true }),
      invoice: z.enum(["same", "separate"]),
    }).parse(input),
  )
  .handler(async ({ data, context }) => {
    const sb = context.supabase as any;
    const { data: allowed } = await sb.rpc("is_owner_or_manager");
    if (!allowed) throw new Error("Only owners and managers can change the schedule");
    if (data.invoice === "same") {
      const cleaning = await setHoursRpc(sb, data.job_id, data.employee_id, data.scheduled_start, data.scheduled_end);
      return { result: "same" as const, cleaning };
    }
    const detach = await prepareDetach(sb, data.job_id, data.employee_id,
      "This cleaner already recorded time, photos or checklist work on this day, so they stay on it. Paste them onto the other day instead.");
    const placed = await placeCleanerOnCleaning(sb, {
      id: data.job_id, employee_id: data.employee_id,
      scheduled_start: data.scheduled_start, scheduled_end: data.scheduled_end,
      mode: "auto", exclude_source: true,
    });
    await detach();
    return { result: "separate" as const, placed, cleaning: placed.cleaning ?? null };
  });

/**
 * Check a cleaner can leave a shared cleaning (no recorded work), and return
 * the step that takes them off it once they've been placed elsewhere.
 */
async function prepareDetach(sb: any, jobId: string, employeeId: string, workedMessage: string) {
  const { data: job, error } = await sb.from("jobs").select("id, assigned_to, status").eq("id", jobId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!job) throw new Error("Appointment not found");
  const [links, visits, times, photos, confirmations, checked] = await Promise.all([
    sb.from("job_employees").select("employee_id").eq("job_id", jobId),
    sb.from("job_visits").select("id").eq("job_id", jobId).eq("employee_id", employeeId).limit(1),
    sb.from("time_entries").select("id").eq("job_id", jobId).eq("user_id", employeeId).limit(1),
    sb.from("job_photos").select("id").eq("job_id", jobId).eq("uploaded_by", employeeId).limit(1),
    sb.from("job_sop_confirmations").select("job_id").eq("job_id", jobId).eq("employee_id", employeeId).limit(1),
    sb.from("job_sop_item_events").select("id").eq("job_id", jobId).eq("employee_id", employeeId).limit(1),
  ]);
  for (const r of [links, visits, times, photos, confirmations, checked]) if (r.error) throw new Error(r.error.message);
  const current: string[] = (links.data ?? []).map((l: any) => l.employee_id);
  if (!current.includes(employeeId)) throw new Error("That cleaner is not on this appointment");
  if ([visits, times, photos, confirmations, checked].some((r) => (r.data ?? []).length)) throw new Error(workedMessage);
  return async () => {
    const plan = planAssigneeChange(current, current.filter((id) => id !== employeeId), job.assigned_to ?? null);
    const { error: delErr } = await sb.from("job_employees").delete().eq("job_id", jobId).eq("employee_id", employeeId);
    if (delErr) throw new Error(delErr.message);
    await sb.from("job_sop_items").delete().eq("job_id", jobId).eq("employee_id", employeeId).eq("completed", false);
    if (plan.primary !== (job.assigned_to ?? null)) {
      const { error: upErr } = await sb.from("jobs").update({ assigned_to: plan.primary }).eq("id", jobId);
      if (upErr) throw new Error(upErr.message);
    }
  };
}

/**
 * Owner/manager: change which client and property a scheduled cleaning is for.
 * "all" changes the whole cleaning for everyone on it; "this" moves only one
 * cleaner onto a cleaning for the new client (joining a matching one that day).
 */
export const changeJobClient = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({
      id: z.string().uuid(),
      employee_id: z.string().uuid(),
      client_id: z.string().uuid(),
      property_id: z.string().uuid(),
      scope: z.enum(["all", "this"]),
    }).parse(input),
  )
  .handler(async ({ data, context }) => {
    const sb = context.supabase as any;
    const { data: allowed } = await sb.rpc("is_owner_or_manager");
    if (!allowed) throw new Error("Only owners and managers can change the schedule");
    const { data: job, error } = await sb.from("jobs")
      .select("id, tenant_id, status, client_id, property_id, service_type_id, scheduled_start, scheduled_end").eq("id", data.id).maybeSingle();
    if (error) throw new Error(error.message);
    if (!job) throw new Error("Appointment not found");
    if (job.status !== "scheduled") throw new Error("This cleaning has already started or finished, so its client can't be changed here");
    const { data: property } = await sb.from("client_properties")
      .select("id, address, label, price_cents, pricing_type, client:clients(first_name, last_name)")
      .eq("id", data.property_id).eq("client_id", data.client_id).eq("tenant_id", job.tenant_id).maybeSingle();
    if (!property) throw new Error("Select a property belonging to that client");
    if (!property.address?.trim()) throw new Error("That property has no service address yet. Add one on the client page first");
    const { data: st } = await sb.from("service_types").select("default_price_cents").eq("id", job.service_type_id).maybeSingle();
    const location: LocationOverride = {
      client_id: data.client_id,
      property_id: property.id,
      service_address: property.address.trim(),
      service_location_label: property.label ?? null,
      price_cents: newJobPriceCents(property) ?? st?.default_price_cents ?? 0,
    };
    const clientName = [property.client?.first_name, property.client?.last_name].filter(Boolean).join(" ").trim() || property.label || "the new client";
    const { data: links } = await sb.from("job_employees").select("employee_id, scheduled_start, scheduled_end").eq("job_id", data.id);
    const shared = (links ?? []).length > 1;

    if (data.scope === "all" || !shared) {
      if (job.client_id === data.client_id && job.property_id === data.property_id) return { result: "unchanged" as const, client: clientName };
      const { error: upErr } = await sb.from("jobs").update({ ...location, location_needs_review: false }).eq("id", data.id);
      if (upErr) throw new Error(upErr.message);
      return { result: "all" as const, client: clientName };
    }

    const link = (links ?? []).find((l: any) => l.employee_id === data.employee_id);
    const detach = await prepareDetach(sb, data.id, data.employee_id,
      "This cleaner already recorded time, photos or checklist work on this cleaning, so they stay on it.");
    const placed = await placeCleanerOnCleaning(sb, {
      id: data.id, employee_id: data.employee_id,
      scheduled_start: link?.scheduled_start ?? job.scheduled_start,
      scheduled_end: link?.scheduled_end ?? job.scheduled_end,
      mode: "auto", exclude_source: true, location,
    });
    await detach();
    return { result: "this" as const, client: clientName, placed };
  });

/**
 * Owner/manager action: close jobs that weren't marked complete in the field.
 * Marking a job completed creates its draft invoice automatically (DB trigger).
 */
export const closeJobs = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ ids: z.array(z.string().uuid()).min(1).max(200) }).parse(input))
  .handler(async ({ data, context }) => {
    const { data: isMgr } = await context.supabase.rpc("is_owner_or_manager" as any);
    if (!isMgr) throw new Error("Only owners and managers can close jobs");
    const { data: open } = await context.supabase
      .from("jobs")
      .select("id, scheduled_end")
      .in("id", data.ids)
      .in("status", ["scheduled", "in_progress"]);
    let closed = 0;
    for (const j of open ?? []) {
      // End time at this job only (open visits) so hours land on the invoice; day clocks keep running.
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      await (supabaseAdmin as any).from("job_visits").update({ left_at: new Date().toISOString() })
        .eq("job_id", (j as any).id).is("left_at", null);
      const { error } = await context.supabase
        .from("jobs")
        .update({ status: "completed", actual_end: (j as any).scheduled_end })
        .eq("id", (j as any).id);
      if (error) throw new Error(error.message);
      closed++;
    }
    return { closed };
  });

export const confirmJobSop = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ job_id: z.string().uuid(), confirmed: z.boolean() }).parse(input),
  )
  .handler(async ({ data, context }) => {
    const { error } = await context.supabase.rpc("confirm_job_sop" as never, {
      _job: data.job_id, _confirmed: data.confirmed,
    } as never);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

/** Change only this visit, or explicitly selected scheduled future series visits. */
export const updateJobLocation = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ id: z.string().uuid(), property_id: z.string().uuid(), scope: z.enum(["this", "future"]) }).parse(input))
  .handler(async ({ data, context }) => {
    const { data: allowed } = await context.supabase.rpc("is_owner_or_manager");
    if (!allowed) throw new Error("Only owners and managers can change locations");
    const { data: job, error } = await context.supabase.from("jobs").select("client_id, tenant_id, recurrence_group_id, scheduled_start").eq("id", data.id).single();
    if (error || !job) throw new Error("Appointment not found");
    const { data: property } = await context.supabase.from("client_properties").select("id, address, label").eq("id", data.property_id).eq("client_id", job.client_id).eq("tenant_id", job.tenant_id).single();
    if (!property?.address.trim()) throw new Error("Select a property with a service address");
    let q = context.supabase.from("jobs").update({ property_id: property.id, service_address: property.address, service_location_label: property.label });
    if (data.scope === "future" && job.recurrence_group_id) q = q.eq("recurrence_group_id", job.recurrence_group_id).gte("scheduled_start", job.scheduled_start).eq("status", "scheduled");
    else q = q.eq("id", data.id);
    const { error: saveError } = await q;
    if (saveError) throw new Error(saveError.message);
    return { ok: true };
  });

/**
 * Owner/manager action: add, remove or swap the cleaners on an appointment
 * (or this and later scheduled visits in its repeating series).
 * Cleaners who already recorded work on a visit stay on it so their time,
 * photos and checklist are never orphaned.
 */
export const updateJobAssignees = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({
      id: z.string().uuid(),
      employee_ids: z.array(z.string().uuid()).max(20),
      scope: z.enum(["this", "future"]).default("this"),
    }).parse(input),
  )
  .handler(async ({ data, context }) => {
    const sb = context.supabase as any;
    const { data: allowed } = await sb.rpc("is_owner_or_manager");
    if (!allowed) throw new Error("Only owners and managers can change cleaners");
    const { data: job, error } = await sb.from("jobs")
      .select("id, tenant_id, recurrence_group_id, scheduled_start, status").eq("id", data.id).single();
    if (error || !job) throw new Error("Appointment not found");
    if (job.status === "canceled") throw new Error("This appointment was canceled");

    const roster = await staffDirectory(sb);
    const byId = new Map(roster.map((m) => [m.id, m]));
    const requested = [...new Set(data.employee_ids)];
    for (const id of requested) {
      const m = byId.get(id);
      if (!m || m.tenant_id !== job.tenant_id) throw new Error("One of the selected cleaners isn't on your team");
      if (m.is_active === false) throw new Error(`${m.full_name ?? "That team member"} is no longer active`);
    }

    let targets: Array<{ id: string }> = [{ id: job.id }];
    if (data.scope === "future" && job.recurrence_group_id) {
      const { data: series, error: sErr } = await sb.from("jobs").select("id")
        .eq("recurrence_group_id", job.recurrence_group_id)
        .gte("scheduled_start", job.scheduled_start)
        .eq("status", "scheduled");
      if (sErr) throw new Error(sErr.message);
      const ids = new Set([job.id, ...(series ?? []).map((r: any) => r.id)]);
      targets = [...ids].map((id) => ({ id }));
    }
    const jobIds = targets.map((t) => t.id);

    const [links, leads, visits, times, photos, confirmations, checked] = await Promise.all([
      sb.from("job_employees").select("job_id, employee_id").in("job_id", jobIds),
      sb.from("jobs").select("id, assigned_to, open_spots").in("id", jobIds),
      sb.from("job_visits").select("job_id, employee_id").in("job_id", jobIds),
      sb.from("time_entries").select("job_id, user_id").in("job_id", jobIds),
      sb.from("job_photos").select("job_id, uploaded_by").in("job_id", jobIds),
      sb.from("job_sop_confirmations").select("job_id, employee_id").in("job_id", jobIds),
      sb.from("job_sop_item_events").select("job_id, employee_id").in("job_id", jobIds).not("employee_id", "is", null),
    ]);
    for (const r of [links, leads, visits, times, photos, confirmations, checked]) if (r.error) throw new Error(r.error.message);
    const worked = new Map<string, Set<string>>();
    const mark = (jobId: string, emp: string | null) => {
      if (!emp) return;
      if (!worked.has(jobId)) worked.set(jobId, new Set());
      worked.get(jobId)!.add(emp);
    };
    for (const r of visits.data ?? []) mark(r.job_id, r.employee_id);
    for (const r of times.data ?? []) mark(r.job_id, r.user_id);
    for (const r of photos.data ?? []) mark(r.job_id, r.uploaded_by);
    for (const r of confirmations.data ?? []) mark(r.job_id, r.employee_id);
    for (const r of checked.data ?? []) mark(r.job_id, r.employee_id);

    const currentByJob = new Map<string, string[]>();
    for (const l of links.data ?? []) {
      const arr = currentByJob.get(l.job_id) ?? [];
      arr.push(l.employee_id);
      currentByJob.set(l.job_id, arr);
    }

    // Validate every visit before changing any of them.
    const leadByJob = new Map<string, string | null>((leads.data ?? []).map((r: any) => [r.id, r.assigned_to]));
    const spotsByJob = new Map<string, number>((leads.data ?? []).map((r: any) => [r.id, r.open_spots ?? 0]));
    const plans = jobIds.map((jobId) => ({ jobId, plan: planAssigneeChange(currentByJob.get(jobId) ?? [], requested, leadByJob.get(jobId) ?? null) }));
    for (const { jobId, plan } of plans) {
      const blocked = blockedRemovals(plan.remove, worked.get(jobId) ?? []);
      if (blocked.length) {
        const names = blocked.map((id) => byId.get(id)?.full_name ?? "A cleaner").join(", ");
        throw new Error(
          jobId === job.id
            ? `${names} already recorded time, photos or checklist work on this visit, so they stay on it. You can still add other cleaners.`
            : `${names} already recorded work on a later visit in this series. Change this visit only, or change that visit separately.`,
        );
      }
    }

    let changed = 0;
    for (const { jobId, plan } of plans) {
      if (plan.add.length) {
        const { error: insErr } = await sb.from("job_employees")
          .insert(plan.add.map((eid) => ({ tenant_id: job.tenant_id, job_id: jobId, employee_id: eid })));
        if (insErr) throw new Error(insErr.message);
      }
      if (plan.remove.length) {
        const { error: delErr } = await sb.from("job_employees").delete().eq("job_id", jobId).in("employee_id", plan.remove);
        if (delErr) throw new Error(delErr.message);
        // Their untouched personal checklist copy goes too; the shared template stays.
        await sb.from("job_sop_items").delete().eq("job_id", jobId).in("employee_id", plan.remove).eq("completed", false);
      }
      if (plan.primary !== (leadByJob.get(jobId) ?? null)) {
        const { error: upErr } = await sb.from("jobs").update({ assigned_to: plan.primary }).eq("id", jobId);
        if (upErr) throw new Error(upErr.message);
      }
      // Adding someone fills an open spot on that cleaning.
      const spots = spotsByJob.get(jobId) ?? 0;
      if (plan.add.length && spots > 0) {
        const { error: spErr } = await sb.from("jobs").update({ open_spots: spotsAfterAdding(spots, plan.add.length) }).eq("id", jobId);
        if (spErr) throw new Error(spErr.message);
      }
      if (plan.add.length || plan.remove.length) changed++;
    }
    return { ok: true, visits: changed };
  });
