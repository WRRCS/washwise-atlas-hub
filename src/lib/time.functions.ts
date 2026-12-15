import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export type GpsFix = {
  latitude: number;
  longitude: number;
  accuracy_meters?: number | null;
};

export type PropertySpecsSummary = {
  key_location: string | null;
  access_notes: string | null;
  pets: string | null;
  parking_notes: string | null;
  special_instructions: string | null;
} | null;

export type MyJobRow = {
  id: string;
  assignment_id?: string | null;
  property_id?: string | null;
  status: "scheduled" | "in_progress" | "completed" | "canceled";
  scheduled_start: string;
  scheduled_end: string;
  notes: string | null;
  service_address: string | null;
  service_location_label: string | null;
  location_needs_review: boolean;
  property: { label: string; address: string } | null;
  client: { id: string; first_name: string | null; last_name: string | null; service_address: string | null } | null;
  service: { id: string; name: string; color: string | null } | null;
  open_entry: { id: string; started_at: string; has_gps: boolean } | null;
  /** This cleaner is currently at this job (tapped Arrived, not yet Leaving). */
  on_site: { visit_id: string; arrived_at: string } | null;
  teammates: { id: string; full_name: string | null; avatar_url: string | null }[];
  property_specs: PropertySpecsSummary;
  client_notes: { note: string; created_at: string }[];
};

export type TimeEntryRow = {
  id: string;
  job_id: string | null;
  kind?: "work" | "lunch";
  started_at: string;
  ended_at: string | null;
  notes: string | null;
  clock_in_latitude: number | null;
  clock_in_longitude: number | null;
  clock_in_accuracy_meters: number | null;
  clock_out_latitude: number | null;
  clock_out_longitude: number | null;
  clock_out_accuracy_meters: number | null;
  consent_given_at: string | null;
  job: { id: string; client: { first_name: string | null; last_name: string | null } | null } | null;
};

export type TenantGpsSettings = {
  track_gps: boolean;
  gps_retention_days: number;
};

const gpsSchema = z
  .object({
    latitude: z.number(),
    longitude: z.number(),
    accuracy_meters: z.number().nullable().optional(),
  })
  .optional()
  .nullable();

function getClientIp(): string | null {
  try {
    const req = getRequest();
    if (!req) return null;
    const fwd = req.headers.get("x-forwarded-for");
    if (fwd) return fwd.split(",")[0]?.trim() ?? null;
    return req.headers.get("cf-connecting-ip") ?? req.headers.get("x-real-ip") ?? null;
  } catch {
    return null;
  }
}

