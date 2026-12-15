import { useEffect, useState, useSyncExternalStore } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { getPhotoQueues, getServerPhotoQueues, subscribePhotoQueues, resumeAllPhotoQueues } from '@/lib/photo-upload-queue';
import { useT } from '@/lib/i18n';
/** One compact status follows pending images even after their appointment disappears. */
export function PhotoUploadStatus({jobId}:{jobId?:string}){
  const queues=useSyncExternalStore(subscribePhotoQueues,getPhotoQueues,getServerPhotoQueues);
  const [viewer,setViewer]=useState<string|null>(null);
  const [online,setOnline]=useState(true);
  const [hidden,setHidden]=useState(false);
  const [details,setDetails]=useState(false);
  const t=useT();
  useEffect(()=>{void supabase.auth.getSession().then(r=>setViewer(r.data.session?.user.id??null));const {data}=supabase.auth.onAuthStateChange((_e,s)=>setViewer(s?.user.id??null)); const update=()=>setOnline(navigator.onLine!==false);update();window.addEventListener('online',update);window.addEventListener('offline',update);return()=>{data.subscription.unsubscribe();window.removeEventListener('online',update);window.removeEventListener('offline',update);};},[]);
  const scoped=queues.filter(q=>q.scope.startsWith(`${viewer}:`)&&(!jobId||q.scope===`${viewer}:${jobId}`));
  const items=scoped.flatMap(q=>q.items);
  const failed=items.filter(i=>i.status==='failed');
  const pending=items.filter(i=>i.status==='storing'||i.status==='waiting'||i.status==='uploading');
  const saved=scoped.reduce((n,q)=>n+q.saved,0);
  useEffect(()=>{setHidden(false);if(pending.length||failed.length||!saved)return;const timer=setTimeout(()=>setHidden(true),5000);return()=>clearTimeout(timer);},[pending.length,failed.length,saved]);
  if((!items.length&&!saved)||hidden)return null;
  const text=failed.length?`${failed.length} ${t('failed')} · ${t('Retry')}`:!online?`${items.filter(i=>i.locallyStored&&i.status!=='saved').length} ${t('saved on device')} · ${t('Waiting for signal')}`:pending.length?`${saved} ${t('uploaded')} · ${pending.length} ${t('pending')}`:`✓ ${saved} ${t('uploaded')}`;
  return <div className="mt-1 text-xs"><button type="button" className={`max-w-full text-left ${failed.length?'text-destructive':!online?'text-warning':pending.length?'text-primary':'text-success'}`} onClick={()=>{setDetails(v=>!v);if(failed.length)resumeAllPhotoQueues();}} aria-expanded={details}>{text}</button>{details&&<div className="mt-1 text-muted-foreground" role="status">{t('Pending photos stay with their original appointment. Keep the app open when signal returns.')}{failed.some(i=>!i.locallyStored)&&<p className="text-destructive">{t('Some photos are not yet saved on this device. Free storage and retry before closing.')}</p>}{failed.map(i=><p key={i.id}>{i.error}</p>)}</div>}</div>;
}
