import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useServerFn } from '@tanstack/react-start';
import { toast } from 'sonner';
import { getAppointmentPhotoSync,getTurnoPhotoReview,confirmTurnoPhotos } from '@/lib/photo-sync.functions';
import { unresolvedPhotoIds,turnoNeedsReview } from '@/lib/photo-sync';
export function AppointmentPhotoSync({jobId,cleaners}:{jobId:string;cleaners:{id:string;full_name:string|null}[]}){
  const sync=useServerFn(getAppointmentPhotoSync),review=useServerFn(getTurnoPhotoReview),confirm=useServerFn(confirmTurnoPhotos),qc=useQueryClient();
  const {data:syncData}=useQuery({queryKey:['photo-sync',jobId],queryFn:()=>sync({data:{job_id:jobId}}),refetchInterval:30000});
  const {data:turno}=useQuery({queryKey:['turno-photo-review',jobId],queryFn:()=>review({data:{job_id:jobId}}),refetchInterval:30000});
  const rows=syncData?.rows??[];
  const counts=syncData?.counts??{};
  const names=syncData?.names??{};
  // Cleaners no longer on this appointment whose phones still hold photos for it.
  const former=[...new Set(rows.map(r=>r.employee_id))].filter(id=>!cleaners.some(c=>c.id===id)).map(id=>({id,full_name:`${names[id]??'Former cleaner'} (no longer assigned)`}));
  const save=useMutation({mutationFn:(confirmed:boolean)=>confirm({data:{job_id:jobId,confirmed}}),onSuccess:()=>qc.invalidateQueries({queryKey:['turno-photo-review',jobId]}),onError:(e)=>toast.error(e.message)});
  return <div className="mb-3 space-y-2 text-xs">
    {[...cleaners,...former].map(c=>{const snapshots=rows.filter(r=>r.employee_id===c.id);if(!snapshots.length)return <p key={c.id} className="text-muted-foreground">{c.full_name??'Cleaner'}: {counts[c.id]??0} uploaded · device synchronization status not reported</p>;const pending=unresolvedPhotoIds(snapshots.flatMap(r=>r.pending_ids),[]).length,failed=unresolvedPhotoIds([],snapshots.flatMap(r=>r.failed_ids)).length;const review=[...new Set(snapshots.flatMap(r=>r.review_ids??[]))].length;const at=snapshots.map(r=>r.observed_at).sort().at(-1);return <p key={c.id}>{c.full_name??'Cleaner'}: {counts[c.id]??0} uploaded · {pending} pending · {failed} failed <span className="text-muted-foreground">· Last reported {at?new Date(at).toLocaleString():''}; offline changes may not be reported</span>{review>0&&<span className="block text-warning">{review} kept on the cleaner’s phone for office review — the cleaner was removed from this appointment or its property was changed. Nothing was deleted or moved.</span>}</p>;})}
    {turno?.completed&&<div className="border-t border-border pt-2"><label className="flex items-center gap-2"><input type="checkbox" checked={!!turno.confirmed_at&&!turnoNeedsReview(turno.confirmed_at,turno.confirmed_ids,turno.photo_ids)} disabled={save.isPending} onChange={e=>save.mutate(e.target.checked)} />Uploaded to Turno</label>{turno.confirmed_at&&<p className="text-muted-foreground">Confirmed by {turno.confirmed_by??'administrator'} · {new Date(turno.confirmed_at).toLocaleString()}</p>}{turno.confirmed_at&&turnoNeedsReview(turno.confirmed_at,turno.confirmed_ids,turno.photo_ids)&&<p className="text-warning">New photos added — Turno upload needs another review.</p>}<p className="text-muted-foreground">Manual confirmation only. Google Photos transfer does not confirm a Turno upload.</p></div>}
  </div>;
}
