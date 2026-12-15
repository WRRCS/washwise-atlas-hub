import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { requireSupabaseAuth } from '@/integrations/supabase/auth-middleware';

export const reportPhotoSync = createServerFn({ method: 'POST' }).middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ job_id: z.string().uuid(), device_id: z.string().uuid(), pending_ids: z.array(z.string().max(100)).max(2000), failed_ids: z.array(z.string().max(100)).max(2000), review_ids: z.array(z.string().max(100)).max(2000).default([]) }).parse(input))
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
    const { error } = await supabaseAdmin.from('photo_sync_status').upsert({ tenant_id:target.tenant_id,job_id:target.id,employee_id:context.userId,device_id:data.device_id,assignment_id:assignment?.id??null,property_id:target.property_id,pending_ids:[...new Set(data.pending_ids)],failed_ids:[...new Set(data.failed_ids)],review_ids:[...new Set(data.review_ids)],observed_at:new Date().toISOString() }, { onConflict:'job_id,employee_id,device_id' });
    if (error) throw new Error(error.message);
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
    return {rows:rows??[],counts,names};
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
