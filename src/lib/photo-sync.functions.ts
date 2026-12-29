import { mapWithConcurrency } from "./photo-upload-queue";
import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { requireSupabaseAuth } from '@/integrations/supabase/auth-middleware';
import { PHOTO_ERROR_CODES } from './photo-pace';
import { photoProgressAt, summarizePhotoMonitor, unresolvedPhotoIds, type SyncRow } from './photo-sync';

const stamp = z.string().datetime({ offset: true }).nullable().optional();

export const reportPhotoSync = createServerFn({ method: 'POST' }).middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ job_id: z.string().uuid(), device_id: z.string().uuid(), pending_ids: z.array(z.string().max(100)).max(2000), failed_ids: z.array(z.string().max(100)).max(2000), review_ids: z.array(z.string().max(100)).max(2000).default([]), pending_bytes: z.number().int().nonnegative().max(1e12).nullable().optional(), retry_attempts: z.number().int().nonnegative().max(100000).optional(), transfer_at: stamp, last_success_at: stamp, last_attempt_at: stamp, last_error: z.enum(PHOTO_ERROR_CODES as [string, ...string[]]).nullable().optional(), compression_enabled: z.boolean().optional(), compression_reason: z.enum(['memory_crash']).nullable().optional() }).parse(input))
  .handler(async ({ data, context }) => {
    const [{ data: job }, { data: assignment }, { data: profile }] = await Promise.all([
      context.supabase.from('jobs').select('id,tenant_id,property_id').eq('id', data.job_id).maybeSingle(),
      context.supabase.from('job_employees').select('id').eq('job_id',data.job_id).eq('employee_id',context.userId).maybeSingle(),
      context.supabase.from('profiles').select('tenant_id,is_active').eq('id',context.userId).maybeSingle(),
    ]);
    if (!profile?.is_active) throw new Error('Appointment is not assigned to this cleaner');
    const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
    // A cleaner removed from the appointment can no longer read it, but the office must still learn
    // that her phone holds photos for it. Accept the report only if she demonstrably worked on it.
    let target = job ? { id: job.id, tenant_id: job.tenant_id, property_id: job.property_id } : null;
    if (!assignment) {
      const [{ data: found }, { count: photos }, { count: visits }, { count: earlier }] = await Promise.all([
        supabaseAdmin.from('jobs').select('id,tenant_id,property_id').eq('id', data.job_id).maybeSingle(),
        supabaseAdmin.from('job_photos').select('id', { count: 'exact', head: true }).eq('job_id', data.job_id).eq('uploaded_by', context.userId),
        supabaseAdmin.from('time_entries').select('id', { count: 'exact', head: true }).eq('job_id', data.job_id).eq('user_id', context.userId),
        supabaseAdmin.from('photo_sync_status').select('id', { count: 'exact', head: true }).eq('job_id', data.job_id).eq('employee_id', context.userId),
      ]);
      target = found && ((photos ?? 0) > 0 || (visits ?? 0) > 0 || (earlier ?? 0) > 0) ? found : null;
    }
    if (!target || profile.tenant_id !== target.tenant_id) throw new Error('Appointment is not assigned to this cleaner');
    const { reconcilePhotoReport } = await import("./photo-reconcile.server");
    const reconciled = await reconcilePhotoReport(supabaseAdmin, { ...data, employee_id: context.userId });
    const now = new Date().toISOString();
    // "No progress" is judged on the server's clock: the outstanding count has to go down between reports.
    const { data: before } = await supabaseAdmin.from('photo_sync_status').select('pending_ids,failed_ids,progress_at,observed_at').eq('job_id', target.id).eq('employee_id', context.userId).eq('device_id', data.device_id).maybeSingle();
    const outstanding = unresolvedPhotoIds(reconciled.pending_ids, reconciled.failed_ids).length;
    let progress_at = photoProgressAt(before ? { outstanding: unresolvedPhotoIds(before.pending_ids, before.failed_ids).length, progress_at: before.progress_at, observed_at: before.observed_at } : null, outstanding, now);
    // A measured byte-transfer heartbeat is progress, unlike merely restarting a retry.
    if (data.transfer_at && data.transfer_at <= now && data.transfer_at > (before?.observed_at ?? '') && Date.parse(now) - Date.parse(data.transfer_at) < 60_000) progress_at = now;
    // A phone's clock can be wrong; never store a time in the future.
    const past = (value: string | null | undefined) => (value && value > now ? now : value);
    // Older app versions do not send the diagnostic fields; leave what is stored untouched then.
    const extra = {
      ...(data.pending_bytes !== undefined ? { pending_bytes: reconciled.pending_bytes } : {}),
      ...(data.retry_attempts !== undefined ? { retry_attempts: data.retry_attempts } : {}),
      ...(data.last_success_at ? { last_success_at: past(data.last_success_at) } : {}),
      ...(data.last_attempt_at ? { last_attempt_at: past(data.last_attempt_at) } : {}),
      ...(data.last_error !== undefined ? { last_error: data.last_error } : {}),
      ...(data.compression_enabled !== undefined ? { compression_enabled: data.compression_enabled, compression_reason: data.compression_reason ?? null } : {}),
    };
    const { error } = await supabaseAdmin.from('photo_sync_status').upsert({ tenant_id:target.tenant_id,job_id:target.id,employee_id:context.userId,device_id:data.device_id,assignment_id:assignment?.id??null,property_id:target.property_id,pending_ids:reconciled.pending_ids,failed_ids:reconciled.failed_ids,review_ids:reconciled.review_ids,observed_at:now,progress_at,...extra }, { onConflict:'job_id,employee_id,device_id' });
    if (error) throw new Error(error.message);
    // Shrinking is a setting of the whole phone: keep that phone's other appointment reports in step.
    if (data.compression_enabled !== undefined) await supabaseAdmin.from('photo_sync_status').update({ compression_enabled: data.compression_enabled, compression_reason: data.compression_reason ?? null }).eq('employee_id', context.userId).eq('device_id', data.device_id).neq('job_id', target.id);
    return { ok:true };
  });