export const listMyJobs = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { from?: string; to?: string }) => input)
  .handler(async ({ data, context }): Promise<MyJobRow[]> => {
    const uid = context.userId;
    const { data: links, error: le } = await context.supabase
      .from("job_employees")
      .select("id, job_id, scheduled_start, scheduled_end")
      .eq("employee_id", uid);
    if (le) throw new Error(le.message);
    const jobIds = (links ?? []).map((l: any) => l.job_id);
    // A cleaner's own hours on a shared cleaning replace the cleaning's time on their schedule.
    const ownHours = new Map<string, { start: string; end: string }>();
    for (const l of (links ?? []) as any[]) if (l.scheduled_start && l.scheduled_end) ownHours.set(l.job_id, { start: l.scheduled_start, end: l.scheduled_end });
    if (!jobIds.length) return [];

    let q = context.supabase
      .from("jobs")
      .select("id, property_id, service_address, service_location_label, location_needs_review, status, scheduled_start, scheduled_end, notes, property:client_properties!jobs_property_id_fkey(label,address), client:clients(id,first_name,last_name,service_address), service:service_types(id,name,color)")
      .in("id", jobIds)
      // A canceled cleaning comes off every assigned cleaner's schedule.
      .neq("status", "canceled")
      .order("scheduled_start", { ascending: true });
    if (data.from) q = q.gt("scheduled_end", data.from);
    if (data.to) q = q.lt("scheduled_start", data.to);
    // Jobs, open clocks and open visits only depend on the assignment list, so load them together.
    const [{ data: jobs, error }, { data: entries }, { data: openVisits }] = await Promise.all([
      q,
      context.supabase
        .from("time_entries")
        .select("id, job_id, started_at, clock_in_latitude")
        .eq("user_id", uid)
        .is("ended_at", null)
        .in("job_id", jobIds),
      (context.supabase as any)
        .from("job_visits").select("id, job_id, arrived_at")
        .eq("employee_id", uid).is("left_at", null).in("job_id", jobIds),
    ]);
    if (error) throw new Error(error.message);
    for (const j of (jobs ?? []) as any[]) {
      const own = ownHours.get(j.id);
      if (own) { j.scheduled_start = own.start; j.scheduled_end = own.end; }
    }
    // Keep only cleanings whose (own) hours fall in the requested range, in time order.
    const inRange = (j: any) =>
      (!data.from || Date.parse(j.scheduled_end) > Date.parse(data.from)) && (!data.to || Date.parse(j.scheduled_start) < Date.parse(data.to));
    if (jobs) {
      const kept = (jobs as any[]).filter(inRange).sort((a, b) => Date.parse(a.scheduled_start) - Date.parse(b.scheduled_start));
      (jobs as any[]).splice(0, jobs.length, ...kept);
    }

    const openMap = new Map<string, { id: string; started_at: string; has_gps: boolean }>();
    for (const e of entries ?? []) {
      openMap.set((e as any).job_id, {
        id: (e as any).id,
        started_at: (e as any).started_at,
        has_gps: (e as any).clock_in_latitude !== null,
      });
    }
    const visitMap = new Map<string, { visit_id: string; arrived_at: string }>();
    for (const v of (openVisits ?? []) as any[]) visitMap.set(v.job_id, { visit_id: v.id, arrived_at: v.arrived_at });

    const allJobIds = (jobs ?? []).map((j: any) => j.id);
    const clientIds = Array.from(
      new Set((jobs ?? []).map((j: any) => j?.client?.id).filter(Boolean)),
    ) as string[];
    const none = Promise.resolve({ data: [] as any[] });
    const [{ data: crew }, { data: specs }, { data: notes }] = await Promise.all([
      allJobIds.length
        ? context.supabase.from("job_employees").select("job_id, employee:profiles!employee_id(id, full_name, avatar_url)").in("job_id", allJobIds)
        : none,
      clientIds.length
        ? context.supabase.from("property_specs").select("client_id, key_location, access_notes, pets, parking_notes, special_instructions").in("client_id", clientIds)
        : none,
      clientIds.length
        ? context.supabase.from("client_notes").select("client_id, note, created_at").in("client_id", clientIds).order("created_at", { ascending: false })
        : none,
    ]);
    const teammatesByJob = new Map<string, { id: string; full_name: string | null; avatar_url: string | null }[]>();
    for (const row of (crew ?? []) as any[]) {
      const emp = row.employee;
      if (!emp) continue;
      const arr = teammatesByJob.get(row.job_id) ?? [];
      arr.push({ id: emp.id, full_name: emp.full_name, avatar_url: emp.avatar_url });
      teammatesByJob.set(row.job_id, arr);
    }
    const specsByClient = new Map<string, PropertySpecsSummary>();
    for (const s of (specs ?? []) as any[]) {
      specsByClient.set(s.client_id, {
        key_location: s.key_location,
        access_notes: s.access_notes,
        pets: s.pets,
        parking_notes: s.parking_notes,
        special_instructions: s.special_instructions,
      });
    }
    const notesByClient = new Map<string, { note: string; created_at: string }[]>();
    for (const n of (notes ?? []) as any[]) {
      const arr = notesByClient.get(n.client_id) ?? [];
      arr.push({ note: n.note, created_at: n.created_at });
      notesByClient.set(n.client_id, arr);
    }

    return (jobs ?? []).map((j: any) => ({
      ...j,
      assignment_id: (links ?? []).find(l => l.job_id === j.id)?.id ?? null,
      open_entry: openMap.get(j.id) ?? null,
      on_site: visitMap.get(j.id) ?? null,
      teammates: teammatesByJob.get(j.id) ?? [],
      property_specs: j?.client?.id ? specsByClient.get(j.client.id) ?? null : null,
      client_notes: (j?.client?.id ? notesByClient.get(j.client.id) ?? [] : []).slice(0, 5),
    })) as MyJobRow[];
  });

