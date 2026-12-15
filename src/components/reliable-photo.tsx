import { useEffect, useRef, useState } from 'react';
import { useT } from '@/lib/i18n';
/** Retry display failures without ever changing or deleting the saved photo. */
export function ReliablePhoto({ url, fallback, alt, className, onRefresh }: { url:string|null; fallback?:string|null; alt:string; className?:string; onRefresh?:()=>void }) {
  const t=useT();
  const [source,setSource]=useState(url??fallback??null);
  const [failed,setFailed]=useState(false);
  const [attempt,setAttempt]=useState(0);
  const refreshes=useRef(0);
  useEffect(()=>{setSource(url??fallback??null);setFailed(false);},[url,fallback]);
  useEffect(()=>{
    if(!failed||attempt>=3)return;
    const timer=setTimeout(()=>{setAttempt(n=>n+1);setFailed(false);if(onRefresh&&refreshes.current<2){refreshes.current++;onRefresh();}},[1000,5000,15000][attempt]??15000);
    return()=>clearTimeout(timer);
  },[failed,attempt,onRefresh]);
  if(!source||failed)return <span role="status" className={`${className??''} grid place-items-center bg-muted text-muted-foreground text-xs p-2`}>{t('Photo saved · preview unavailable')}{attempt<3?` · ${t('Retrying…')}`:''}</span>;
  return <img src={source} alt={alt} loading="lazy" decoding="async" className={className} onError={()=>{if(fallback&&source!==fallback)setSource(fallback);else setFailed(true);}} />;
}
