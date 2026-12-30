import type { QueryClient } from "@tanstack/react-query";
import { applyPending, type PendingTick } from "./checklist-outbox";

type ChecklistLine = { id: string; completed: boolean };
type JobChecklist = { sop?: ChecklistLine[] | null };

/** Keep the saved checklist in step with a tick before its pending overlay is removed. */
export function recordSentChecklistTick(qc: QueryClient, tick: PendingTick) {
  qc.setQueryData<JobChecklist | null>(["job", tick.job_id], (job) =>
    job && Array.isArray(job.sop) ? { ...job, sop: applyPending(job.sop, [tick]) } : job,
  );
  qc.setQueryData<ChecklistLine[]>(["my-checklist-items", tick.job_id], (items) =>
    Array.isArray(items) ? applyPending(items, [tick]) : items,
  );
}