export const getAppointmentPhotoSync = createServerFn({ method:'POST' }).middleware([requireSupabaseAuth])
  .inputValidator((input:unknown)=>z.object({job_id:z.string().uuid()}).parse(input))
  .handler(async({data,context})=>{
    const {data:rows,error}=await context.supabase.from('photo_sync_status').select('employee_id,device_id,pending_ids,failed_ids,review_ids,observed_at').eq('job_id',data.job_id);
    if(error)throw new Error(error.message);
    const ids=[...new Set((rows??[]).map(r=>r.employee_id))];
    const {data:people}=ids.length?await context.supabase.from('profiles').select('id,full_name').in('id',ids):{data:[]};
    const names:Record<string,string>={};for(const p of people??[])if(p.full_name)names[p.id]=p.full_name;
    const counts:Record<string,number>={};
    let after:string|undefined;
    for(;;){
      let q=context.supabase.from('job_photos').select('id,uploaded_by').eq('job_id',data.job_id).order('id').limit(500);
      if(after)q=q.gt('id',after);
      const {data:photos,error:photoError}=await q;if(photoError)throw new Error(photoError.message);
      if(!photos?.length)break;
      for(const photo of photos)if(photo.uploaded_by)counts[photo.uploaded_by]=(counts[photo.uploaded_by]??0)+1;
      after=photos.at(-1)?.id;
    }
    const { reconcilePhotoReport } = await import("./photo-reconcile.server");
    const checked = await mapWithConcurrency(rows ?? [], 2, row => reconcilePhotoReport(context.supabase, { ...row, job_id: data.job_id }));
    return {rows:checked,counts,names};
  });

