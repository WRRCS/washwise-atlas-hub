import { useEffect, useState } from "react";
import { reportPhotoSync } from "@/lib/photo-sync.functions";
import { useServerFn } from "@tanstack/react-start";
import { useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { jobPhotoQueue, onJobPhotoSaved, type JobPhotoMeta } from "@/lib/job-photo-queue";
import { listViewerOutbox, loadOutbox, sendableOutboxJob, strandedLeavingJob, type OutboxRecord } from "@/lib/photo-outbox";
import { resumeAllPhotoQueues, pauseAllPhotoQueues, subscribePhotoQueues, getPhotoQueues } from "@/lib/photo-upload-queue";
import { averagePhotoBytes, markRecentPhotoScope, notePhotoProgress, photoScopeStats, photoTransferAt, subscribePhotoPace } from "@/lib/photo-pace";
import { releasePhotoWakeLock, updatePhotoWakeLock } from "@/lib/photo-wake-lock";
import { onSendAllPhotos } from "@/lib/photo-send-all";
import { browserShrinkStore, shrinkStatus } from "@/lib/photo-compress";
import { outboxScope } from "@/lib/photo-outbox";
import { withTimeout } from "@/lib/photo-transfer";
import { dayKeyTZ } from "@/lib/tz";

/**
 * Always-on helper for signed-in users: photos left on the phone (app closed,
 * no signal, or handed off from the Leaving screen) are put back in line and
 * sent as soon as signal returns, whichever page the cleaner is on.
 */
const OUTBOX_START_DELAY_MS = 3000;

export function PhotoOutboxSender() {
  const qc = useQueryClient();
  const report = useServerFn(reportPhotoSync);
  const [viewerId, setViewerId] = useState<string | null>(null);

  useEffect(() => {
    void supabase.auth.getSession().then(({ data: { session } }) => setViewerId(session?.user.id ?? null));
    const { data } = supabase.auth.onAuthStateChange((_event, session) => setViewerId(session?.user.id ?? null));
    return () => data.subscription.unsubscribe();
  }, []);

  useEffect(() => onJobPhotoSaved((jobId) => {
    void qc.invalidateQueries({ queryKey: ["job-photos", jobId] }, { cancelRefetch: false });
  }), [qc]);

  useEffect(() => {
    if (!viewerId) return;
    let cancelled = false;
    // Let the first screen open before the phone starts working through saved photos.
    // Only ids are listed here (no image data is read), so hundreds of waiting photos stay cheap.
    let listing = false;
    // Which appointments are today's (looked up once each): their photos go ahead of older backlog.
    const todays = new Map<string, boolean>();
    const prioritize = async (jobIds: string[]) => {
      const unknown = jobIds.filter((id) => !todays.has(id));
      if (!unknown.length) return;
      try {
        const { data } = await withTimeout(async (signal) => supabase.from("jobs").select("id,scheduled_start").in("id", unknown).abortSignal(signal), 5000);
        const today = dayKeyTZ(new Date(), "America/Los_Angeles");
        for (const job of data ?? []) {
          const recent = dayKeyTZ(new Date(job.scheduled_start), "America/Los_Angeles") === today;
          todays.set(job.id, recent);
          if (recent) markRecentPhotoScope(outboxScope(viewerId, job.id));
        }
      } catch { /* No signal: photos still send, simply in the order they are found. */ }
    };
    const restore = () => {
      if (cancelled || listing) return;
      listing = true;
      void listViewerOutbox(viewerId).then(async (entries) => {
        if (cancelled) return;
        const byJob = new Map<string, string[]>();
        const leavingScopes = new Set<string>();
        for (const e of entries) {
          const jobId = sendableOutboxJob(e.scope, viewerId);
          if (jobId) byJob.set(jobId, [...(byJob.get(jobId) ?? []), e.id]);
          else if (e.scope.endsWith(":leaving")) leavingScopes.add(e.scope);
        }
        await prioritize([...byJob.keys()]);
        if (cancelled) return;
        for (const [jobId, ids] of byJob) jobPhotoQueue(viewerId, jobId).addStored(ids);
        resumeAllPhotoQueues(true);
        if (leavingScopes.size) {
          const leaving: OutboxRecord<JobPhotoMeta>[] = [];
          for (const scope of leavingScopes) leaving.push(...await loadOutbox<JobPhotoMeta>(scope));
          await rescueLeavingPhotos(viewerId, leaving, () => cancelled);
        }
      }).catch(() => { /* Originals remain on the device; the next foreground event tries again. */ })
        .finally(() => { listing = false; });
    };
    const start = window.setTimeout(() => { notePhotoProgress(); restore(); }, OUTBOX_START_DELAY_MS);
    // Signal back, app brought forward, or "Send All Now": re-read the phone and retry everything at once.
    const resume = () => { notePhotoProgress(); restore(); resumeAllPhotoQueues(true); };
    const offSendAll = onSendAllPhotos(resume);
    const visible = () => { if (document.visibilityState === "visible") resume(); };
    // The frequent check only retries what is due; the stored list is re-read rarely and never with image data.
    const timer = window.setInterval(() => { if (navigator.onLine !== false) resumeAllPhotoQueues(false); }, 20_000);
    const relist = window.setInterval(() => { if (document.visibilityState === "visible") restore(); }, 5 * 60_000);
    window.addEventListener("online", resume);
    window.addEventListener("pageshow", resume);
    document.addEventListener("visibilitychange", visible);
    return () => {
      cancelled = true;
      offSendAll();
      window.clearTimeout(start);
      window.clearInterval(timer);
      window.clearInterval(relist);
      window.removeEventListener("online", resume);
      window.removeEventListener("pageshow", resume);
      document.removeEventListener("visibilitychange", visible);
      pauseAllPhotoQueues();
    };
  }, [viewerId]);

  // Keep the screen on only while this cleaner's photos are actually moving.
  useEffect(() => {
    if (!viewerId) return;
    const evaluate = () => {
      const sending = getPhotoQueues().some((q) => q.scope.startsWith(`${viewerId}:`) && q.items.some((i) => i.status === "storing" || i.status === "waiting" || i.status === "uploading"));
      void updatePhotoWakeLock(sending);
    };
    const offQueues = subscribePhotoQueues(evaluate), offPace = subscribePhotoPace(evaluate);
    const timer = window.setInterval(evaluate, 30_000);
    window.addEventListener("online", evaluate);
    window.addEventListener("offline", evaluate);
    document.addEventListener("visibilitychange", evaluate);
    evaluate();
    return () => {
      offQueues(); offPace(); window.clearInterval(timer);
      window.removeEventListener("online", evaluate);
      window.removeEventListener("offline", evaluate);
      document.removeEventListener("visibilitychange", evaluate);
      void releasePhotoWakeLock();
    };
  }, [viewerId]);

  useEffect(() => {
    if (!viewerId) return;
    let deviceId: string;
    try { const key=`wrrcs-photo-device:${viewerId}`;deviceId=localStorage.getItem(key)??crypto.randomUUID();localStorage.setItem(key,deviceId); } catch { return; }
    const sent=new Map<string,string>();
    const reportedAt = new Map<string, number>();
    let running=false;
    const send=async()=>{
      if(running||navigator.onLine===false)return;
      running=true;
      try { for(const q of getPhotoQueues()){
        const jobId=sendableOutboxJob(q.scope,viewerId);if(!jobId)continue;
        const pending_ids=q.items.filter(i=>i.status==='storing'||i.status==='waiting'||i.status==='uploading').map(i=>i.id);
        const failed_ids=q.items.filter(i=>i.status==='failed').map(i=>i.id);
        const review_ids=q.items.filter(i=>i.status==='failed'&&i.review).map(i=>i.id);
        // Diagnostics the office sees as "last reported by the phone": never a claim about what is happening now.
        const stats=photoScopeStats(q.scope),shrink=shrinkStatus(browserShrinkStore()),average=averagePhotoBytes();
        const outstanding=pending_ids.length+failed_ids.length;
        const retry_attempts=q.items.reduce((n,i)=>i.status==='saved'?n:Math.max(n,i.attempts??0),0);
        const iso=(ms:number|null)=>ms?new Date(ms).toISOString():null;
        const signature=JSON.stringify([pending_ids,failed_ids,review_ids,shrink.enabled,stats.lastError,retry_attempts]);if(sent.get(jobId)===signature && Date.now() - (reportedAt.get(jobId) ?? 0) < 60_000)continue;
        try{await report({data:{job_id:jobId,device_id:deviceId,pending_ids,failed_ids,review_ids,pending_bytes:average&&outstanding?average*outstanding:null,retry_attempts,transfer_at:iso(photoTransferAt(q.scope)),last_success_at:iso(stats.lastSuccessAt),last_attempt_at:iso(stats.lastAttemptAt),last_error:failed_ids.length?stats.lastError:null,compression_enabled:shrink.enabled,compression_reason:shrink.reason}});sent.set(jobId,signature);reportedAt.set(jobId, Date.now());}catch{/* Last-known data stays visibly stale; never pretend this report arrived. */}
      }}finally{running=false;}
    };
    let debounce: ReturnType<typeof setTimeout>|undefined;
    const changed=()=>{if(debounce===undefined)debounce=setTimeout(()=>{debounce=undefined;void send();},10000);};
    const unsub=subscribePhotoQueues(changed);changed();
    const online=()=>{void send();};window.addEventListener('online',online);
    const heartbeat = window.setInterval(() => { if (document.visibilityState === 'visible') void send(); }, 60_000);
    return()=>{unsub();clearInterval(heartbeat);if(debounce)clearTimeout(debounce);window.removeEventListener('online',online);};
  },[viewerId,report]);

  return null;
}

/** Sends Leaving-screen photos the cleaner can no longer reach (see strandedLeavingJob). */
async function rescueLeavingPhotos(viewerId: string, kept: OutboxRecord<JobPhotoMeta>[], isCancelled: () => boolean) {
  const leaving = kept.filter((r) => r.scope.endsWith(":leaving"));
  if (!leaving.length) return;
  const jobIds = Array.from(new Set(leaving.map((r) => r.scope.split(":")[1]).filter(Boolean)));
  const [open, jobs] = await Promise.all([
    supabase.from("time_entries").select("job_id").eq("user_id", viewerId).is("ended_at", null),
    supabase.from("jobs").select("id, status").in("id", jobIds),
  ]);
  // Without a clear answer (no signal), leave them on the Leaving screen for now.
  if (open.error || jobs.error || isCancelled()) return;
  const state = {
    openJobIds: new Set((open.data ?? []).map((r) => r.job_id)),
    finishedJobIds: new Set((jobs.data ?? []).filter((j) => j.status === "completed" || j.status === "canceled").map((j) => j.id)),
  };
  const byJob = new Map<string, OutboxRecord<JobPhotoMeta>[]>();
  for (const r of leaving) {
    const jobId = strandedLeavingJob(r, viewerId, state);
    if (jobId) byJob.set(jobId, [...(byJob.get(jobId) ?? []), r]);
  }
  for (const [jobId, records] of byJob) {
    // Not "stored": the phone copy is re-filed under the background sender (same id) until it is saved.
    jobPhotoQueue(viewerId, jobId).add(records.map((r) => ({
      id: r.id,
      file: r.file,
      previewUrl: null,
      meta: {
        photo_type: r.meta.photo_type ?? "after",
        taken_at: typeof r.meta.taken_at === "string" ? r.meta.taken_at : new Date(r.createdAt).toISOString(),
        caption: typeof r.meta.caption === "string" ? r.meta.caption : undefined,
        assignment_id: typeof r.meta.assignment_id === "string" ? r.meta.assignment_id : undefined,
        property_id: typeof r.meta.property_id === "string" ? r.meta.property_id : undefined,
      },
    })));
  }
}