export type MyShift = { kind: "scheduled" | "work" | "lunch"; description: string | null; entry_id: string; started_at: string; on_site_since: string | null; last_left_at: string | null } | null;

/** The cleaner's running clock (if any), and whether they're at a job or between jobs (driving). */
export const getMyShift = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<MyShift> => {
    const [{ data: rows }, { data: records, error: clockError }] = await Promise.all([
      context.supabase.from("time_entries").select("id, started_at")
        .eq("user_id", context.userId).is("ended_at", null).order("started_at", { ascending: false }).limit(1),
      context.supabase.from("work_clock_entries").select("id,kind,description,started_at").eq("user_id",context.userId).is("ended_at",null).limit(1),
    ]);
    const e = rows?.[0];
    if (clockError) throw new Error(clockError.message);
    const record = records?.[0];
    if (record?.kind === "lunch") return { kind: "lunch", description: record.description, entry_id: record.id, started_at: record.started_at, on_site_since: null, last_left_at: null };
    const active = e ?? record;
    if (!active) return null;
    const sb = context.supabase as any;
    const [{ data: open }, { data: last }] = await Promise.all([
      sb.from("job_visits").select("arrived_at")
        .eq("employee_id", context.userId).is("left_at", null).order("arrived_at", { ascending: false }).limit(1),
      sb.from("job_visits").select("left_at")
        .eq("employee_id", context.userId).not("left_at", "is", null).gte("left_at", active.started_at)
        .order("left_at", { ascending: false }).limit(1),
    ]);
    return { kind: e ? "scheduled" : "work", description: record?.description ?? null, entry_id: active.id, started_at: active.started_at, on_site_since: open?.[0]?.arrived_at ?? null, last_left_at: last?.[0]?.left_at ?? null };
  });

/** Start of day: start the clock only. Time at a job starts when they tap Arrived. */
export const clockInDay = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ job_id: z.string().uuid(), gps: gpsSchema }).parse(input))
  .handler(async ({ data, context }) => {
    const { data: prof } = await context.supabase.from("profiles").select("tenant_id").eq("id", context.userId).maybeSingle();
    if (!prof) throw new Error("Profile not found");
    const { data: open } = await context.supabase.from("time_entries").select("id, started_at")
      .eq("user_id", context.userId).is("ended_at", null).limit(1);
    if (open?.[0]) return open[0];
    await assertJobClockAllowed(context, data.job_id);
    const { data: other } = await context.supabase.from("work_clock_entries").select("id,started_at,kind").eq("user_id",context.userId).is("ended_at",null).limit(1);
    if (other?.[0]?.kind === "lunch") throw new Error("End unpaid lunch / Resume work before arriving");
    const gps = data.gps ?? null;
    const now = new Date().toISOString();
    const { data: entry, error } = other?.[0] ? {data: other[0], error: null} : await context.supabase.from("time_entries").insert({
      job_id: data.job_id,
      user_id: context.userId,
      tenant_id: (prof as any).tenant_id,
      started_at: now,
      clock_in_latitude: gps?.latitude ?? null,
      clock_in_longitude: gps?.longitude ?? null,
      clock_in_accuracy_meters: gps?.accuracy_meters ?? null,
      consent_given_at: gps ? now : null,
    }).select("id, started_at").single();
    if (error) throw new Error(error.message);
    // Clock in also counts as Arrived at this appointment.
    await context.supabase.from("jobs").update({ status: "in_progress", actual_start: now })
      .eq("id", data.job_id).eq("status", "scheduled");
    const sb = context.supabase as any;
    // One locked database step: repeated taps return the visit already open at this appointment.
    const { error: ve } = await sb.rpc("record_job_arrival", { _job: data.job_id });
    if (ve) throw new Error(ve.message);
    if (!other?.length && entry) {
      const { notifySavedClock } = await import('./clock-email-alerts.server');
      await notifySavedClock(context, entry.id, 'clock_in');
    }
    return entry;
  });