export const getTurnoPhotoReview = createServerFn({method:'POST'}).middleware([requireSupabaseAuth])
  .inputValidator((input:unknown)=>z.object({job_id:z.string().uuid()}).parse(input))
  .handler(async({data,context})=>{
    const [{data:owner},{data:admin}]=await Promise.all([context.supabase.rpc('is_owner'),context.supabase.rpc('is_super_admin')]);
    if(!owner&&!admin)return null;
    const {data:job,error}=await context.supabase.from('jobs').select('id,status,property_id,turno_photos_confirmed_at,turno_photos_confirmed_by,turno_photos_confirmed_ids,property:client_properties!jobs_property_id_fkey(requires_turno_photo_upload)').eq('id',data.job_id).maybeSingle();
    if(error)throw new Error(error.message);
    if(!job?.property?.requires_turno_photo_upload)return null;
    const {data:photos,error:photoError}=await context.supabase.from('job_photos').select('id').eq('job_id',job.id);
    if(photoError)throw new Error(photoError.message);
    const {data:person}=job.turno_photos_confirmed_by?await context.supabase.from('profiles').select('full_name').eq('id',job.turno_photos_confirmed_by).maybeSingle():{data:null};
    return {completed:job.status==='completed',confirmed_at:job.turno_photos_confirmed_at,confirmed_by:person?.full_name??null,confirmed_ids:job.turno_photos_confirmed_ids,photo_ids:(photos??[]).map(p=>p.id)};
  });

export const confirmTurnoPhotos = createServerFn({method:'POST'}).middleware([requireSupabaseAuth])
  .inputValidator((input:unknown)=>z.object({job_id:z.string().uuid(),confirmed:z.boolean()}).parse(input))
  .handler(async({data,context})=>{
    (await import("@/lib/practice.server")).blockInPractice("outside connections are switched off.");
    const [{data:owner},{data:admin}]=await Promise.all([context.supabase.rpc('is_owner'),context.supabase.rpc('is_super_admin')]);
    if(!owner&&!admin)throw new Error('Only owners and platform administrators can confirm Turno uploads');
    const {data:job}=await context.supabase.from('jobs').select('id,status,property:client_properties!jobs_property_id_fkey(requires_turno_photo_upload)').eq('id',data.job_id).maybeSingle();
    if(!job?.property?.requires_turno_photo_upload||job.status!=='completed')throw new Error('This completed appointment does not require Turno photos');
    const {data:photos,error:photoError}=await context.supabase.from('job_photos').select('id').eq('job_id',job.id);
    if(photoError)throw new Error(photoError.message);
    const {error}=await context.supabase.from('jobs').update({turno_photos_confirmed_at:data.confirmed?new Date().toISOString():null,turno_photos_confirmed_by:data.confirmed?context.userId:null,turno_photos_confirmed_ids:data.confirmed?(photos??[]).map(p=>p.id):[]}).eq('id',job.id);
    if(error)throw new Error(error.message);
    return {ok:true};
  });

const MONITOR_COLUMNS = 'job_id,employee_id,device_id,pending_ids,failed_ids,review_ids,observed_at,pending_bytes,retry_attempts,last_success_at,last_attempt_at,last_error,compression_enabled,compression_reason';

