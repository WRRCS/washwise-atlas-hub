import { beforeEach, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ send: vi.fn(), reconcile: vi.fn() }));
vi.mock('../../src/lib/push.server', () => ({ sendWebPush: mocks.send }));
vi.mock('../../src/lib/photo-reconcile.server', () => ({ reconcilePhotoReport: mocks.reconcile }));
import { sendEmployeePhotoReminder } from '../../src/lib/photo-employee-reminders.server';
const now = new Date().toISOString();
const old = new Date(Date.now() - 20 * 60_000).toISOString();
function db({ claim = 'claim', report = true, stale = false, progress = false, devices = 2, practice = false }: { claim?: string | null; report?: boolean; stale?: boolean; progress?: boolean; devices?: number; practice?: boolean } = {}) {
 const writes: unknown[] = [];
 const client: any = { rpc: vi.fn(async (name: string) => ({ data: name === 'is_practice_tenant' ? practice : claim, error: null })), from: (name: string) => {
   let update: unknown;
   const value = () => name === 'profiles' ? { tenant_id: 'tenant', is_active: true, language: 'uk' } : name === 'photo_sync_status' ? [{ job_id: 'job', employee_id: 'fictional', pending_ids: report ? ['photo'] : [], failed_ids: [], review_ids: [], observed_at: stale ? old : now, progress_at: progress ? now : old }] : name === 'push_subscriptions' ? Array.from({ length: devices }, () => ({ endpoint: 'https://fictional.invalid', p256dh: 'fake', auth: 'fake', permission_state: 'granted' })) : [];
   const q: any = { select: () => q, eq: () => q, single: () => q, update: (v: unknown) => { update = v; return q; }, then: (resolve: (v: unknown) => void) => { if (update) writes.push(update); resolve({ data: value(), error: null }); } }; return q;
 }};
 return { client, writes };
}
beforeEach(() => { vi.clearAllMocks(); mocks.reconcile.mockImplementation(async (_db, r) => r); mocks.send.mockResolvedValue('sent'); });
it('does not send when an atomic claim is refused', async () => { const d = db({ claim: null }); expect((await sendEmployeePhotoReminder(d.client, 'fictional', 'manual', 'boss')).status).toBe('skipped'); expect(mocks.send).not.toHaveBeenCalled(); });
it('one employee-wide claim covers several devices and reports acceptance, not delivery', async () => { const d = db(); expect((await sendEmployeePhotoReminder(d.client, 'fictional', 'manual', 'boss')).status).toBe('accepted'); expect(mocks.send).toHaveBeenCalledTimes(2); expect(d.client.rpc).toHaveBeenCalledWith('claim_photo_employee_reminder', { _employee: 'fictional', _kind: 'manual', _actor: 'boss' }); expect(mocks.send.mock.calls[0]?.[1]).toMatchObject({ title: 'WRRCS – Фото очікують', url: '/my-jobs#photo-uploads' }); });
it('never sends based on resolved, stale or actively progressing automatic reports', async () => { for (const input of [{ report: false }, { stale: true }, { progress: true }]) { const d = db(input); expect((await sendEmployeePhotoReminder(d.client, 'fictional', 'automatic')).status).toBe('suppressed'); } expect(mocks.send).not.toHaveBeenCalled(); });
it('records a no-device failure honestly', async () => { const d = db({ devices: 0 }); expect((await sendEmployeePhotoReminder(d.client, 'fictional', 'manual', 'boss')).status).toBe('failed'); expect(d.writes).toContainEqual({ status: 'failed', error: 'No registered device accepted this reminder' }); });
it('does not contact practice identities', async () => { const d = db({ practice: true }); expect((await sendEmployeePhotoReminder(d.client, 'fictional', 'automatic')).status).toBe('suppressed'); expect(mocks.send).not.toHaveBeenCalled(); });
it('uncertain push failures stay failed and are not automatically resent', async () => { mocks.send.mockRejectedValue(new Error('lost connection')); const d = db({ devices: 1 }); expect((await sendEmployeePhotoReminder(d.client, 'fictional', 'manual', 'boss')).status).toBe('failed'); expect(mocks.send).toHaveBeenCalledTimes(1); });