/** End of day: stop the clock and close any visit still open. */
export const endMyShift = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ gps: gpsSchema }).parse(input))
  .handler(async ({ data, context }) => {
    const now = new Date().toISOString();
    const gps = data.gps ?? null;
    const { data: id, error } = await context.supabase.rpc("employee_clock_action", { _action: "clock_out" });
    if (error) throw new Error(error.message);
    if (id && gps) await context.supabase.from("time_entries").update({ clock_out_latitude: gps.latitude, clock_out_longitude: gps.longitude, clock_out_accuracy_meters: gps.accuracy_meters ?? null }).eq("id",id).eq("user_id",context.userId);
    const { notifySavedClock } = await import('./clock-email-alerts.server');
    await notifySavedClock(context, id, 'clock_out');
    return { ok: true };
  });

export const getTenantGpsSettings = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<TenantGpsSettings> => {
    const { data: prof } = await context.supabase
      .from("profiles")
      .select("tenant_id")
      .eq("id", context.userId)
      .maybeSingle();
    if (!prof) throw new Error("Profile not found");
    const { data: t, error } = await context.supabase
      .from("tenants")
      .select("track_gps, gps_retention_days")
      .eq("id", (prof as any).tenant_id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return {
      track_gps: !!(t as any)?.track_gps,
      gps_retention_days: (t as any)?.gps_retention_days ?? 90,
    };
  });

export const updateTenantGpsSettings = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        track_gps: z.boolean(),
        gps_retention_days: z.number().int().min(1).max(3650),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const { data: prof } = await context.supabase
      .from("profiles")
      .select("tenant_id")
      .eq("id", context.userId)
      .maybeSingle();
    if (!prof) throw new Error("Profile not found");
    const { error } = await context.supabase
      .from("tenants")
      .update({ track_gps: data.track_gps, gps_retention_days: data.gps_retention_days })
      .eq("id", (prof as any).tenant_id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const logGpsConsent = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        consent_method: z.enum(["explicit_opt_in", "denied", "device_permission_denied"]),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const { data: prof } = await context.supabase
      .from("profiles")
      .select("tenant_id")
      .eq("id", context.userId)
      .maybeSingle();
    if (!prof) throw new Error("Profile not found");
    const ip = getClientIp();
    const { error } = await context.supabase.from("gps_consent_log").insert({
      tenant_id: (prof as any).tenant_id,
      employee_id: context.userId,
      consent_method: data.consent_method,
      ip_address: ip,
    });
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const purgeExpiredGps = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data: prof } = await context.supabase
      .from("profiles")
      .select("tenant_id")
      .eq("id", context.userId)
      .maybeSingle();
    if (!prof) throw new Error("Profile not found");
    const { data, error } = await context.supabase.rpc("purge_expired_gps", { _tenant: (prof as any).tenant_id });
    if (error) throw new Error(error.message);
    return { purged: (data as number) ?? 0 };
  });

