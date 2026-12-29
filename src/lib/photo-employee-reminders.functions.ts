import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { requireSupabaseAuth } from '@/integrations/supabase/auth-middleware';
export const sendManualPhotoReminders = createServerFn({ method: 'POST' }).middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ employee_ids: z.array(z.string().uuid()).min(1).max(100), confirmed: z.literal(true) }).parse(input))
  .handler(async ({ data, context }) => {
    (await import('./practice.server')).blockInPractice('outside notifications are switched off.');
    const { data: manager } = await context.supabase.rpc('is_owner_or_manager');
    if (!manager) throw new Error('Only owners and managers can send photo reminders');
    const { data: profile } = await context.supabase.from('profiles').select('tenant_id,is_active').eq('id', context.userId).single();
    if (!profile?.is_active) throw new Error('Account is inactive');
    const ids = [...new Set(data.employee_ids)];
    const { data: people, error } = await context.supabase.from('profiles').select('id').eq('tenant_id', profile.tenant_id).eq('is_active', true).in('id', ids);
    if (error) throw new Error(error.message);
    if (people?.length !== ids.length) throw new Error('Recipient is not an active member of this business');
    const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
    const { sendEmployeePhotoReminder } = await import('./photo-employee-reminders.server');
    const results = [];
    for (const id of ids) results.push(await sendEmployeePhotoReminder(supabaseAdmin, id, 'manual', context.userId));
    return { results };
  });
