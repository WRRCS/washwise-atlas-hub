import type { PhotoQueueSnapshot } from './photo-upload-queue';
export const PHOTO_ASSIST_EVENT = 'wrrcs-photo-assistance';
export const PHOTO_STALL_MS = 15 * 60_000;
export type PhotoIndicatorState = { total: number; failed: number; pending: number; active: boolean; stalled: boolean; kind: 'none' | 'uploading' | 'waiting' | 'attention' };
export function photoIndicatorState(viewer: string, queues: readonly PhotoQueueSnapshot[], storedIds: readonly string[], online: boolean, progressAt: number, now: number): PhotoIndicatorState {
  const own = queues.filter(q => q.scope.startsWith(`${viewer}:`)).flatMap(q => q.items);
  const saved = new Set(own.filter(i => i.status === 'saved').map(i => i.id));
  const ids = new Set([...storedIds, ...own.filter(i => i.status !== 'saved').map(i => i.id)].filter(id => !saved.has(id)));
  const failed = new Set(own.filter(i => i.status === 'failed' && ids.has(i.id)).map(i => i.id)).size;
  const active = online && own.some(i => i.status === 'uploading') && now - progressAt < PHOTO_STALL_MS;
  const stalled = ids.size > 0 && progressAt > 0 && now - progressAt >= PHOTO_STALL_MS;
  return { total: ids.size, failed, pending: ids.size - failed, active, stalled, kind: !ids.size ? 'none' : failed || stalled ? 'attention' : active ? 'uploading' : 'waiting' };
}
export function photoAssistanceHint(i: { online: boolean; failed: number; stalled: boolean; weak: boolean; lowBattery: boolean; lowStorage: boolean }) {
  if (!i.online) return 'Your photos are saved on this device. Uploads will resume when you’re connected.';
  if (i.lowStorage) return 'Your device may be running low on storage. Free up space without deleting WRRCS or clearing its data.';
  if (i.lowBattery) return 'Please connect your phone to a charger to help finish uploading.';
  if (i.weak) return 'Your connection is slow. Connect to Wi-Fi to finish uploading.';
  if (i.failed) return 'Some photos couldn’t be uploaded. Connect to Wi-Fi and tap Send All Now.';
  if (i.stalled) return 'Uploads have paused. Keep WRRCS open and tap Send All Now.';
  return 'Keep WRRCS open and your screen unlocked until uploading finishes.';
}
export function automaticPhotoReminderDue(i: { outstanding: number; observedAt: number; progressAt: number; working: boolean; enabled: boolean; todayCount: number; lastAt: number | null }, now: number) {
  return i.outstanding > 0 && i.enabled && i.working && now - i.observedAt <= 5 * 60_000 && now - i.progressAt >= PHOTO_STALL_MS && i.todayCount < 2 && (i.lastAt === null || now - i.lastAt >= 2 * 60 * 60_000) && (i.lastAt === null || i.observedAt > i.lastAt);
}
export function employeePhotoPushText(language: string | null, automatic: boolean) {
  return language === 'uk' ? { title: 'WRRCS – Фото очікують', body: automatic ? 'Завантаження фото зупинилося. Підключіться до Wi-Fi, відкрийте WRRCS і натисніть «Надіслати всі зараз».' : 'Будь ласка, завершіть завантаження фото з прибирань. Підключіться до Wi-Fi, за потреби підключіть зарядний пристрій, відкрийте WRRCS і натисніть «Надіслати всі зараз».' }
    : { title: 'WRRCS – Photos Pending', body: automatic ? 'Your photos have stopped uploading. Connect to Wi-Fi, open WRRCS and tap Send All Now.' : 'Please finish uploading your outstanding cleaning photos. Connect to Wi-Fi, plug in your phone if needed, open WRRCS and tap Send All Now.' };
}
/** Confirmed appointment/uploader-bound server paths only; never filenames alone. */
export function withoutConfirmedPhotoIds(ids: readonly string[], paths: readonly string[]) { return [...new Set(ids)].filter(id => !paths.some(path => path.includes(`-p-${id}-`))); }
