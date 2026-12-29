/** Shared rules for individual cleaner checklists (appointment screen + server). */
export type ChecklistItemLike = { completed: boolean };

export type ChecklistProgress = { done: number; total: number; percent: number; incomplete: boolean };

/** A cleaner's final completion figures; an empty checklist is never "complete". */
export function checklistProgress(items: readonly ChecklistItemLike[]): ChecklistProgress {
  const total = items.length;
  const done = items.filter((i) => i.completed).length;
  return { done, total, percent: total ? Math.round((done / total) * 100) : 0, incomplete: total === 0 || done < total };
}

export type ChecklistEvent = {
  id: string; item_id: string; employee_id: string | null; actor_id: string | null;
  completed: boolean; is_correction: boolean; created_at: string; recorded_at?: string | null;
};

/** A tick made on the phone that reached the office more than two minutes later (weak signal). */
export function sentLater(e: Pick<ChecklistEvent, "created_at" | "recorded_at">): boolean {
  return !!e.recorded_at && new Date(e.recorded_at).getTime() - new Date(e.created_at).getTime() > 120_000;
}

/** Every recorded check/uncheck of one line, oldest first. */
export function itemHistory<E extends ChecklistEvent>(events: readonly E[], itemId: string): E[] {
  return events.filter((e) => e.item_id === itemId).sort((a, b) => a.created_at.localeCompare(b.created_at));
}

/**
 * What a cleaner should see: their checklist, a genuine "this service has no
 * checklist", or "none was recorded for you" (the cleaning has a checklist but
 * it became a read-only record before this cleaner had a copy).
 */
export function cleanerChecklistState(opts: { ownCount: number; templateCount: number }): "ready" | "none" | "not_recorded" {
  if (opts.ownCount > 0) return "ready";
  return opts.templateCount > 0 ? "not_recorded" : "none";
}

/** One row per cleaner: only that cleaner's own lines, never a teammate's. */
export function checklistsByCleaner<I extends { employee_id: string | null; position: number }>(
  rows: readonly I[], assigneeIds: readonly string[],
): { employee_id: string; items: I[] }[] {
  const map = new Map<string, I[]>();
  for (const id of assigneeIds) map.set(id, []);
  for (const r of rows) {
    if (!r.employee_id) continue;
    if (!map.has(r.employee_id)) map.set(r.employee_id, []);
    map.get(r.employee_id)!.push(r);
  }
  return [...map.entries()].map(([employee_id, items]) => ({ employee_id, items: items.slice().sort((a, b) => a.position - b.position) }));
}
