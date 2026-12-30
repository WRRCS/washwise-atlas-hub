import { describe, it, expect, vi } from 'vitest';
import { startOutgoing, retryOutgoing, outgoingPicturePath, TextRejected, MMS_AWAITING_ACTIVATION, SMS_OUT_MAX_PICTURE_BYTES, type OutgoingStore, type OutgoingTransport, type OutgoingRow, type OutgoingPicture } from '../../src/lib/sms-outgoing.server';
import { fitWithin, SMS_PICTURE_MAX_EDGE } from '../../src/lib/sms-image';

// Fictional values only. No live service calls or database rows.
const tenant = '00000000-0000-4000-8000-000000000010';
const other = '00000000-0000-4000-8000-000000000020';
const key = '11111111-1111-4111-8111-111111111111';
const start = new Date('2026-12-30T06:00:00Z');

function harness(opts: { send?: OutgoingTransport['send']; find?: OutgoingTransport['find']; mms?: (tenant: string) => boolean } = {}) {
  const mms = { on: opts.mms ?? (() => true) };
  const rows: (OutgoingRow & { send_key: string })[] = [];
  const pics = new Map<string, OutgoingPicture[]>();
  const uploaded = new Map<string, { size: number; jpeg: boolean }>();
  let clock = start.getTime();
  const store: OutgoingStore = {
    findByKey: async (t, k) => rows.find(r => r.tenant_id === t && r.send_key === k) ?? null,
    findById: async (t, id) => rows.find(r => r.tenant_id === t && r.id === id) ?? null,
    insert: async (row) => {
      if (rows.some(r => r.tenant_id === row.tenant_id && r.send_key === row.send_key)) return null;
      const saved = { ...row, id: `m${rows.length + 1}`, direction: 'outbound', status: 'failed', twilio_sid: null, created_at: row.attempt_at };
      rows.push(saved); return { ...saved };
    },
    claim: async (row, at) => { const r = rows.find(x => x.id === row.id)!; if (r.twilio_sid || r.status !== row.status || r.attempt_at !== row.attempt_at) return false; r.status = 'sending'; r.attempt_at = at; return true; },
    mark: async (_t, id, patch) => { Object.assign(rows.find(x => x.id === id)!, patch); },
    pictures: async (_t, id) => pics.get(id) ?? [],
    savePictures: async (_t, id, items) => { pics.set(id, items); },
    pictureInfo: async (path) => uploaded.get(path) ?? null,
    signedUrls: async (paths) => paths.map(p => `https://storage.invalid/${p}?token=fictional`),
    picturesEnabled: async (t) => mms.on(t),
  };
  const transport = { send: vi.fn(opts.send ?? (async () => 'SM' + 'a'.repeat(32))), find: vi.fn(opts.find ?? (async () => null)) };
  const ctx = { store, transport, now: () => new Date(clock) };
  const input = (over: Partial<Parameters<typeof startOutgoing>[1]> = {}) => ({ tenantId: tenant, userId: 'u1', clientId: null, to: '+12025550101', from: '+12025550100', body: 'Fictional', sendKey: key, mediaCount: 0, ...over });
  return { ctx, rows, pics, uploaded, transport, input, mms, advance: (ms: number) => { clock += ms; } };
}

