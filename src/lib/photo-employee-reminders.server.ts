import { mapWithConcurrency } from "./photo-upload-queue";
import type { SupabaseClient } from '@supabase/supabase-js';
import { employeePhotoPushText } from './photo-reminder';
import { reconcilePhotoReport } from './photo-reconcile.server';
import { sendWebPush } from './push.server';
/** One atomic employee-wide claim covers every appointment and device. Never retry uncertain sends. */
export async function sendEmployeePhotoReminder(db: SupabaseClient, employeeId: string, kind: 'automatic' | 'manual', actor: string | null = null) {
  const { data: claim, error } = await db.rpc('claim_photo_employee_reminder', { _employee: employeeId, _kind: kind, _actor: actor });
  if (error) throw new Error(error.message);
  if (!claim) return { employee_id: employeeId, status: 'skipped' };
  try {
    const { data: profile } = await db.from('profiles').select('tenant_id,is_active,language').eq('id', employeeId).single();
    if (profile) { const { data: practice } = await db.rpc('is_practice_tenant', { _tenant: profile.tenant_id }); if (practice) { await db.from('photo_employee_reminders').update({ status: 'suppressed', error: 'practice business' }).eq('id', claim); return { employee_id: employeeId, status: 'suppressed' }; } }
    const { data: reports, error: reportError } = await db.from('photo_sync_status').select('job_id,employee_id,pending_ids,failed_ids,review_ids,observed_at,progress_at').eq('employee_id', employeeId);
    if (reportError) throw new Error(reportError.message);
    const checked = await mapWithConcurrency(reports ?? [], 2, r => reconcilePhotoReport(db, r));
    const outstanding = checked.filter(r => r.pending_ids.length || r.failed_ids.length);
    const now = Date.now();
    if (!profile?.is_active || !outstanding.length || (kind === 'automatic' && outstanding.some(r => now - Date.parse(r.observed_at) > 5 * 60_000 || now - Date.parse(r.progress_at ?? r.observed_at) < 15 * 60_000))) {
      await db.from('photo_employee_reminders').update({ status: 'suppressed', error: 'resolved, progressing or stale report' }).eq('id', claim);
      return { employee_id: employeeId, status: 'suppressed' };
    }
    const { data: subs, error: subError } = await db.from('push_subscriptions').select('endpoint,p256dh,auth,permission_state').eq('user_id', employeeId).eq('tenant_id', profile.tenant_id);
    if (subError) throw new Error(subError.message);
    let accepted = false;
    const text = employeePhotoPushText(profile.language, kind === 'automatic');
    for (const sub of subs ?? []) {
      if (sub.permission_state === 'denied') continue;
      try { const result = await sendWebPush(sub, { ...text, url: '/my-jobs#photo-uploads', tag: 'employee-photo-pending', recipientUserId: employeeId, ttlSeconds: 900 }); accepted ||= result === 'sent'; } catch { /* retain honest aggregate failure */ }
    }
    const status = accepted ? 'accepted' : 'failed';
    await db.from('photo_employee_reminders').update({ status, error: accepted ? null : 'No registered device accepted this reminder' }).eq('id', claim);
    return { employee_id: employeeId, status };
  } catch (e) {
    await db.from('photo_employee_reminders').update({ status: 'failed', error: 'Reminder could not be sent' }).eq('id', claim);
    throw e;
  }
}
/** Existing private scheduler only. Fresh reports only; the database enforces workday/spacing/cap. */
export async function dispatchPhotoEmployeeReminders(db: SupabaseClient) {
  let after: string | undefined; const employees = new Set<string>();
  for (;;) {
    let q = db.from('photo_sync_status').select('id,employee_id').gte('observed_at', new Date(Date.now() - 5 * 60_000).toISOString()).or('pending_ids.neq.{},failed_ids.neq.{}').order('id').limit(500);
    if (after) q = q.gt('id', after);
    const { data, error } = await q; if (error) throw new Error(error.message); if (!data?.length) break;
    data.forEach(r => employees.add(r.employee_id)); after = data.at(-1)?.id;
  }
  for (const employee of employees) await sendEmployeePhotoReminder(db, employee, 'automatic');
}
