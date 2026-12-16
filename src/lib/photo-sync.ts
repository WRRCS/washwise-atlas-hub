import type { PhotoErrorCode } from './photo-pace';
export const PHOTO_UNRESOLVED_MS = 30 * 60 * 1000;
export function unresolvedPhotoIds(pending: readonly string[], failed: readonly string[]) { return [...new Set([...pending, ...failed])]; }
export function shouldAlertUnresolvedPhotos(completedAt: string | null, pending: readonly string[], failed: readonly string[], now = Date.now()) {
  return !!completedAt && Number.isFinite(Date.parse(completedAt)) && now - Date.parse(completedAt) >= PHOTO_UNRESOLVED_MS && unresolvedPhotoIds(pending, failed).length > 0;
}
export function turnoNeedsReview(confirmedAt: string | null, confirmedIds: readonly string[], currentIds: readonly string[]) {
  return !confirmedAt || currentIds.some(id => !confirmedIds.includes(id));
}


/** Plain descriptions of what the phone last reported, shown to the office instead of technical codes. */
export const PHOTO_ERROR_TEXT: Record<PhotoErrorCode, string> = {
  weak_connection: 'Weak connection: an upload stopped moving, was cancelled and is retried automatically.',
  offline: 'The phone had no internet connection.',
  signed_out: 'The cleaner was signed out. Photos stay on the phone and continue after they sign in again.',
  office_review: 'Held for office review: the cleaner was removed from the appointment or its property was changed.',
  device_storage: 'The phone could not keep a photo because its storage is full.',
  photo_unreadable: 'A photo file was empty or not an image.',
  other: 'An upload did not go through and is retried automatically.',
};
export function describePhotoError(code: string | null | undefined): string | null {
  return code && code in PHOTO_ERROR_TEXT ? PHOTO_ERROR_TEXT[code as PhotoErrorCode] : null;
}

export type PhotoAlertKind = 'stalled_backlog' | 'repeated_failures' | 'compression_off' | 'office_review';
export const PHOTO_ALERT_LABEL: Record<PhotoAlertKind, string> = {
  stalled_backlog: 'Large backlog not moving',
  repeated_failures: 'Photos failing repeatedly',
  compression_off: 'Photo shrinking is off',
  office_review: 'Held for office review',
};
/** Wording of the owner/manager alert for one cleaner's unresolved problem. */
export function photoAttentionText(kind: PhotoAlertKind, cleaner: string, count: number): { title: string; body: string } {
  const name = cleaner.trim() || 'A cleaner';
  switch (kind) {
    case 'stalled_backlog': return { title: 'Photo uploads are not moving', body: `${name}: ${count} photos are still on their phone and none has uploaded for 15 minutes or more (last report from the phone).` };
    case 'repeated_failures': return { title: 'Photos keep failing to upload', body: `${name}: ${count} photos have failed several times. They stay on the phone and keep retrying.` };
    case 'compression_off': return { title: 'Photo shrinking is off on a phone', body: `${name}'s phone ran low on memory, so photos are being sent full size for now. It switches back on by itself.` };
    case 'office_review': return { title: 'Photos held for office review', body: `${name}: ${count} photos are kept on their phone because the appointment's cleaner or property changed. Nothing was deleted or moved.` };
  }
}

/** What the compact employee indicator shows. */
export type UploadStatusView = { kind: 'none' | 'uploading' | 'offline' | 'retry' | 'review' | 'done'; done: number; total: number; waiting: number };
export function uploadStatusView(i: { saved: number; pending: number; failed: number; review: number; online: boolean }): UploadStatusView {
  const waiting = i.pending + i.failed, total = i.saved + waiting;
  if (!waiting) return { kind: i.saved > 0 ? 'done' : 'none', done: i.saved, total, waiting };
  if (!i.online) return { kind: 'offline', done: i.saved, total, waiting };
  if (i.pending > 0) return { kind: 'uploading', done: i.saved, total, waiting };
  return { kind: i.review >= i.failed ? 'review' : 'retry', done: i.saved, total, waiting };
}