export const clockIn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        job_id: z.string().uuid(),
        gps: gpsSchema,
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const { data: prof } = await context.supabase
      .from("profiles")
      .select("tenant_id")
      .eq("id", context.userId)
      .maybeSingle();
    if (!prof) throw new Error("Profile not found");
    await assertJobClockAllowed(context, data.job_id);
    const { data: other } = await context.supabase.from("work_clock_entries").select("id,started_at,kind").eq("user_id",context.userId).is("ended_at",null).limit(1);
    if (other?.[0]?.kind === "lunch") throw new Error("End unpaid lunch / Resume work before arriving");
    const gps = data.gps ?? null;
    const now = new Date().toISOString();
    // Already clocked in (e.g. driving from the last job)? Keep that clock running.
    const { data: openRows } = await context.supabase
      .from("time_entries")
      .select("id, started_at, clock_in_latitude, clock_in_longitude, clock_in_accuracy_meters")
      .eq("user_id", context.userId).is("ended_at", null).order("started_at", { ascending: false }).limit(1);
    const existing = openRows?.[0] ?? other?.[0] ?? null;
    const { data: entry, error } = existing ? { data: existing, error: null } : await context.supabase
      .from("time_entries")
      .insert({
        job_id: data.job_id,
        user_id: context.userId,
        tenant_id: (prof as any).tenant_id,
        started_at: now,
        clock_in_latitude: gps?.latitude ?? null,
        clock_in_longitude: gps?.longitude ?? null,
        clock_in_accuracy_meters: gps?.accuracy_meters ?? null,
        consent_given_at: gps ? now : null,
      })
      .select("id, started_at, clock_in_latitude, clock_in_longitude, clock_in_accuracy_meters")
      .single();
    if (error) throw new Error(error.message);
    const { error: ue } = await context.supabase
      .from("jobs")
      .update({ status: "in_progress", actual_start: now })
      .eq("id", data.job_id)
      .eq("status", "scheduled");
    if (ue) throw new Error(ue.message);
    // "Arrived" and clock-in are one action: also record the visit at this appointment.
    const sb = context.supabase as any;
    // One locked database step: repeated taps return the visit already open at this appointment.
    const { error: ve } = await sb.rpc("record_job_arrival", { _job: data.job_id });
    if (ve) throw new Error(ve.message);
    if (!existing && entry) {
      const { notifySavedClock } = await import('./clock-email-alerts.server');
      await notifySavedClock(context, entry.id, 'clock_in');
    }
    return entry;
  });

export const clockOut = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        entry_id: z.string().uuid(),
        notes: z.string().optional(),
        gps: gpsSchema,
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const { data: lunch } = await context.supabase.from("work_clock_entries").select("id").eq("user_id",context.userId).eq("kind","lunch").is("ended_at",null).limit(1);
    if (lunch?.length) throw new Error("End lunch explicitly before clocking out");
    const endedAt = new Date().toISOString();
    const gps = data.gps ?? null;
    const { data: entry, error } = await context.supabase
      .from("time_entries")
      .update({
        ended_at: endedAt,
        notes: data.notes ?? null,
        clock_out_latitude: gps?.latitude ?? null,
        clock_out_longitude: gps?.longitude ?? null,
        clock_out_accuracy_meters: gps?.accuracy_meters ?? null,
      })
      .eq("id", data.entry_id)
      .eq("user_id", context.userId)
      .is("ended_at", null)
      .select("id, started_at, ended_at, job_id, notes, clock_out_latitude, clock_out_longitude")
      .single();
    if (error) throw new Error(error.message);
    await context.supabase.from("job_visits").update({left_at: endedAt}).eq("employee_id",context.userId).is("left_at",null);
    const { notifySavedClock } = await import('./clock-email-alerts.server');
    await notifySavedClock(context, entry.id, 'clock_out');
    return entry;
  });

