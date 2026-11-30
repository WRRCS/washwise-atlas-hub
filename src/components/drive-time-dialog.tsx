import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useServerFn } from '@tanstack/react-start';
import { Pencil, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { correctDriveTime, reviewDriveTime, type DriveEntry } from '@/lib/drive-time.functions';
import { driveDuration, inputToInstant, localTimeInput, TIMESHEET_TZ } from '@/lib/drive-time';

export const driveDateTime = (v: string) => new Date(v).toLocaleString('en-US', { timeZone: TIMESHEET_TZ, year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

export function DriveTimeDialog({ employeeId, name, from, to, onClose }: { employeeId: string; name: string; from: string; to: string; onClose: () => void }) {
  const review = useServerFn(reviewDriveTime);
  const q = useQuery({ queryKey: ['drive-time', employeeId, from, to], queryFn: () => review({ data: { employee_id: employeeId, from, to } }), staleTime: 0 });
  return <Dialog open onOpenChange={open => !open && onClose()}><DialogContent className="max-w-3xl"><DialogHeader><DialogTitle>Drive / other — {name}</DialogTitle></DialogHeader>
    <p className="text-xs text-muted-foreground">Pacific time · {driveDateTime(from)}</p>
    {q.isFetching ? <p>Loading entries…</p> : q.error ? <p role="alert" className="text-destructive">{q.error.message}</p> : <>
      {q.data?.entries.length === 0 && <p>No drive or other-time entries this day.</p>}
      {q.data?.entries.map((entry, i) => <DriveEntryEditor key={`${entry.source_id}:${entry.original_start}:${q.dataUpdatedAt}`} entry={entry} index={i} employeeId={employeeId} from={from} to={to} />)}
      <details><summary className="cursor-pointer font-semibold">Correction history ({q.data?.history.length ?? 0})</summary>{q.data?.history.map(h => <div key={h.id} className="border-t border-border py-2 text-sm"><p>{driveDateTime(h.corrected_at)} · {h.reason || 'No reason entered'}</p><p className="text-xs text-muted-foreground">Admin: {h.editor_name}</p><details><summary>Original and corrected values</summary><pre className="text-xs whitespace-pre-wrap break-all">{JSON.stringify({ adminId:h.editor_id, original: h.original_values, corrected: h.corrected_values }, null, 2)}</pre></details></div>)}</details>
    </>}
  </DialogContent></Dialog>;
}

function DriveEntryEditor({ entry: e, index, employeeId, from, to }: { entry: DriveEntry; index: number; employeeId: string; from: string; to: string }) {
  const [editing, setEditing] = useState(false), [deleting, setDeleting] = useState(false);
  const initialStart = e.correction?.corrected_start ?? e.original_start;
  const initialEnd = e.correction?.corrected_end ?? e.original_end;
  const [start, setStart] = useState(localTimeInput(initialStart)), [end, setEnd] = useState(localTimeInput(initialEnd));
  const excluded = !!e.correction && !e.correction.corrected_start;
  const [duration, setDuration] = useState(excluded ? '0' : String(driveDuration(initialStart, initialEnd)));
  const [reason, setReason] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const save = useServerFn(correctDriveTime), qc = useQueryClient();
  const submit = async (remove: boolean) => {
    setBusy(true); setError('');
    try {
      const zero = remove || Number(duration) === 0;
      const source = e.source === 'time' ? 'time' : 'clock';
      await save({ data: { employee_id: employeeId, source, source_id: e.source_id, from, to, original_start: e.original_start, original_end: e.original_end, start: zero ? null : start === localTimeInput(initialStart) ? initialStart : inputToInstant(start), end: zero ? null : end === localTimeInput(initialEnd) ? initialEnd : inputToInstant(end), expected: e.correction, reason } });
      await Promise.all(['timesheet', 'drive-time', 'timesheet-correction', 'report-timesheets', 'report-payroll', 'reports', 'employee-productivity', 'my-timesheet'].map(key => qc.invalidateQueries({ queryKey: [key] })));
      toast.success(zero ? 'Entry excluded; worked time unchanged' : 'Drive / other correction saved');
      setEditing(false); setDeleting(false);
    } catch (err) { setError(err instanceof Error ? err.message : 'Unable to save'); } finally { setBusy(false); }
  };
  const updateTimes = (a: string, b: string) => { setStart(a); setEnd(b); if (a && b) setDuration(String(driveDuration(inputToInstant(a), inputToInstant(b)))); };
  return <section className="border-t border-border py-3 space-y-2" aria-label={`Drive entry ${index + 1}`}>
    <div className="flex flex-wrap items-center gap-2"><strong className="mr-auto">{e.category === 'drive' ? 'Drive / calculated other' : 'Other work'} · {e.label}</strong><span className="text-xs text-muted-foreground">{e.origin}{e.correction ? ' · Admin corrected' : ''}</span></div>
    <p className="text-sm">{driveDateTime(e.original_start)} – {driveDateTime(e.original_end)} · Original {driveDuration(e.original_start, e.original_end).toFixed(2)} min</p>
    <p className="text-sm font-semibold">{excluded ? 'Deleted / excluded · 0 min' : `${e.correction ? `${driveDateTime(initialStart)} – ${driveDateTime(initialEnd)} · ` : ''}${driveDuration(initialStart, initialEnd).toFixed(2)} min paid`}</p>
    {!editing && !deleting && <div className="flex gap-2"><Button size="sm" variant="outline" onClick={() => setEditing(true)}><Pencil className="size-4 mr-1" />Edit</Button><Button size="sm" variant="outline" disabled={excluded} onClick={() => setDeleting(true)}><Trash2 className="size-4 mr-1" />Delete</Button></div>}
    {(editing || deleting) && <form className="space-y-3" onSubmit={event => { event.preventDefault(); void submit(deleting); }}>
      {deleting ? <p className="text-sm">Delete only this drive / other entry? Jobs, clock punches and on-site work stay unchanged.</p> : <div className="grid gap-3 sm:grid-cols-3">
        <label className="text-sm">Start (Pacific)<Input aria-label="Drive start" type="datetime-local" step="0.001" required value={start} onChange={event => updateTimes(event.target.value, end)} /></label>
        <label className="text-sm">End (Pacific)<Input aria-label="Drive end" type="datetime-local" step="0.001" required value={end} onChange={event => updateTimes(start, event.target.value)} /></label>
        <label className="text-sm">Duration (minutes)<Input aria-label="Drive duration" type="number" min="0" step="any" required value={duration} onChange={event => { setDuration(event.target.value); const n = Number(event.target.value); if (start && n >= 0 && Number.isFinite(n)) setEnd(localTimeInput(new Date(Date.parse(inputToInstant(start)) + n * 60000).toISOString())); }} /></label>
      </div>}
      <label className="block text-sm">Reason (optional)<Input aria-label="Drive correction reason" value={reason} onChange={event => setReason(event.target.value)} maxLength={1000} /></label>
      {error && <p role="alert" className="text-destructive text-sm">{error}</p>}
      <div className="flex gap-2"><Button disabled={busy}>{busy ? 'Saving…' : deleting ? 'Delete entry' : 'Save correction'}</Button><Button type="button" variant="outline" disabled={busy} onClick={() => { setEditing(false); setDeleting(false); setError(''); }}>Cancel</Button></div>
    </form>}
  </section>;
}