export type SyncRow = {
  job_id: string; employee_id: string; device_id: string; pending_ids: string[]; failed_ids: string[]; review_ids: string[]; observed_at: string;
  pending_bytes: number | null; retry_attempts: number; last_success_at: string | null; last_attempt_at: string | null; last_error: string | null;
  compression_enabled: boolean | null; compression_reason: string | null;
};
export type MonitorJob = { job_id: string; label: string; date: string | null; status: string | null; pending: number; failed: number; review: number; last_report: string };
export type MonitorEmployee = {
  employee_id: string; name: string; appointments: number; pending: number; failed: number; review: number;
  oldest_date: string | null; last_report: string; bytes: number | null; jobs: MonitorJob[];
  last_success_at: string | null; last_attempt_at: string | null; last_error: string | null; retry_attempts: number;
  compression: 'on' | 'off' | 'unknown'; compression_reason: string | null;
};
const latest = (values: (string | null)[]) => values.filter((v): v is string => !!v).sort().at(-1) ?? null;

/**
 * Groups the phones' last reports into one line per cleaner. Only cleaners with photos still
 * outstanding (pending, failed or held) appear, so resolved problems drop off by themselves.
 */
export function summarizePhotoMonitor(rows: readonly SyncRow[], jobs: Readonly<Record<string, { label: string; scheduled_start: string | null; status: string | null }>>, names: Readonly<Record<string, string>>): MonitorEmployee[] {
  const byEmployee = new Map<string, SyncRow[]>();
  for (const row of rows) byEmployee.set(row.employee_id, [...(byEmployee.get(row.employee_id) ?? []), row]);
  const out: MonitorEmployee[] = [];
  for (const [employee_id, all] of byEmployee) {
    const open = all.filter((r) => r.pending_ids.length || r.failed_ids.length || r.review_ids.length);
    if (!open.length) continue;
    const byJob = new Map<string, SyncRow[]>();
    for (const row of open) byJob.set(row.job_id, [...(byJob.get(row.job_id) ?? []), row]);
    const jobList: MonitorJob[] = [...byJob].map(([job_id, list]) => {
      const failed = new Set(list.flatMap((r) => r.failed_ids));
      // A photo one phone reports as failed is not counted again as pending.
      const pending = new Set(list.flatMap((r) => r.pending_ids).filter((id) => !failed.has(id)));
      const info = jobs[job_id];
      return { job_id, label: info?.label ?? 'Appointment', date: info?.scheduled_start ?? null, status: info?.status ?? null, pending: pending.size, failed: failed.size, review: new Set(list.flatMap((r) => r.review_ids)).size, last_report: latest(list.map((r) => r.observed_at)) ?? '' };
    }).sort((a, b) => (a.date ?? '').localeCompare(b.date ?? ''));
    const sized = open.filter((r) => r.pending_bytes !== null);
    // Shrinking is a setting of the phone, so the newest report that mentions it wins.
    const shrink = [...all].filter((r) => r.compression_enabled !== null).sort((a, b) => b.observed_at.localeCompare(a.observed_at))[0];
    const failing = open.filter((r) => r.failed_ids.length).sort((a, b) => b.observed_at.localeCompare(a.observed_at))[0];
    out.push({
      employee_id, name: names[employee_id] ?? 'Team member', appointments: jobList.length,
      pending: jobList.reduce((n, j) => n + j.pending, 0), failed: jobList.reduce((n, j) => n + j.failed, 0), review: jobList.reduce((n, j) => n + j.review, 0),
      oldest_date: jobList.map((j) => j.date).filter((d): d is string => !!d).sort()[0] ?? null,
      last_report: latest(all.map((r) => r.observed_at)) ?? '',
      bytes: sized.length ? sized.reduce((n, r) => n + (r.pending_bytes ?? 0), 0) : null,
      jobs: jobList,
      last_success_at: latest(all.map((r) => r.last_success_at)), last_attempt_at: latest(all.map((r) => r.last_attempt_at)),
      last_error: failing?.last_error ?? null, retry_attempts: open.reduce((n, r) => Math.max(n, r.retry_attempts), 0),
      compression: !shrink ? 'unknown' : shrink.compression_enabled ? 'on' : 'off', compression_reason: shrink?.compression_enabled === false ? shrink.compression_reason : null,
    });
  }
  return out.sort((a, b) => (b.pending + b.failed) - (a.pending + a.failed) || a.name.localeCompare(b.name));
}

/** Whether the outstanding count went down since the phone's previous report (the server's own clock decides "no progress"). */
export function photoProgressAt(previous: { outstanding: number; progress_at: string | null; observed_at: string } | null, outstanding: number, nowIso: string): string {
  if (!previous || outstanding < previous.outstanding) return nowIso;
  return previous.progress_at ?? previous.observed_at;
}
