import { describe, expect, it } from 'vitest';
import { automaticPhotoReminderDue, employeePhotoPushText, photoAssistanceHint, photoIndicatorState, withoutConfirmedPhotoIds } from '../../src/lib/photo-reminder';
import { photoErrorCode } from '../../src/lib/photo-pace';
import { UploadQueue, type PhotoQueueSnapshot } from '../../src/lib/photo-upload-queue';
const now = Date.parse('2026-12-29T18:00:00Z');
const due = { outstanding: 100, observedAt: now - 60_000, progressAt: now - 16 * 60_000, working: true, enabled: true, todayCount: 0, lastAt: null };
const queue = (scope: string, statuses: ('waiting' | 'failed' | 'saved' | 'uploading')[]): PhotoQueueSnapshot => ({ scope, saved: 0, items: statuses.map((status, i) => ({ id: `p${i}`, status, file: null, meta: {}, previewUrl: null })) });
describe('Phase 3 photo rules', () => {
  it('counts one pending photo', () => expect(photoIndicatorState('a', [], ['p0'], true, now, now)).toMatchObject({ total: 1, pending: 1, kind: 'waiting' }));
  it('deduplicates failed, pending and durable ids, excluding another employee', () => {
    expect(photoIndicatorState('a', [queue('a:j', ['failed', 'waiting']), queue('b:j', ['failed'])], ['p0', 'p1'], true, now, now)).toMatchObject({ total: 2, failed: 1, pending: 1, kind: 'attention' });
  });
  it('handles 150 photos across appointments without double counting', () => {
    const ids = Array.from({ length: 150 }, (_, i) => `p${i}`);
    expect(photoIndicatorState('a', [queue('a:j', ['uploading'])], ids, true, now, now)).toMatchObject({ total: 150, kind: 'uploading' });
  });
  it('does not call waiting online photos active, and detects offline/stalled uploads', () => {
    expect(photoIndicatorState('a', [queue('a:j', ['waiting'])], [], true, now, now).kind).toBe('waiting');
    expect(photoIndicatorState('a', [queue('a:j', ['uploading'])], [], false, now, now).kind).toBe('waiting');
    expect(photoIndicatorState('a', [queue('a:j', ['uploading'])], [], true, now - 16 * 60_000, now).kind).toBe('attention');
  });
  it('confirmed photos no longer count even while local deletion finishes', () => expect(photoIndicatorState('a', [queue('a:j', ['saved'])], ['p0'], true, now, now).total).toBe(0));
  it('reconciles exact tracked ids, never filename-only or prefix matches', () => expect(withoutConfirmedPhotoIds(['abc', 'abcd', 'legacy'], ['a-p-abc-image.jpg', 'legacy.jpg'])).toEqual(['abcd', 'legacy']));
  it('allows a fresh stalled working employee with push enabled', () => expect(automaticPhotoReminderDue(due, now)).toBe(true));
  it('requires 15 minutes with no progress', () => expect(automaticPhotoReminderDue({ ...due, progressAt: now - 14 * 60_000 }, now)).toBe(false));
  it('stops after two across appointments/devices and spaces by two hours', () => {
    expect(automaticPhotoReminderDue({ ...due, todayCount: 2 }, now)).toBe(false);
    expect(automaticPhotoReminderDue({ ...due, lastAt: now - 119 * 60_000 }, now)).toBe(false);
    expect(automaticPhotoReminderDue({ ...due, todayCount: 1, lastAt: now - 121 * 60_000 }, now)).toBe(true);
  });
  it('never repeats solely on stale or unverified reports, days off, denied push or resolved counts', () => {
    expect(automaticPhotoReminderDue({ ...due, observedAt: now - 6 * 60_000 }, now)).toBe(false);
    expect(automaticPhotoReminderDue({ ...due, working: false }, now)).toBe(false);
    expect(automaticPhotoReminderDue({ ...due, enabled: false }, now)).toBe(false);
    expect(automaticPhotoReminderDue({ ...due, outstanding: 0 }, now)).toBe(false);
    expect(automaticPhotoReminderDue({ ...due, observedAt: now - 125 * 60_000, lastAt: now - 121 * 60_000 }, now)).toBe(false);
  });
  it('distinguishes explicit authentication and storage errors without guessing from a generic failure', () => {
    expect(photoErrorCode(new Error('JWT expired'))).toBe('signed_out');
    expect(photoErrorCode({ name: 'QuotaExceededError' })).toBe('device_storage');
    expect(photoErrorCode(new Error('Server quota exceeded'))).toBe('other');
    expect(photoErrorCode(new Error('Upload failed'))).toBe('other');
  });
  it('only uses supported diagnostic evidence', () => {
    const i = { online: true, failed: 0, stalled: false, weak: false, lowBattery: false, lowStorage: false };
    expect(photoAssistanceHint(i)).not.toMatch(/battery|storage|slow/);
    expect(photoAssistanceHint({ ...i, online: false })).toContain('saved on this device');
    expect(photoAssistanceHint({ ...i, lowBattery: true })).toContain('charger');
    expect(photoAssistanceHint({ ...i, lowStorage: true })).toContain('without deleting');
    expect(photoAssistanceHint({ ...i, weak: true })).toContain('slow');
  });
  it('push instructions follow selected English/Ukrainian language', () => {
    expect(employeePhotoPushText('en', true).title).toBe('WRRCS – Photos Pending');
    expect(employeePhotoPushText('uk', false).body).toContain('Підключіться');
    expect(employeePhotoPushText('uk', true).title).not.toContain('Photos Pending');
  });
  it('Send All resumes failed photos on every date without clock actions or removal', async () => {
    const calls: string[] = []; let failing = true;
    const queues = ['old', 'today'].map(scope => new UploadQueue({ upload: async () => { calls.push(scope); if (failing) throw new Error('offline'); return scope; } }, 1));
    queues.forEach(q => q.addStored(['one'])); await new Promise(r => setTimeout(r, 0));
    expect(queues.every(q => q.getItems()[0]?.status === 'failed')).toBe(true);
    failing = false; queues.forEach(q => q.resume(true)); await new Promise(r => setTimeout(r, 0));
    expect(queues.every(q => q.getItems()[0]?.status === 'saved')).toBe(true); expect(calls).toEqual(['old', 'today', 'old', 'today']);
  });
});