describe('outgoing business texts and pictures', () => {
  it('sends a text once and reports it sent', async () => {
    const h = harness();
    expect(await startOutgoing(h.ctx, h.input())).toMatchObject({ ok: true, status: 'sent' });
    expect(h.transport.send).toHaveBeenCalledTimes(1);
    expect(h.rows[0]).toMatchObject({ status: 'sent', twilio_sid: 'SM' + 'a'.repeat(32) });
  });

  it('never sends the same composed message twice', async () => {
    const h = harness();
    await startOutgoing(h.ctx, h.input());
    expect(await startOutgoing(h.ctx, h.input())).toMatchObject({ ok: true });
    expect(h.transport.send).toHaveBeenCalledTimes(1);
    expect(h.rows).toHaveLength(1);
  });

  it('sends pictures only, in order, from the sending business folder', async () => {
    const h = harness();
    for (const i of [0, 1, 2]) h.uploaded.set(outgoingPicturePath(tenant, key, i), { size: 300_000, jpeg: true });
    await startOutgoing(h.ctx, h.input({ body: '', mediaCount: 3 }));
    const sent = h.transport.send.mock.calls[0]![0];
    expect(sent.body).toBe('');
    expect(sent.mediaUrls).toHaveLength(3);
    sent.mediaUrls.forEach((u: string, i: number) => expect(u).toContain(`${tenant}/out/${key}/${i}.jpg`));
  });

  it('refuses an empty message, missing pictures, non-pictures and oversize pictures before saving anything', async () => {
    const h = harness();
    await expect(startOutgoing(h.ctx, h.input({ body: '  ' }))).rejects.toThrow();
    await expect(startOutgoing(h.ctx, h.input({ mediaCount: 1 }))).rejects.toThrow();
    h.uploaded.set(outgoingPicturePath(tenant, key, 0), { size: 1000, jpeg: false });
    await expect(startOutgoing(h.ctx, h.input({ mediaCount: 1 }))).rejects.toThrow();
    h.uploaded.set(outgoingPicturePath(tenant, key, 0), { size: SMS_OUT_MAX_PICTURE_BYTES + 1, jpeg: true });
    await expect(startOutgoing(h.ctx, h.input({ mediaCount: 1 }))).rejects.toThrow();
    await expect(startOutgoing(h.ctx, h.input({ mediaCount: 11 }))).rejects.toThrow();
    expect(h.rows).toHaveLength(0);
    expect(h.transport.send).not.toHaveBeenCalled();
  });

  it('refuses pictures that are too large together', async () => {
    const h = harness();
    for (let i = 0; i < 6; i++) h.uploaded.set(outgoingPicturePath(tenant, key, i), { size: 1_000_000, jpeg: true });
    await expect(startOutgoing(h.ctx, h.input({ mediaCount: 6 }))).rejects.toThrow();
    expect(h.rows).toHaveLength(0);
  });

  it('cannot reference another business folder', () => {
    expect(outgoingPicturePath(tenant, key, 0).startsWith(`${tenant}/out/`)).toBe(true);
    expect(outgoingPicturePath(other, key, 0).startsWith(`${tenant}/`)).toBe(false);
    expect(() => outgoingPicturePath('../x', key, 0)).toThrow();
    expect(() => outgoingPicturePath(tenant, '../../x', 0)).toThrow();
    expect(() => outgoingPicturePath(tenant, key, 10)).toThrow();
  });

  it('marks a refused message failed and retries the same message, not a copy', async () => {
    let refuse = true;
    const h = harness({ send: async () => { if (refuse) throw new TextRejected('Fictional refusal'); return 'SM' + 'b'.repeat(32); } });
    expect(await startOutgoing(h.ctx, h.input())).toMatchObject({ ok: false, saved: true, status: 'failed' });
    refuse = false;
    expect(await retryOutgoing(h.ctx, { tenantId: tenant, userId: 'u1', messageId: h.rows[0]!.id })).toMatchObject({ ok: true, status: 'sent' });
    expect(h.rows).toHaveLength(1);
    expect(h.transport.send).toHaveBeenCalledTimes(2);
  });

  it('does not resend an unknown outcome when the service already has the message', async () => {
    const h = harness({ send: async () => { throw new Error('network'); }, find: async () => 'SM' + 'c'.repeat(32) });
    expect(await startOutgoing(h.ctx, h.input())).toMatchObject({ ok: false, status: 'unconfirmed' });
    expect(await retryOutgoing(h.ctx, { tenantId: tenant, userId: 'u1', messageId: h.rows[0]!.id })).toMatchObject({ ok: true, status: 'sent' });
    expect(h.transport.send).toHaveBeenCalledTimes(1);
    expect(h.rows[0]!.twilio_sid).toBe('SM' + 'c'.repeat(32));
  });

  it('does not resend while the outcome cannot be checked', async () => {
    const h = harness({ send: async () => { throw new Error('network'); }, find: async () => 'unknown' });
    await startOutgoing(h.ctx, h.input());
    expect(await retryOutgoing(h.ctx, { tenantId: tenant, userId: 'u1', messageId: h.rows[0]!.id })).toMatchObject({ ok: false, status: 'unconfirmed' });
    expect(h.transport.send).toHaveBeenCalledTimes(1);
  });

  it('resends an unknown outcome only after the service confirms it has no copy', async () => {
    let fail = true;
    const h = harness({ send: async () => { if (fail) throw new Error('network'); return 'SM' + 'd'.repeat(32); } });
    await startOutgoing(h.ctx, h.input());
    fail = false;
    expect(await retryOutgoing(h.ctx, { tenantId: tenant, userId: 'u1', messageId: h.rows[0]!.id })).toMatchObject({ ok: true });
    expect(h.transport.send).toHaveBeenCalledTimes(2);
    expect(h.rows).toHaveLength(1);
  });

  it('two retries of a carrier-failed message create one new copy with the same pictures', async () => {
    const h = harness();
    h.uploaded.set(outgoingPicturePath(tenant, key, 0), { size: 300_000, jpeg: true });
    await startOutgoing(h.ctx, h.input({ mediaCount: 1 }));
    h.rows[0]!.status = 'undelivered';
    const id = h.rows[0]!.id;
    await retryOutgoing(h.ctx, { tenantId: tenant, userId: 'u1', messageId: id });
    await retryOutgoing(h.ctx, { tenantId: tenant, userId: 'u1', messageId: id });
    expect(h.rows).toHaveLength(2);
    expect(h.transport.send).toHaveBeenCalledTimes(2);
    expect(h.pics.get(h.rows[1]!.id)).toEqual(h.pics.get(id));
  });

  it('leaves delivered messages alone and hides other businesses', async () => {
    const h = harness();
    await startOutgoing(h.ctx, h.input());
    h.rows[0]!.status = 'delivered';
    await retryOutgoing(h.ctx, { tenantId: tenant, userId: 'u1', messageId: h.rows[0]!.id });
    expect(h.transport.send).toHaveBeenCalledTimes(1);
    await expect(retryOutgoing(h.ctx, { tenantId: other, userId: 'u2', messageId: h.rows[0]!.id })).rejects.toThrow('Message not found');
  });

  it('a second request cannot take a message that is already being sent', async () => {
    const h = harness();
    const row = await h.ctx.store.insert({ tenant_id: tenant, client_id: null, from_number: '+12025550100', to_number: '+12025550101', body: 'Fictional', send_key: key, sent_by: 'u1', attempt_at: start.toISOString() });
    expect(await h.ctx.store.claim(row!, start.toISOString())).toBe(true);
    expect(await startOutgoing(h.ctx, h.input())).toMatchObject({ ok: false, status: 'sending' });
    expect(h.transport.send).not.toHaveBeenCalled();
  });

  it('shrinks pictures to the long-edge limit without enlarging small ones', () => {
    expect(fitWithin(4000, 3000, SMS_PICTURE_MAX_EDGE)).toEqual({ width: 1600, height: 1200 });
    expect(fitWithin(3000, 4000, SMS_PICTURE_MAX_EDGE)).toEqual({ width: 1200, height: 1600 });
    expect(fitWithin(800, 600, SMS_PICTURE_MAX_EDGE)).toEqual({ width: 800, height: 600 });
    expect(() => fitWithin(0, 0, SMS_PICTURE_MAX_EDGE)).toThrow();
  });
});

