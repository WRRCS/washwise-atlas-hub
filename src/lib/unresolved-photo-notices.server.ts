import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/integrations/supabase/types';
import { photoAttentionText,shouldAlertUnresolvedPhotos,unresolvedPhotoIds,type PhotoAlertKind } from './photo-sync';
/** Recheck role, completion and current last-known device state immediately before a push. */
export async function currentUnresolvedPhotoNotice(db:SupabaseClient<Database>,notice:{tenant_id:string;recipient_id:string;payload:Record<string,unknown>}){
 const jobId=notice.payload['job_id'],employeeId=notice.payload['employee_id'];
 if(typeof jobId!=='string'||typeof employeeId!=='string')return null;
 const [{data:role},{data:job},{data:states,error},{data:cleaner}]=await Promise.all([
  db.from('user_roles').select('id').eq('tenant_id',notice.tenant_id).eq('user_id',notice.recipient_id).in('role',['owner','manager']).limit(1).maybeSingle(),
  db.from('jobs').select('status,actual_end,updated_at,service_location_label,scheduled_start').eq('tenant_id',notice.tenant_id).eq('id',jobId).maybeSingle(),
  db.from('photo_sync_status').select('pending_ids,failed_ids,observed_at').eq('tenant_id',notice.tenant_id).eq('job_id',jobId).eq('employee_id',employeeId),
  db.from('profiles').select('full_name').eq('tenant_id',notice.tenant_id).eq('id',employeeId).maybeSingle(),
 ]);
 if(error)throw new Error(error.message);
 const pending=(states??[]).flatMap(s=>s.pending_ids),failed=(states??[]).flatMap(s=>s.failed_ids);
 if(!role||job?.status!=='completed'||!shouldAlertUnresolvedPhotos(job.actual_end??job.updated_at,pending,failed))return null;
 const count=unresolvedPhotoIds(pending,failed).length;
 return {title:'Cleaning photos still pending',body:`${cleaner?.full_name??'Cleaner'}: ${count} photos still pending or failed for ${job.service_location_label??'this appointment'}. Last-known device status; photos will retry when the app has signal.`,url:`/jobs/${jobId}?cleaner=${employeeId}`};
}

/** A cleaner-level photo problem (backlog not moving, repeated failures, shrinking off, office review): recheck before the push. */
export async function currentPhotoAttentionNotice(db:SupabaseClient<Database>,notice:{tenant_id:string;recipient_id:string;payload:Record<string,unknown>}){
 const alertId=notice.payload['alert_id'];
 if(typeof alertId!=='string')return null;
 const [{data:role},{data:alert}]=await Promise.all([
  db.from('user_roles').select('id').eq('tenant_id',notice.tenant_id).eq('user_id',notice.recipient_id).in('role',['owner','manager']).limit(1).maybeSingle(),
  db.from('photo_sync_alerts').select('employee_id,kind,photo_count,resolved_at').eq('tenant_id',notice.tenant_id).eq('id',alertId).maybeSingle(),
 ]);
 // Already resolved, or the recipient is no longer an owner/manager: say nothing.
 if(!role||!alert||alert.resolved_at)return null;
 const {data:cleaner}=await db.from('profiles').select('full_name').eq('tenant_id',notice.tenant_id).eq('id',alert.employee_id).maybeSingle();
 return {...photoAttentionText(alert.kind as PhotoAlertKind,cleaner?.full_name??'',alert.photo_count),url:'/dashboard'};
}
