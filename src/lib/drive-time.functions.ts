import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { requireSupabaseAuth } from '@/integrations/supabase/auth-middleware';
import { validateDriveEdit } from './drive-time';
import type { Database, Json } from '@/integrations/supabase/types';

export type DriveCorrection = Database['public']['Tables']['drive_time_corrections']['Row'];
export type PaidSegment = Database['public']['Functions']['timesheet_paid_segments']['Returns'][number];
export type DriveEntry = PaidSegment & { correction: DriveCorrection | null; label: string };
const windowSchema = z.object({ employee_id: z.string().uuid(), from: z.string().datetime({ offset: true }), to: z.string().datetime({ offset: true }) });

export const reviewDriveTime = createServerFn({ method: 'POST' }).middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => windowSchema.parse(input))
  .handler(async ({ data, context }) => {
    const { data: allowed } = await context.supabase.rpc('is_owner_or_manager');
    if (!allowed) throw new Error('Only owners and managers can correct drive time');
    const [segments, corrections, history, directory] = await Promise.all([
      context.supabase.rpc('timesheet_paid_segments', { _from: data.from, _to: data.to, _apply: false }),
      context.supabase.from('drive_time_corrections').select('*').eq('employee_id', data.employee_id).lt('original_start', data.to).gt('original_end', data.from),
      context.supabase.from('timesheet_correction_history').select('*').eq('employee_id', data.employee_id).order('corrected_at', { ascending: false }).limit(100),
      context.supabase.rpc('staff_directory'),
    ]);
    const error = segments.error ?? corrections.error ?? history.error ?? directory.error;
    if (error) throw new Error(error.message);
    const gaps = (segments.data ?? []).filter(s => s.user_id === data.employee_id && s.category !== 'work');
    const ids = [...new Set(gaps.map(s => s.job_id).filter((id): id is string => !!id))];
    const jobs = ids.length ? await context.supabase.from('jobs').select('id,service_location_label,service_address').in('id', ids) : { data: [], error: null };
    if (jobs.error) throw new Error(jobs.error.message);
    const entries: DriveEntry[] = gaps.map(s => ({ ...s,
      correction: (corrections.data ?? []).find(c => c.source === s.source && c.source_id === s.source_id && Date.parse(c.original_start) === Date.parse(s.started_at) && Date.parse(c.original_end) === Date.parse(s.ended_at)) ?? null,
      label: jobs.data?.find(j => j.id === s.job_id)?.service_location_label ?? jobs.data?.find(j => j.id === s.job_id)?.service_address ?? 'No appointment',
    }));
    return { entries, history: (history.data ?? []).filter(h => typeof h.corrected_values === 'object' && h.corrected_values !== null && !Array.isArray(h.corrected_values) && ['correct_drive', 'exclude_drive'].includes(String(h.corrected_values['action']))).map(h=>({...h,editor_name:directory.data?.find(p=>p.id===h.editor_id)?.full_name??'Admin'})) };
  });

export const correctDriveTime = createServerFn({ method: 'POST' }).middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => windowSchema.extend({ source: z.enum(['time', 'clock']), source_id: z.string().uuid(), original_start: z.string().datetime({ offset: true }), original_end: z.string().datetime({ offset: true }), start: z.string().datetime({ offset: true }).nullable(), end: z.string().datetime({ offset: true }).nullable(), expected: z.unknown(), reason: z.string().trim().max(1000).default('') }).parse(input))
  .handler(async ({ data, context }) => {
    validateDriveEdit(data.original_start, data.original_end, data.start, data.end);
    const { data: id, error } = await context.supabase.rpc('admin_correct_drive', {
      _employee: data.employee_id, _source: data.source, _source_id: data.source_id, _from: data.from, _to: data.to,
      _original_start: data.original_start, _original_end: data.original_end, _start: data.start as unknown as string, _end: data.end as unknown as string,
      _expected: data.expected as Json, _reason: data.reason,
    });
    if (error) throw new Error(error.message);
    return { id };
  });