describe('Enable Outgoing MMS switch', () => {
  const off = () => false;
  const retry = (h: ReturnType<typeof harness>, id: string) => retryOutgoing(h.ctx, { tenantId: tenant, userId: 'u1', messageId: id });

  it('refuses a new picture message while off, saving and sending nothing', async () => {
    const h = harness({ mms: off });
    h.uploaded.set(outgoingPicturePath(tenant, key, 0), { size: 300_000, jpeg: true });
    await expect(startOutgoing(h.ctx, h.input({ mediaCount: 1 }))).rejects.toThrow(MMS_AWAITING_ACTIVATION);
    expect(h.rows).toHaveLength(0);
    expect(h.transport.send).not.toHaveBeenCalled();
  });

  it('still sends ordinary texts while off', async () => {
    const h = harness({ mms: off });
    expect(await startOutgoing(h.ctx, h.input())).toMatchObject({ ok: true, status: 'sent' });
    expect(h.transport.send.mock.calls[0]![0].mediaUrls).toEqual([]);
  });

  it('does not send a saved picture message on retry or on a repeated send after it is switched off', async () => {
    const h = harness({ send: async () => { throw new TextRejected('Fictional refusal'); } });
    h.uploaded.set(outgoingPicturePath(tenant, key, 0), { size: 300_000, jpeg: true });
    await startOutgoing(h.ctx, h.input({ mediaCount: 1 }));
    h.mms.on = off;
    expect(await retry(h, h.rows[0]!.id)).toMatchObject({ ok: false, status: 'failed', message: MMS_AWAITING_ACTIVATION });
    expect(await startOutgoing(h.ctx, h.input({ mediaCount: 1 }))).toMatchObject({ ok: false, message: MMS_AWAITING_ACTIVATION });
    expect(h.transport.send).toHaveBeenCalledTimes(1);
    expect(h.rows).toHaveLength(1);
  });

  it('does not resend an unconfirmed picture message while off', async () => {
    const h = harness({ send: async () => { throw new Error('network'); } });
    h.uploaded.set(outgoingPicturePath(tenant, key, 0), { size: 300_000, jpeg: true });
    await startOutgoing(h.ctx, h.input({ mediaCount: 1 }));
    h.mms.on = off;
    expect(await retry(h, h.rows[0]!.id)).toMatchObject({ ok: false, message: MMS_AWAITING_ACTIVATION });
    expect(h.transport.send).toHaveBeenCalledTimes(1);
  });

  it('creates no copy of a carrier-failed picture message while off', async () => {
    const h = harness();
    h.uploaded.set(outgoingPicturePath(tenant, key, 0), { size: 300_000, jpeg: true });
    await startOutgoing(h.ctx, h.input({ mediaCount: 1 }));
    h.rows[0]!.status = 'undelivered';
    h.mms.on = off;
    expect(await retry(h, h.rows[0]!.id)).toMatchObject({ ok: false, message: MMS_AWAITING_ACTIVATION });
    expect(h.rows).toHaveLength(1);
    expect(h.transport.send).toHaveBeenCalledTimes(1);
  });

  it('treats a setting that cannot be read as off', async () => {
    const h = harness({ mms: () => { throw new Error('unreadable'); } });
    h.uploaded.set(outgoingPicturePath(tenant, key, 0), { size: 300_000, jpeg: true });
    await expect(startOutgoing(h.ctx, h.input({ mediaCount: 1 }))).rejects.toThrow(MMS_AWAITING_ACTIVATION);
    expect(h.transport.send).not.toHaveBeenCalled();
  });

  it("one business's approval never enables another business", async () => {
    const h = harness({ mms: (t) => t === other });
    h.uploaded.set(outgoingPicturePath(tenant, key, 0), { size: 300_000, jpeg: true });
    h.uploaded.set(outgoingPicturePath(other, key, 0), { size: 300_000, jpeg: true });
    await expect(startOutgoing(h.ctx, h.input({ mediaCount: 1 }))).rejects.toThrow(MMS_AWAITING_ACTIVATION);
    expect(await startOutgoing(h.ctx, h.input({ tenantId: other, mediaCount: 1 }))).toMatchObject({ ok: true });
    expect(h.transport.send).toHaveBeenCalledTimes(1);
  });
});
