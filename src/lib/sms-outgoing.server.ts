// Server-only: outgoing business texts with optional private pictures.
// One message per send key: a retry reuses the saved message, and a message whose
// outcome is unknown is looked up at the texting service before anything is resent.

export const SMS_OUT_MAX_PICTURES = 10;
export const SMS_OUT_MAX_PICTURE_BYTES = 1_048_576;
export const SMS_OUT_MAX_TOTAL_BYTES = 4_800_000;
const STILL_SENDING_MS = 60_000;
/** Shown wherever a picture message is refused because the business has not switched picture messaging on. */
export const MMS_AWAITING_ACTIVATION = "Picture messaging is awaiting activation. Nothing was sent.";

/** The texting service definitely refused the message, so nothing was sent. */
export class TextRejected extends Error {}

export type OutgoingRow = {
  id: string; tenant_id: string; client_id: string | null; direction: string;
  from_number: string; to_number: string; body: string; status: string;
  twilio_sid: string | null; created_at: string; attempt_at: string | null;
};
export type OutgoingPicture = { storage_path: string; byte_size: number };
export type OutgoingStore = {
  findByKey(tenant: string, key: string): Promise<OutgoingRow | null>;
  findById(tenant: string, id: string): Promise<OutgoingRow | null>;
  /** Returns null when another request already saved a message with this key. */
  insert(row: { tenant_id: string; client_id: string | null; from_number: string; to_number: string; body: string; send_key: string; sent_by: string; attempt_at: string }): Promise<OutgoingRow | null>;
  /** Atomically takes the message for one send attempt; false when another request took it first. */
  claim(row: OutgoingRow, attemptAt: string): Promise<boolean>;
  mark(tenant: string, id: string, patch: { status: string; twilio_sid?: string; error_message?: string | null }): Promise<void>;
  pictures(tenant: string, messageId: string): Promise<OutgoingPicture[]>;
  savePictures(tenant: string, messageId: string, items: OutgoingPicture[]): Promise<void>;
  pictureInfo(path: string): Promise<{ size: number; jpeg: boolean } | null>;
  signedUrls(paths: string[]): Promise<string[]>;
  /** This business's own Enable Outgoing MMS setting; off unless it was explicitly switched on. */
  picturesEnabled(tenant: string): Promise<boolean>;
};
export type OutgoingTransport = {
  send(opts: { to: string; from: string; body: string; mediaUrls: string[]; statusCallbackUrl?: string }): Promise<string>;
  /** A message id when the service already has this message, null when it does not, "unknown" when it could not be checked. */
  find(opts: { to: string; from: string; body: string; mediaCount: number; since: string }): Promise<string | null | "unknown">;
};
export type OutgoingResult = { ok: boolean; saved: boolean; status: string; message?: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Pictures live under the sending business's own folder, keyed by the send key. */
export function outgoingPicturePath(tenant: string, sendKey: string, index: number): string {
  if (!UUID.test(tenant) || !UUID.test(sendKey) || !Number.isInteger(index) || index < 0 || index >= SMS_OUT_MAX_PICTURES) throw new Error("Invalid picture reference");
  return `${tenant}/out/${sendKey}/${index}.jpg`;
}

type Ctx = { store: OutgoingStore; transport: OutgoingTransport; now: () => Date; statusCallbackUrl?: string };

/** Fails closed: a setting that cannot be read counts as off. */
async function picturesAllowed(ctx: Ctx, tenant: string): Promise<boolean> {
  try { return (await ctx.store.picturesEnabled(tenant)) === true; } catch { return false; }
}

async function deliver(ctx: Ctx, row: OutgoingRow): Promise<OutgoingResult> {
  // Every send, first attempt or retry, passes here: a picture message never leaves while picture messaging is off.
  let pics: OutgoingPicture[];
  try { pics = await ctx.store.pictures(row.tenant_id, row.id); }
  catch { return { ok: false, saved: true, status: row.status, message: "The pictures could not be checked. Nothing was sent." }; }
  if (pics.length && !(await picturesAllowed(ctx, row.tenant_id))) return { ok: false, saved: true, status: row.status, message: MMS_AWAITING_ACTIVATION };
  const attemptAt = ctx.now().toISOString();
  if (!(await ctx.store.claim(row, attemptAt))) return { ok: false, saved: true, status: "sending", message: "This message is already being sent." };
  let urls: string[];
  try {
    urls = pics.length ? await ctx.store.signedUrls(pics.map(p => p.storage_path)) : [];
  } catch {
    await ctx.store.mark(row.tenant_id, row.id, { status: "failed", error_message: "Pictures could not be prepared" });
    return { ok: false, saved: true, status: "failed", message: "The pictures could not be prepared. Nothing was sent — tap Retry." };
  }
  try {
    const sid = await ctx.transport.send({ to: row.to_number, from: row.from_number, body: row.body, mediaUrls: urls, ...(ctx.statusCallbackUrl ? { statusCallbackUrl: ctx.statusCallbackUrl } : {}) });
    await ctx.store.mark(row.tenant_id, row.id, { status: "sent", twilio_sid: sid, error_message: null });
    return { ok: true, saved: true, status: "sent" };
  } catch (error) {
    if (error instanceof TextRejected) {
      await ctx.store.mark(row.tenant_id, row.id, { status: "failed", error_message: error.message.slice(0, 300) });
      return { ok: false, saved: true, status: "failed", message: `Not sent: ${error.message}` };
    }
    await ctx.store.mark(row.tenant_id, row.id, { status: "unconfirmed", error_message: "Sending could not be confirmed" });
    return { ok: false, saved: true, status: "unconfirmed", message: "We couldn't confirm whether this was sent. Tap Check and retry — it will not send twice." };
  }
}

async function resume(ctx: Ctx, row: OutgoingRow): Promise<OutgoingResult> {
  if (row.twilio_sid) return { ok: true, saved: true, status: row.status };
  if (row.status === "failed") return deliver(ctx, row);
  const since = row.attempt_at ?? row.created_at;
  const pics = await ctx.store.pictures(row.tenant_id, row.id);
  const found = await ctx.transport.find({ to: row.to_number, from: row.from_number, body: row.body, mediaCount: pics.length, since });
  if (found === "unknown") return { ok: false, saved: true, status: row.status, message: "We still can't confirm whether this was sent. Please try again in a minute." };
  if (found) { await ctx.store.mark(row.tenant_id, row.id, { status: "sent", twilio_sid: found, error_message: null }); return { ok: true, saved: true, status: "sent" }; }
  if (row.status === "sending" && ctx.now().getTime() - new Date(since).getTime() < STILL_SENDING_MS) return { ok: false, saved: true, status: "sending", message: "This message is still sending." };
  return deliver(ctx, row);
}

export async function startOutgoing(ctx: Ctx, input: { tenantId: string; userId: string; clientId: string | null; to: string; from: string; body: string; sendKey: string; mediaCount: number }): Promise<OutgoingResult> {
  const existing = await ctx.store.findByKey(input.tenantId, input.sendKey);
  if (existing) return resume(ctx, existing);
  if (!Number.isInteger(input.mediaCount) || input.mediaCount < 0 || input.mediaCount > SMS_OUT_MAX_PICTURES) throw new Error(`You can send up to ${SMS_OUT_MAX_PICTURES} pictures in one message.`);
  if (!input.body.trim() && input.mediaCount === 0) throw new Error("Write a message or add a picture.");
  if (input.mediaCount > 0 && !(await picturesAllowed(ctx, input.tenantId))) throw new Error(MMS_AWAITING_ACTIVATION);
  const items: OutgoingPicture[] = [];
  let total = 0;
  for (let i = 0; i < input.mediaCount; i++) {
    const path = outgoingPicturePath(input.tenantId, input.sendKey, i);
    const info = await ctx.store.pictureInfo(path);
    if (!info || !info.jpeg || info.size <= 0 || info.size > SMS_OUT_MAX_PICTURE_BYTES) throw new Error("A picture did not upload correctly. Please remove it and add it again.");
    total += info.size;
    items.push({ storage_path: path, byte_size: info.size });
  }
  if (total > SMS_OUT_MAX_TOTAL_BYTES) throw new Error("These pictures are too large to send together. Remove one and try again.");
  const row = await ctx.store.insert({ tenant_id: input.tenantId, client_id: input.clientId, from_number: input.from, to_number: input.to, body: input.body, send_key: input.sendKey, sent_by: input.userId, attempt_at: ctx.now().toISOString() });
  if (!row) { const raced = await ctx.store.findByKey(input.tenantId, input.sendKey); if (!raced) throw new Error("Could not save this message. Please try again."); return resume(ctx, raced); }
  if (items.length) {
    try { await ctx.store.savePictures(input.tenantId, row.id, items); }
    catch { await ctx.store.mark(input.tenantId, row.id, { status: "failed", error_message: "Pictures could not be attached" }); return { ok: false, saved: true, status: "failed", message: "The pictures could not be attached. Nothing was sent." }; }
  }
  return deliver(ctx, { ...row, status: "failed" });
}

/** Retry from the conversation: same message when it never left; one new copy when the carrier failed it. */
export async function retryOutgoing(ctx: Ctx, input: { tenantId: string; userId: string; messageId: string }): Promise<OutgoingResult> {
  const row = await ctx.store.findById(input.tenantId, input.messageId);
  if (!row || row.direction !== "outbound") throw new Error("Message not found.");
  if (!row.twilio_sid) return resume(ctx, row);
  if (row.status !== "failed" && row.status !== "undelivered") return { ok: true, saved: true, status: row.status };
  // The original id is the copy's send key, so two taps can never create two copies.
  const prior = await ctx.store.findByKey(input.tenantId, row.id);
  if (prior) return resume(ctx, prior);
  const pics = await ctx.store.pictures(row.tenant_id, row.id);
  if (pics.length && !(await picturesAllowed(ctx, row.tenant_id))) return { ok: false, saved: true, status: row.status, message: MMS_AWAITING_ACTIVATION };
  const copy = await ctx.store.insert({ tenant_id: row.tenant_id, client_id: row.client_id, from_number: row.from_number, to_number: row.to_number, body: row.body, send_key: row.id, sent_by: input.userId, attempt_at: ctx.now().toISOString() });
  if (!copy) { const raced = await ctx.store.findByKey(input.tenantId, row.id); if (!raced) throw new Error("Could not retry this message."); return resume(ctx, raced); }
  if (pics.length) {
    try { await ctx.store.savePictures(row.tenant_id, copy.id, pics); }
    catch { await ctx.store.mark(row.tenant_id, copy.id, { status: "failed", error_message: "Pictures could not be attached" }); return { ok: false, saved: true, status: "failed", message: "The pictures could not be attached. Nothing was sent." }; }
  }
  return deliver(ctx, { ...copy, status: "failed" });
}

const COLS = "id, tenant_id, client_id, direction, from_number, to_number, body, status, twilio_sid, created_at, attempt_at";

/** userDb acts as the signed-in owner/manager; admin is used only for private pictures after that check. */
export function outgoingStore(userDb: any, admin: any): OutgoingStore {
  const bucket = () => admin.storage.from("sms-attachments");
  const check = (error: { message: string } | null) => { if (error) throw new Error(error.message); };
  return {
    async findByKey(tenant, key) { const { data, error } = await userDb.from("sms_messages").select(COLS).eq("tenant_id", tenant).eq("send_key", key).maybeSingle(); check(error); return data; },
    async findById(tenant, id) { const { data, error } = await userDb.from("sms_messages").select(COLS).eq("tenant_id", tenant).eq("id", id).maybeSingle(); check(error); return data; },
    async insert(row) {
      const { data, error } = await userDb.from("sms_messages").insert({ ...row, direction: "outbound", status: "failed", error_message: "Not sent yet" }).select(COLS).maybeSingle();
      if (error?.code === "23505") return null;
      check(error); return data;
    },
    async claim(row, attemptAt) {
      let q = userDb.from("sms_messages").update({ status: "sending", attempt_at: attemptAt, error_message: null }).eq("tenant_id", row.tenant_id).eq("id", row.id).eq("status", row.status).is("twilio_sid", null);
      q = row.attempt_at ? q.eq("attempt_at", row.attempt_at) : q.is("attempt_at", null);
      const { data, error } = await q.select("id"); check(error); return (data ?? []).length === 1;
    },
    async mark(tenant, id, patch) { const { error } = await userDb.from("sms_messages").update(patch).eq("tenant_id", tenant).eq("id", id); check(error); },
    async pictures(tenant, messageId) { const { data, error } = await userDb.from("sms_outgoing_attachments").select("storage_path, byte_size").eq("tenant_id", tenant).eq("message_id", messageId).order("media_index"); check(error); return data ?? []; },
    async savePictures(tenant, messageId, items) { const { error } = await admin.from("sms_outgoing_attachments").insert(items.map((p, i) => ({ tenant_id: tenant, message_id: messageId, media_index: i, content_type: "image/jpeg", storage_path: p.storage_path, byte_size: p.byte_size }))); check(error); },
    async pictureInfo(path) {
      const { data, error } = await bucket().download(path);
      if (error || !data) return null;
      if (data.size > SMS_OUT_MAX_PICTURE_BYTES) return { size: data.size, jpeg: false };
      const head = new Uint8Array(await data.slice(0, 3).arrayBuffer());
      return { size: data.size, jpeg: head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff };
    },
    async picturesEnabled(tenant) { const { data, error } = await userDb.from("sms_outgoing_settings").select("mms_enabled").eq("tenant_id", tenant).maybeSingle(); check(error); return data?.mms_enabled === true; },
    async signedUrls(paths) {
      // Short-lived links so the texting service can collect the private pictures once.
      const { data, error } = await bucket().createSignedUrls(paths, 3600); check(error);
      const urls = (data ?? []).map((d: { signedUrl?: string }) => d.signedUrl).filter((u: unknown): u is string => typeof u === "string" && u.startsWith("https://"));
      if (urls.length !== paths.length) throw new Error("Picture links unavailable");
      return urls;
    },
  };
}
