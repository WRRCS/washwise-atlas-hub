import { z } from 'zod';

// Version only this read query: never invalidate or touch a cleaner's photo outbox.
export const PHOTO_MONITOR_QUERY_KEY = ['photo-upload-monitor', 'reminders-v2'] as const;
const count = z.number().finite().int().nonnegative();
const stamp = z.string().refine(v => Number.isFinite(Date.parse(v)));
const nullableStamp = stamp.nullable();
const job = z.object({ job_id: z.string().min(1), label: z.string(), date: nullableStamp,
  status: z.string().nullable(), pending: count, failed: count, review: count, last_report: stamp });
const reminder = z.object({ kind: z.enum(['automatic', 'manual']), claimed_at: stamp,
  status: z.string(), initiator: z.string().nullable().optional() });
const employee = z.object({ employee_id: z.string().min(1), name: z.string(), appointments: count,
  pending: count, failed: count, review: count, oldest_date: nullableStamp, last_report: stamp,
  bytes: z.number().finite().nonnegative().nullable(), jobs: z.array(job),
  last_success_at: nullableStamp, last_attempt_at: nullableStamp, last_error: z.string().nullable(),
  retry_attempts: count, compression: z.enum(['on', 'off', 'unknown']), compression_reason: z.string().nullable(),
  server_uploaded: count.nullable().optional(), server_last_upload: nullableStamp.optional(),
  alerts: z.array(z.string()).nullish().transform(v => v ?? []),
  // Old read-cache entries predate Phase 3. Missing history is UNKNOWN, not "never reminded".
  reminders: z.array(reminder).nullish(), push_available: z.boolean().nullish(),
}).transform(e => ({ ...e, reminders: e.reminders ?? [], reminder_history_available: Array.isArray(e.reminders),
  push_available: e.push_available ?? null }));
export type PhotoMonitorEmployee = z.infer<typeof employee>;
export function readPhotoMonitor(value: unknown): { employees: PhotoMonitorEmployee[]; unavailable: boolean } {
  if (!value || typeof value !== 'object' || !('employees' in value) || !Array.isArray(value.employees))
    return { employees: [], unavailable: true };
  const employees: PhotoMonitorEmployee[] = [];
  let unavailable = false;
  for (const row of value.employees) {
    const parsed = employee.safeParse(row);
    if (parsed.success) employees.push(parsed.data);
    else unavailable = true;
  }
  return { employees, unavailable };
}
export function canRemindPhotoEmployee(e: PhotoMonitorEmployee, now = Date.now()) {
  return e.push_available === true && e.reminder_history_available &&
    !e.reminders.some(r => now - Date.parse(r.claimed_at) < 15 * 60_000);
}