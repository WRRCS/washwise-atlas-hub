import type { SupabaseClient } from '@supabase/supabase-js';
import { withoutConfirmedPhotoIds } from './photo-reminder';
export async function confirmedPhotoPaths(db: SupabaseClient, jobId: string, employeeId: string) {
  const paths: string[] = []; let after: string | undefined;
  for (;;) {
    let q = db.from('job_photos').select('id,storage_path').eq('job_id', jobId).eq('uploaded_by', employeeId).order('id').limit(500);
    if (after) q = q.gt('id', after);
    const { data, error } = await q; if (error) throw new Error(error.message);
    if (!data?.length) break;
    paths.push(...data.map(p => p.storage_path)); after = data.at(-1)?.id;
  }
  return paths;
}
export async function reconcilePhotoReport<T extends { job_id: string; employee_id: string; pending_ids: string[]; failed_ids: string[]; review_ids: string[]; pending_bytes?: number | null }>(db: SupabaseClient, row: T): Promise<T> {
  const paths = await confirmedPhotoPaths(db, row.job_id, row.employee_id);
  const pending_ids = withoutConfirmedPhotoIds(row.pending_ids, paths), failed_ids = withoutConfirmedPhotoIds(row.failed_ids, paths), review_ids = withoutConfirmedPhotoIds(row.review_ids, paths);
  const before = new Set([...row.pending_ids, ...row.failed_ids]).size, after = new Set([...pending_ids, ...failed_ids]).size;
  return { ...row, pending_ids, failed_ids, review_ids, ...(row.pending_bytes != null && before ? { pending_bytes: Math.round(row.pending_bytes * after / before) } : {}) };
}
