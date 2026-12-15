import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/integrations/supabase/types';
import { shouldAlertUnresolvedPhotos,unresolvedPhotoIds } from './photo-sync';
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
