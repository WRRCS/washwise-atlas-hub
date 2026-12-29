import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Camera, Check, AlertTriangle, LoaderCircle, Clock } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from './ui/dialog';
import { Button } from './ui/button';
import { getPhotoQueues, subscribePhotoQueues } from '@/lib/photo-upload-queue';
import { listViewerOutbox } from '@/lib/photo-outbox';
import { lastPhotoProgressAt, photoScopeStats } from '@/lib/photo-pace';
import { PHOTO_ASSIST_EVENT, photoAssistanceHint, photoIndicatorState, type PhotoIndicatorState } from '@/lib/photo-reminder';
import { sendAllPhotosNow } from '@/lib/photo-send-all';
import { supabase } from '@/integrations/supabase/client';
import { useT } from '@/lib/i18n';
import { toast } from 'sonner';
import { dayKeyTZ, zonedToUTCISO } from '@/lib/tz';
const EMPTY: PhotoIndicatorState = { total: 0, failed: 0, pending: 0, active: false, stalled: false, kind: 'none' };
const Assistance = createContext<{ state: PhotoIndicatorState; success: boolean; open: () => void }>({ state: EMPTY, success: false, open: () => {} });
const TONES = { none: '', uploading: 'text-primary', waiting: 'text-warning', attention: 'text-destructive' };
export function PhotoCameraIndicator() {
  const { state, success, open } = useContext(Assistance); const t = useT();
  if (!state.total && !success) return null;
  const label = success ? t('All photos uploaded successfully.') : `${state.total} ${t('photos waiting to upload')} · ${t(state.kind === 'uploading' ? 'Uploading photos' : state.kind === 'attention' ? 'Needs attention' : 'Waiting for connection')}`;
  return <button type="button" aria-label={label} title={label} onClick={open} className={`relative grid size-8 shrink-0 place-items-center rounded-md ${success ? 'text-success' : TONES[state.kind]}`}>
    {success ? <Check className="size-5" /> : <><Camera className="size-5" /><span className="absolute -right-1 -top-1 rounded-full bg-background px-1 text-[10px] font-bold tabular-nums ring-1 ring-current">{state.total}</span>{state.kind === 'attention' ? <AlertTriangle className="absolute bottom-0 right-0 size-3 bg-background" /> : state.active ? <LoaderCircle className="absolute bottom-0 right-0 size-3 animate-spin bg-background" /> : <Clock className="absolute bottom-0 right-0 size-3 bg-background" />}</>}
  </button>;
}
export function PhotoAssistanceProvider({ userId, children }: { userId: string; children: ReactNode }) {
  const t = useT(); const [state, setState] = useState(EMPTY); const [open, setOpen] = useState(false); const [clockAck, setClockAck] = useState(false); const [previous, setPrevious] = useState(false); const [success, setSuccess] = useState(false);
  const [hint, setHint] = useState('Keep WRRCS open and your screen unlocked until uploading finishes.');
  const sawOutstanding = useRef(false); const beganAt = useRef(0);
  useEffect(() => {
    let stopped = false, running = false, successTimer: ReturnType<typeof setTimeout> | undefined;
    let lowBattery = false, lowStorage = false; let removeBattery = () => {};
    setState(EMPTY); setOpen(false); setSuccess(false); sawOutstanding.current = false; beganAt.current = Date.now();
    const refresh = async () => {
      if (running || stopped) return; running = true;
      try {
        const stored = await listViewerOutbox(userId); if (stopped) return;
        const queues = getPhotoQueues(); const own = queues.filter(q => q.scope.startsWith(`${userId}:`));
        const next = photoIndicatorState(userId, queues, stored.map(i => i.id), navigator.onLine !== false, lastPhotoProgressAt() || beganAt.current, Date.now());
        setState(next);
        const weak = own.some(q => photoScopeStats(q.scope).lastError === 'weak_connection');
        setHint(photoAssistanceHint({ online: navigator.onLine !== false, failed: next.failed, stalled: next.stalled, weak, lowBattery, lowStorage }));
        if (next.total) sawOutstanding.current = true;
        else if (sawOutstanding.current) {
          sawOutstanding.current = false; setSuccess(true); setOpen(false); setClockAck(false);
          toast.success(t('All photos uploaded successfully.'), { duration: 5000 });
          successTimer = setTimeout(() => setSuccess(false), 5000);
        }
        const today = dayKeyTZ(new Date(), 'America/Los_Angeles');
        if (next.total && stored.length) {
          let seen = false; try { seen = sessionStorage.getItem(`photo-previous:${userId}:${today}`) === '1'; } catch { /* private mode */ }
          if (!seen) {
            const jobIds = [...new Set(stored.map(r => r.scope.split(':')[1]).filter((id): id is string => !!id))];
            const [{ data }, { data: oldJobs }] = await Promise.all([
              supabase.from('job_employees').select('job:jobs!inner(scheduled_start,published_at,status)').eq('employee_id', userId).gte('job.scheduled_start', zonedToUTCISO(today, '00:00', 'America/Los_Angeles')).lte('job.scheduled_start', zonedToUTCISO(today, '23:59', 'America/Los_Angeles')),
              supabase.from('jobs').select('scheduled_start').in('id', jobIds),
            ]);
            const working = data?.some(e => e.job?.published_at && e.job.status !== 'canceled' && dayKeyTZ(new Date(e.job.scheduled_start), 'America/Los_Angeles') === today);
            const earlier = oldJobs?.some(j => dayKeyTZ(new Date(j.scheduled_start), 'America/Los_Angeles') < today);
            if (working && earlier && !stopped) { try { sessionStorage.setItem(`photo-previous:${userId}:${today}`, '1'); } catch { /* optional suppression */ } setPrevious(true); setOpen(true); }
          }
        }
      } catch { /* Never clear photos or report success when local storage cannot be read. */ } finally { running = false; }
    };
    type Battery = EventTarget & { level: number; charging: boolean };
    const batteryApi = navigator as Navigator & { getBattery?: () => Promise<Battery> };
    if (batteryApi.getBattery) void batteryApi.getBattery().then(b => { if (stopped) return; const update = () => { lowBattery = b.level <= 0.2 && !b.charging; void refresh(); }; update(); b.addEventListener('levelchange', update); b.addEventListener('chargingchange', update); removeBattery = () => { b.removeEventListener('levelchange', update); b.removeEventListener('chargingchange', update); }; }).catch(() => {});
    if (navigator.storage?.estimate) void navigator.storage.estimate().then(e => { if (e.quota && e.usage != null) lowStorage = e.usage / e.quota > 0.95; }).catch(() => {});
    const assist = (event: Event) => { const detail = (event as CustomEvent<{ userId: string; clockOut?: boolean }>).detail; if (detail?.userId !== userId) return; setClockAck(!!detail.clockOut); setPrevious(false); setOpen(true); void refresh(); };
    const onChange = () => { void refresh(); }; const off = subscribePhotoQueues(onChange); const timer = setInterval(onChange, 5000);
    window.addEventListener(PHOTO_ASSIST_EVENT, assist); window.addEventListener('online', onChange); window.addEventListener('offline', onChange);
    const hash = () => { if (location.hash === '#photo-uploads') { setOpen(true); setPrevious(false); } }; hash(); window.addEventListener('hashchange', hash);
    void refresh();
    return () => { stopped = true; off(); clearInterval(timer); if (successTimer) clearTimeout(successTimer); removeBattery(); window.removeEventListener(PHOTO_ASSIST_EVENT, assist); window.removeEventListener('online', onChange); window.removeEventListener('offline', onChange); window.removeEventListener('hashchange', hash); };
  }, [userId, t]);
  const dismiss = () => { setOpen(false); setClockAck(false); setPrevious(false); };
  return <Assistance.Provider value={{ state, success, open: () => { setClockAck(false); setPrevious(false); setOpen(true); } }}>{children}
    <Dialog open={open} onOpenChange={v => { if (v || !clockAck) setOpen(v); }}><DialogContent className="max-w-sm" onEscapeKeyDown={e => { if (clockAck) e.preventDefault(); }} onPointerDownOutside={e => { if (clockAck) e.preventDefault(); }}>
      <DialogHeader><DialogTitle>{t(previous ? 'Photos from previous cleanings' : 'Photo uploads')}</DialogTitle><DialogDescription>{state.total} {t('photos waiting to upload')}</DialogDescription></DialogHeader>
      {clockAck && <p className="text-sm font-medium">{t('Clock-out is saved. Your hours will not change.')}</p>}
      {previous && <p className="text-sm font-medium">{t('You still have photos waiting to upload from previous cleanings.')}</p>}
      <p className="text-sm">{state.pending} {t('Waiting to upload')} · {state.failed} {t('failed')}</p>
      <p className="text-sm">{t(hint)}</p>
      <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">{['Plug in your phone if the battery is low.', 'Connect to a strong Wi-Fi network.', 'Close other unnecessary apps.', 'Keep WRRCS open and your screen unlocked.'].map(s => <li key={s}>{t(s)}</li>)}</ul>
      <p className="text-xs font-medium text-destructive">{t('Do not delete the app or clear its data while photos are waiting to upload.')}</p>
      <div className="flex flex-col gap-2"><Button onClick={() => { sendAllPhotosNow(); dismiss(); }}>{t('Send All Now')}</Button><Button variant="outline" onClick={dismiss}>{t('Remind Me Later')}</Button></div>
    </DialogContent></Dialog>
  </Assistance.Provider>;
}