export const listMyTimeEntries = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { from: string; to: string }) => input)
  .handler(async ({ data, context }): Promise<TimeEntryRow[]> => {
    const { data: rows, error } = await context.supabase
      .from("time_entries")
      .select("id, job_id, started_at, ended_at, notes, clock_in_latitude, clock_in_longitude, clock_in_accuracy_meters, clock_out_latitude, clock_out_longitude, clock_out_accuracy_meters, consent_given_at, job:jobs(id, client:clients(first_name,last_name))")
      .eq("user_id", context.userId)
      .gte("started_at", data.from)
      .lt("started_at", data.to)
      .order("started_at", { ascending: false });
    if (error) throw new Error(error.message);
    const { data: clockRows, error: ce } = await context.supabase.from("work_clock_entries").select("id,job_id,kind,started_at,ended_at,description,job:jobs!work_clock_entries_job_id_fkey(id,client:clients(first_name,last_name))").eq("user_id",context.userId).gte("started_at",data.from).lt("started_at",data.to);
    if (ce) throw new Error(ce.message);
    return [...(rows ?? []), ...(clockRows ?? []).map(r => ({...r, notes: r.description, clock_in_latitude: null,clock_in_longitude:null,clock_in_accuracy_meters:null,clock_out_latitude:null,clock_out_longitude:null,clock_out_accuracy_meters:null,consent_given_at:null}))].sort((a,b)=>b.started_at.localeCompare(a.started_at)) as TimeEntryRow[];
  });

export type JobGpsEntry = {
  id: string;
  employee_id: string;
  employee_name: string | null;
  started_at: string;
  ended_at: string | null;
  clock_in_latitude: number | null;
  clock_in_longitude: number | null;
  clock_in_accuracy_meters: number | null;
  clock_out_latitude: number | null;
  clock_out_longitude: number | null;
  clock_out_accuracy_meters: number | null;
};

export const listJobGps = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { job_id: string }) => input)
  .handler(async ({ data, context }): Promise<JobGpsEntry[]> => {
    const { data: rows, error } = await context.supabase
      .from("time_entries")
      .select("id, user_id, started_at, ended_at, clock_in_latitude, clock_in_longitude, clock_in_accuracy_meters, clock_out_latitude, clock_out_longitude, clock_out_accuracy_meters")
      .eq("job_id", data.job_id)
      .order("started_at", { ascending: true });
    if (error) throw new Error(error.message);
    const list = rows ?? [];
    const ids = Array.from(new Set(list.map((r: any) => r.user_id)));
    const nameMap = new Map<string, string | null>();
    if (ids.length) {
      const { data: profs } = await context.supabase
        .from("profiles")
        .select("id, full_name")
        .in("id", ids);
      for (const p of profs ?? []) nameMap.set((p as any).id, (p as any).full_name);
    }
    return list.map((r: any) => ({
      id: r.id,
      employee_id: r.user_id,
      employee_name: nameMap.get(r.user_id) ?? null,
      started_at: r.started_at,
      ended_at: r.ended_at,
      clock_in_latitude: r.clock_in_latitude,
      clock_in_longitude: r.clock_in_longitude,
      clock_in_accuracy_meters: r.clock_in_accuracy_meters,
      clock_out_latitude: r.clock_out_latitude,
      clock_out_longitude: r.clock_out_longitude,
      clock_out_accuracy_meters: r.clock_out_accuracy_meters,
    }));
  });

async function assertJobClockAllowed(context: {supabase: any; userId: string}, jobId: string) {
  const {data: prof} = await context.supabase.from("profiles").select("is_active,tenant_id").eq("id",context.userId).maybeSingle();
  if (!prof?.is_active) throw new Error("You are not authorized to clock in");
  const {data: manager} = await context.supabase.rpc("is_owner_or_manager");
  const {data: job} = await context.supabase.from("jobs").select("tenant_id,assigned_to,status").eq("id",jobId).maybeSingle();
  if (!job || job.tenant_id !== prof.tenant_id || job.status === "canceled") throw new Error("Appointment unavailable");
  const {count} = await context.supabase.from("job_employees").select("id",{count:"exact",head:true}).eq("job_id",jobId).eq("employee_id",context.userId);
  if (!manager && job.assigned_to !== context.userId && !count) throw new Error("You are not assigned to this appointment");
}
