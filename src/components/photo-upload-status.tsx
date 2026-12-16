import { useEffect, useState, useSyncExternalStore } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { getPhotoQueues, getServerPhotoQueues, subscribePhotoQueues } from '@/lib/photo-upload-queue';
import { getServerWakeState, getWakeState, keepAwakeEnabled, setKeepAwakeEnabled, subscribeWakeState } from '@/lib/photo-wake-lock';
import { sendAllPhotosNow } from '@/lib/photo-send-all';
import { uploadStatusView } from '@/lib/photo-sync';
import { useT } from '@/lib/i18n';

const TONE = { uploading: 'text-primary', offline: 'text-warning', retry: 'text-warning', review: 'text-warning', done: 'text-success', none: '' } as const;

/**
 * One compact line that follows a cleaner's photos wherever they are in the app, even after the
 * appointment is finished or they clocked out. `sendAll` adds the small "Send All Now" link
 * (shown only while photos are outstanding).
 */
export function PhotoUploadStatus({ jobId, sendAll = !jobId }: { jobId?: string; sendAll?: boolean }) {
  const queues = useSyncExternalStore(subscribePhotoQueues, getPhotoQueues, getServerPhotoQueues);
  const wake = useSyncExternalStore(subscribeWakeState, getWakeState, getServerWakeState);
  const [viewer, setViewer] = useState<string | null>(null);
  const [online, setOnline] = useState(true);
  const [hidden, setHidden] = useState(false);
  const [details, setDetails] = useState(false);
  const [awake, setAwake] = useState(true);
  const t = useT();
  useEffect(() => {
    setAwake(keepAwakeEnabled());
    void supabase.auth.getSession().then(r => setViewer(r.data.session?.user.id ?? null));
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setViewer(s?.user.id ?? null));
    const update = () => setOnline(navigator.onLine !== false);
    update();
    window.addEventListener('online', update); window.addEventListener('offline', update);
    return () => { data.subscription.unsubscribe(); window.removeEventListener('online', update); window.removeEventListener('offline', update); };
  }, []);
  const scoped = queues.filter(q => q.scope.startsWith(`${viewer}:`) && (!jobId || q.scope === `${viewer}:${jobId}`));
  const items = scoped.flatMap(q => q.items);
  const failed = items.filter(i => i.status === 'failed');
  const pending = items.filter(i => i.status === 'storing' || i.status === 'waiting' || i.status === 'uploading');
  const saved = scoped.reduce((n, q) => n + q.saved, 0);
  const view = uploadStatusView({ saved, pending: pending.length, failed: failed.length, review: failed.filter(i => i.review).length, online });
  useEffect(() => {
    setHidden(false);
    if (view.kind !== 'done') return;
    const timer = setTimeout(() => setHidden(true), 5000);
    return () => clearTimeout(timer);
  }, [view.kind, saved]);
  if (view.kind === 'none' || hidden) return null;
  const text = view.kind === 'uploading' ? `${t('Uploading photos')} · ${view.done} ${t('of')} ${view.total}`
    : view.kind === 'offline' ? `${view.waiting} ${t('photos saved on device')} · ${t('Waiting for connection')}`
    : view.kind === 'retry' ? `${view.waiting} ${t('photos saved on device')} · ${t('Retrying soon')}`
    : view.kind === 'review' ? `${view.waiting} ${t('photos kept for office review')}`
    : `✓ ${t('All photos uploaded')}`;
  const hint = view.kind !== 'uploading' ? null
    : wake === 'active' ? t('The screen stays on until finished. Keep the app open.')
    : t('Keep this screen open until finished.');
  return (
    <div className="mt-1 text-xs" role="status" aria-live="polite">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <button type="button" className={`max-w-full text-left ${TONE[view.kind]}`} onClick={() => setDetails(v => !v)} aria-expanded={details}>{text}</button>
        {sendAll && view.waiting > 0 && <button type="button" className="font-semibold text-primary underline underline-offset-2" onClick={() => sendAllPhotosNow()}>{t('Send All Now')}</button>}
      </div>
      {hint && <p className="text-muted-foreground">{hint}</p>}
      {details && view.waiting > 0 && (
        <div className="mt-1 space-y-1 text-muted-foreground">
          <p>{t('Pending photos stay with their original appointment. Keep the app open when signal returns.')}</p>
          <p>{t('Photos cannot upload while the app is closed or the phone is locked.')}</p>
          {failed.some(i => !i.locallyStored) && <p className="text-destructive">{t('Some photos are not yet saved on this device. Free storage and retry before closing.')}</p>}
          {[...new Set(failed.map(i => i.error).filter(Boolean))].slice(0, 3).map(e => <p key={e}>{e}</p>)}
          <label className="flex items-center gap-2 text-foreground">
            <input type="checkbox" checked={awake} onChange={e => { setAwake(e.target.checked); setKeepAwakeEnabled(e.target.checked); }} />
            {t('Keep the screen on while photos upload')}
          </label>
          {awake && (wake === 'unsupported' || wake === 'denied') && <p>{t('This phone cannot keep the screen on by itself. Please keep the app open until photos finish.')}</p>}
        </div>
      )}
    </div>
  );
}