/** Dashboard: cleaners whose phones last reported photos still waiting, failing or held. Owners and managers only. */
export const getPhotoUploadMonitor = createServerFn({ method: 'POST' }).middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const [{ data: manager }, { data: admin }] = await Promise.all([context.supabase.rpc('is_owner_or_manager'), context.supabase.rpc('is_super_admin')]);
    if (!manager && !admin) return null;
    const rows: SyncRow[] = []; let after: string | undefined;
    for (;;) {
      let q = context.supabase.from('photo_sync_status').select(`id,${MONITOR_COLUMNS}`).or('pending_ids.neq.{},failed_ids.neq.{},review_ids.neq.{}').order('id').limit(500);
      if (after) q = q.gt('id', after);
      const { data: page, error } = await q; if (error) throw new Error(error.message);
      if (!page?.length) break; rows.push(...page); after = page.at(-1)?.id;
    }
    const employeeIds = [...new Set(rows.map(r => r.employee_id))];
    if (!employeeIds.length) return { employees: [] };
    const { reconcilePhotoReport } = await import("./photo-reconcile.server");
    const reports = await mapWithConcurrency(rows, 2, row => reconcilePhotoReport(context.supabase, row));
    const jobIds = [...new Set(reports.filter((r) => r.pending_ids.length || r.failed_ids.length || r.review_ids.length).map((r) => r.job_id))];
    const [{ data: jobRows }, { data: people }, { data: alerts }] = await Promise.all([
      context.supabase.from('jobs').select('id,scheduled_start,status,service_location_label,client:clients(first_name,last_name)').in('id', jobIds),
      context.supabase.from('profiles').select('id,full_name,is_active').in('id', employeeIds),
      context.supabase.from('photo_sync_alerts').select('employee_id,kind').is('resolved_at', null).in('employee_id', employeeIds),
    ]);
    const jobs: Record<string, { label: string; scheduled_start: string | null; status: string | null }> = {};
    for (const job of jobRows ?? []) {
      const client = job.client as { first_name?: string | null; last_name?: string | null } | null;
      jobs[job.id] = { label: job.service_location_label?.trim() || [client?.first_name, client?.last_name].filter(Boolean).join(' ') || 'Appointment', scheduled_start: job.scheduled_start, status: job.status };
    }
    const names: Record<string, string> = {};
    for (const person of people ?? []) if (person.full_name) names[person.id] = person.full_name;
    const active = new Set((people ?? []).filter(p => p.is_active).map(p => p.id));
    const summary = summarizePhotoMonitor(reports.filter(r => active.has(r.employee_id)), jobs, names);
    // What the server itself holds right now, shown separately from what the phones last reported.
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: viewerProfile } = await context.supabase.from("profiles").select("tenant_id").eq("id", context.userId).single();
    const employees = await mapWithConcurrency(summary, 2, async (employee) => {
      const [{ count }, { data: last }] = await Promise.all([
        context.supabase.from('job_photos').select('id', { count: 'exact', head: true }).eq('uploaded_by', employee.employee_id).in('job_id', employee.jobs.map((j) => j.job_id)),
        context.supabase.from('job_photos').select('uploaded_at').eq('uploaded_by', employee.employee_id).order('uploaded_at', { ascending: false }).limit(1).maybeSingle(),
      ]);
      const [{ data: subscriptions }, { data: automatic }, { data: manual }] = await Promise.all([
        supabaseAdmin.from('push_subscriptions').select('id,permission_state').eq('tenant_id', viewerProfile?.tenant_id ?? '').eq('user_id', employee.employee_id),
        context.supabase.from('photo_employee_reminders').select('id,kind,claimed_at,status,initiated_by,error').eq('employee_id', employee.employee_id).eq('kind', 'automatic').order('claimed_at', { ascending: false }).limit(1),
        context.supabase.from('photo_employee_reminders').select('id,kind,claimed_at,status,initiated_by,error').eq('employee_id', employee.employee_id).eq('kind', 'manual').order('claimed_at', { ascending: false }).limit(1),
      ]);
      const reminders = [...(automatic ?? []), ...(manual ?? [])];
      const actors = [...new Set((reminders ?? []).map(r => r.initiated_by).filter((id): id is string => !!id))];
      const { data: actorRows } = actors.length ? await context.supabase.from('profiles').select('id,full_name').in('id', actors) : { data: [] };
      const push_available = !!subscriptions?.some(s => s.permission_state !== 'denied');
      return { ...employee, push_available, reminders: (reminders ?? []).map(r => ({ ...r, initiator: actorRows?.find(a => a.id === r.initiated_by)?.full_name ?? null })), server_uploaded: count ?? 0, server_last_upload: last?.uploaded_at ?? null, alerts: (alerts ?? []).filter((a) => a.employee_id === employee.employee_id).map((a) => a.kind) };
    });
    return { employees };
  });

/**
 * Hides one phone report from the dashboard (e.g. the cleaner cleared the app's data, so it can never update).
 * Photos are not touched anywhere; the entry returns if that phone reports again.
 */
export const dismissPhotoSyncReport = createServerFn({ method: 'POST' }).middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ job_id: z.string().uuid(), employee_id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const { data: manager } = await context.supabase.rpc('is_owner_or_manager');
    if (!manager) throw new Error('Only owners and managers can hide a photo upload report');
    // Read through the signed-in manager, so only reports of their own business can be matched.
    const { data: visible, error } = await context.supabase.from('photo_sync_status').select('id').eq('job_id', data.job_id).eq('employee_id', data.employee_id);
    if (error) throw new Error(error.message);
    const ids = (visible ?? []).map((r) => r.id);
    if (!ids.length) return { ok: true };
    const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
    const { error: removeError } = await supabaseAdmin.from('photo_sync_status').delete().in('id', ids);
    if (removeError) throw new Error(removeError.message);
    return { ok: true };
  });
