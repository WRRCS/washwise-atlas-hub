import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { sendViaTwilio, findSentTwilioMessage } from "@/lib/sms.server";
import { startOutgoing, retryOutgoing, outgoingStore, outgoingPicturePath, SMS_OUT_MAX_PICTURES, MMS_AWAITING_ACTIVATION } from "@/lib/sms-outgoing.server";
import { mapWithConcurrency } from "@/lib/photo-upload-queue";
import { normalizePhoneE164 } from "@/lib/phone";

export type SmsMessageRow = {
  id: string;
  tenant_id: string;
  client_id: string | null;
  direction: "inbound" | "outbound";
  from_number: string;
  to_number: string;
  body: string;
  status: string;
  twilio_sid: string | null;
  sent_by: string | null;
  read_at: string | null;
  created_at: string;
  error_message?: string | null;
  attachments?: SmsAttachmentRow[];
  outgoing?: { id: string; content_type: string; media_index: number }[];
};

export type SmsAttachmentRow = { id: string; content_type: string; status: string; media_index: number };

export type ConversationRow = {
  key: string; // client_id if matched, otherwise the counterparty phone number
  client_id: string | null;
  client_name: string | null;
  counterparty_number: string;
  last_message: string;
  last_message_at: string;
  last_direction: "inbound" | "outbound";
  unread_count: number;
  sender_kind?: string;
};

async function getTenantAndNumber(
  context: any,
): Promise<{ tenantId: string; twilioNumber: string | null }> {
  const { data: profile, error } = await context.supabase
    .from("profiles")
    .select("tenant_id")
    .eq("id", context.userId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!profile?.tenant_id) throw new Error("No tenant");
  // Business text conversations are for owners and managers only.
  const { data: isMgr } = await context.supabase.rpc("is_owner_or_manager");
  if (!isMgr) throw new Error("Only owners and managers can use business texts");
  const { data: cfg } = await context.supabase
    .from("voice_agent_config")
    .select("twilio_phone_number")
    .eq("tenant_id", profile.tenant_id)
    .maybeSingle();
  // Practice Mode uses a fictional business number; its texts are kept as previews, never sent.
  const { isPracticeRequest, PRACTICE_TEXT_NUMBER } = await import("@/lib/practice.server");
  return { tenantId: profile.tenant_id as string, twilioNumber: isPracticeRequest() ? PRACTICE_TEXT_NUMBER : cfg?.twilio_phone_number ?? null };
}

function origin(): string | null {
  try {
    const req = getRequest();
    if (!req) return null;
    const url = new URL(req.url);
    return `${url.protocol}//${url.host}`;
  } catch {
    return null;
  }
}

// ============= List conversations (left pane) =============

export const listConversations = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<ConversationRow[]> => {
    const { tenantId } = await getTenantAndNumber(context);
    const { data: rows, error } = await (context.supabase as any)
      .from("sms_messages")
      .select(
        "id, client_id, direction, from_number, to_number, body, read_at, created_at, client:clients(first_name, last_name), receipt:sms_incoming_receipts(sender_kind, media_count)",
      )
      .eq("tenant_id", tenantId)
      .order("created_at", { ascending: false })
      .limit(1000);
    if (error) throw new Error(error.message);

    const byKey = new Map<string, ConversationRow>();
    for (const r of (rows ?? []) as any[]) {
      const key = r.client_id ?? (r.direction === "inbound" ? r.from_number : r.to_number);
      const counterparty = r.direction === "inbound" ? r.from_number : r.to_number;
      const existing = byKey.get(key);
      if (!existing) {
        const name = r.client
          ? [r.client.first_name, r.client.last_name].filter(Boolean).join(" ")
          : null;
        byKey.set(key, {
          key,
          client_id: r.client_id,
          client_name: name || null,
          counterparty_number: counterparty,
          last_message: r.body || (r.receipt?.media_count ? "Attachment message" : r.direction === "outbound" ? "Picture message" : ""),
          sender_kind: r.receipt?.sender_kind ?? (r.client_id ? "client" : "unknown"),
          last_message_at: r.created_at,
          last_direction: r.direction,
          unread_count: r.direction === "inbound" && !r.read_at ? 1 : 0,
        });
      } else if (r.direction === "inbound" && !r.read_at) {
        existing.unread_count += 1;
      }
    }
    return Array.from(byKey.values()).sort((a, b) =>
      b.last_message_at.localeCompare(a.last_message_at),
    );
  });

export const getUnreadCount = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<number> => {
    const { data: isMgr } = await context.supabase.rpc("is_owner_or_manager");
    if (!isMgr) return 0;
    // Counting unread texts needs neither the sending number nor a second role check.
    const { data: profile, error: profileError } = await context.supabase
      .from("profiles").select("tenant_id").eq("id", context.userId).maybeSingle();
    if (profileError) throw new Error(profileError.message);
    if (!profile?.tenant_id) throw new Error("No tenant");
    const { count, error } = await (context.supabase as any)
      .from("sms_messages")
      .select("id", { count: "exact", head: true })
      .eq("tenant_id", profile.tenant_id)
      .eq("direction", "inbound")
      .is("read_at", null);
    if (error) throw new Error(error.message);
    return count ?? 0;
  });

// ============= Thread (right pane) =============

const threadSchema = z
  .object({
    client_id: z.string().uuid().nullable().optional(),
    // Phone numbers only (digits with an optional leading +), so the value can never alter the query filter.
    counterparty_number: z.string().trim().regex(/^\+?\d{3,20}$/, "Invalid phone number").nullable().optional(),
  })
  .refine(
    (v) => !!v.client_id || !!v.counterparty_number,
    "client_id or counterparty_number required",
  );

export const getThread = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => threadSchema.parse(input))
  .handler(async ({ data, context }): Promise<SmsMessageRow[]> => {
    const { tenantId } = await getTenantAndNumber(context);
    let q = (context.supabase as any)
      .from("sms_messages")
      .select("*, attachments:sms_attachments(id, content_type, status, media_index), outgoing:sms_outgoing_attachments(id, content_type, media_index)")
      .eq("tenant_id", tenantId)
      .order("created_at", { ascending: true })
      .limit(500);
    if (data.client_id) {
      q = q.eq("client_id", data.client_id);
    } else if (data.counterparty_number) {
      q = q
        .is("client_id", null)
        .or(`from_number.eq.${data.counterparty_number},to_number.eq.${data.counterparty_number}`);
    }
    const { data: rows, error } = await q;
    if (error) throw new Error(error.message);
    return (rows ?? []) as SmsMessageRow[];
  });

export const markThreadRead = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => threadSchema.parse(input))
  .handler(async ({ data, context }) => {
    const { tenantId } = await getTenantAndNumber(context);
    let q = (context.supabase as any)
      .from("sms_messages")
      .update({ read_at: new Date().toISOString() } as never)
      .eq("tenant_id", tenantId)
      .eq("direction", "inbound")
      .is("read_at", null);
    if (data.client_id) {
      q = q.eq("client_id", data.client_id);
    } else if (data.counterparty_number) {
      q = q.is("client_id", null).eq("from_number", data.counterparty_number);
    }
    const { error } = await q;
    if (error) throw new Error(error.message);
    return { ok: true };
  });

// ============= Send (outbound reply) =============

const sendSchema = z
  .object({
    client_id: z.string().uuid().nullable().optional(),
    to_number: z.string().trim().min(3).max(32).nullable().optional(),
    body: z.string().max(1600).default(""),
    // One key per composed message: sending the same key again never creates a second message.
    send_key: z.string().uuid().optional(),
    media_count: z.number().int().min(0).max(SMS_OUT_MAX_PICTURES).default(0),
  })
  .refine((v) => !!v.client_id || !!v.to_number, "client_id or to_number required")
  .refine((v) => !!v.body.trim() || v.media_count > 0, "Write a message or add a picture.");

async function outgoingContext(context: any) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return {
    store: outgoingStore(context.supabase, supabaseAdmin),
    transport: { send: sendViaTwilio, find: findSentTwilioMessage },
    now: () => new Date(),
  };
}

async function requireTexting(context: any) {
  const { tenantId, twilioNumber } = await getTenantAndNumber(context);
  // Texting as the business is an owner/manager action, never an employee one.
  const { data: canText, error: roleErr } = await context.supabase.rpc("is_owner_or_manager");
  if (roleErr) throw new Error("Could not verify your access.");
  if (!canText) throw new Error("Only owners and managers can send texts.");
  if (!twilioNumber)
    throw new Error("No business SMS number configured. Set it under Settings → Voice AI.");
  const from = normalizePhoneE164(twilioNumber);
  if (!from) throw new Error("Invalid business phone number configured.");
  const base = origin();
  return { tenantId, from, statusCallbackUrl: base ? `${base}/api/public/twilio/sms/${tenantId}/status` : undefined };
}

export const sendSms = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => sendSchema.parse(input))
  .handler(async ({ data, context }) => {
    const { tenantId, from, statusCallbackUrl } = await requireTexting(context);

    let destinationRaw: string | null = data.to_number ?? null;
    const clientId: string | null = data.client_id ?? null;
    if (clientId) {
      // Machinery read: the number is used to address the SMS and is never
      // returned to the caller, so it goes through the admin client (client
      // phone numbers are not readable by staff without CPNI access).
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { data: client, error } = await supabaseAdmin
        .from("clients")
        .select("phone")
        .eq("id", clientId)
        .eq("tenant_id", tenantId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!client?.phone) throw new Error("This client has no phone number on file.");
      destinationRaw = client.phone;
    }

    const to = normalizePhoneE164(destinationRaw);
    if (!to) throw new Error("Invalid destination phone number.");
    if (!clientId) {
      // Without a client record, only reply to a number that has already texted this business.
      const { data: prior, error: priorErr } = await (context.supabase as any)
        .from("sms_messages")
        .select("id")
        .eq("tenant_id", tenantId)
        .eq("direction", "inbound")
        .eq("from_number", to)
        .limit(1);
      if (priorErr) throw new Error("Could not verify this conversation.");
      if (!prior?.length) throw new Error("You can only reply to numbers that have texted the business, or text a saved client.");
    }

    const ctx = await outgoingContext(context);
    return startOutgoing({ ...ctx, ...(statusCallbackUrl ? { statusCallbackUrl } : {}) }, {
      tenantId, userId: context.userId, clientId, to, from, body: data.body.trim() ? data.body : "",
      sendKey: data.send_key ?? crypto.randomUUID(), mediaCount: data.media_count,
    });
  });

/** Retry a message that failed or whose outcome is unknown, without ever sending it twice. */
export const retrySms = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ message_id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const { tenantId, statusCallbackUrl } = await requireTexting(context);
    const ctx = await outgoingContext(context);
    return retryOutgoing({ ...ctx, ...(statusCallbackUrl ? { statusCallbackUrl } : {}) }, { tenantId, userId: context.userId, messageId: data.message_id });
  });

/** Private upload slots for the pictures of one composed message, inside the sender's own business folder. */
export const prepareSmsPictures = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ send_key: z.string().uuid(), count: z.number().int().min(1).max(SMS_OUT_MAX_PICTURES) }).parse(input))
  .handler(async ({ data, context }): Promise<{ exists: boolean; slots: { path: string; token: string }[] }> => {
    const { tenantId } = await requireTexting(context);
    // No upload slots while this business's picture messaging is off (a failed read counts as off).
    const { data: setting, error: settingError } = await (context.supabase as any).from("sms_outgoing_settings").select("mms_enabled").eq("tenant_id", tenantId).maybeSingle();
    if (settingError || setting?.mms_enabled !== true) throw new Error(MMS_AWAITING_ACTIVATION);
    const { data: existing, error } = await (context.supabase as any).from("sms_messages").select("id").eq("tenant_id", tenantId).eq("send_key", data.send_key).maybeSingle();
    if (error) throw new Error("Could not prepare the pictures.");
    // Pictures of a saved message are never replaced.
    if (existing) return { exists: true, slots: [] };
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const slots: { path: string; token: string }[] = [];
    for (let i = 0; i < data.count; i++) {
      const path = outgoingPicturePath(tenantId, data.send_key, i);
      const { data: signed, error: signError } = await supabaseAdmin.storage.from("sms-attachments").createSignedUploadUrl(path, { upsert: true });
      if (signError || !signed?.token) throw new Error("Could not prepare the pictures.");
      slots.push({ path, token: signed.token });
    }
    return { exists: false, slots };
  });

export type OutgoingMmsSetting = { enabled: boolean; can_manage: boolean; changed_at: string | null; changed_by_name: string | null };

async function readOutgoingMmsSetting(context: any): Promise<OutgoingMmsSetting> {
  const { tenantId } = await getTenantAndNumber(context);
  const { data: canManage } = await context.supabase.rpc("is_owner_or_manager");
  // Row-level rules show the setting to this business's owners and managers only; anything unreadable counts as off.
  const { data: row } = await (context.supabase as any).from("sms_outgoing_settings").select("mms_enabled, mms_changed_by, mms_changed_at").eq("tenant_id", tenantId).maybeSingle();
  let name: string | null = null;
  if (row?.mms_changed_by) {
    const { data: who } = await context.supabase.from("profiles").select("full_name").eq("id", row.mms_changed_by).maybeSingle();
    name = who?.full_name ?? null;
  }
  return { enabled: row?.mms_enabled === true, can_manage: canManage === true, changed_at: row?.mms_changed_at ?? null, changed_by_name: name };
}

/** This business's Enable Outgoing MMS setting. Off until an owner or manager switches it on. */
export const getOutgoingMmsSetting = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<OutgoingMmsSetting> => readOutgoingMmsSetting(context));

/** Turns picture messaging on or off for the caller's own business; the database checks the role, requires the campaign confirmation and records who and when. */
export const setOutgoingMms = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ enabled: z.boolean(), campaign_confirmed: z.boolean().default(false) })
    .refine((v) => !v.enabled || v.campaign_confirmed, "Confirm that campaign coverage has been verified.").parse(input))
  .handler(async ({ data, context }): Promise<OutgoingMmsSetting> => {
    const { error } = await (context.supabase as any).rpc("set_outgoing_mms_enabled", { p_enabled: data.enabled, p_campaign_confirmed: data.campaign_confirmed });
    if (error) throw new Error(error.code === "42501" ? "Only owners and managers can change picture messaging." : "The setting could not be saved. Nothing was changed.");
    return readOutgoingMmsSetting(context);
  });

export type SmsClientPhoto = { id: string; photo_type: string; uploaded_at: string; thumb_url: string | null; send_url: string };

/** A client's saved cleaning photos, for choosing pictures to text. Read-only: originals are never changed. */
export const listClientPhotosForSms = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ client_id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }): Promise<SmsClientPhoto[]> => {
    const { tenantId } = await getTenantAndNumber(context);
    const { data: rows, error } = await (context.supabase as any)
      .from("job_photos")
      .select("id, storage_path, photo_type, uploaded_at, jobs!inner(client_id)")
      .eq("tenant_id", tenantId)
      .eq("jobs.client_id", data.client_id)
      .order("uploaded_at", { ascending: false })
      .limit(60);
    if (error) throw new Error("Cleaning photos could not be loaded.");
    const list = (rows ?? []) as { id: string; storage_path: string; photo_type: string; uploaded_at: string }[];
    const bucket = context.supabase.storage.from("job-photos");
    const sign = (path: string, width: number, resize: "cover" | "contain") => bucket.createSignedUrl(path, 900, { transform: { width, height: width, resize, quality: 75 } }).then(r => r.data?.signedUrl ?? null, () => null);
    const out = await mapWithConcurrency(list, 3, async (p) => {
      const [thumb, sized] = await Promise.all([sign(p.storage_path, 300, "cover"), sign(p.storage_path, 1600, "contain")]);
      const send = sized ?? (await bucket.createSignedUrl(p.storage_path, 900)).data?.signedUrl ?? null;
      return send ? { id: p.id, photo_type: p.photo_type, uploaded_at: p.uploaded_at, thumb_url: thumb, send_url: send } : null;
    });
    return out.filter((p): p is SmsClientPhoto => !!p);
  });

// Signed URLs live in a separate memory-only query, never in persisted threads.
export const getSmsAttachmentUrl = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ id: z.string().uuid(), outgoing: z.boolean().default(false) }).parse(input))
  .handler(async ({ data, context }) => {
    const { tenantId } = await getTenantAndNumber(context);
    let path: string | null = null;
    if (data.outgoing) {
      const { data: sent, error } = await context.supabase.from("sms_outgoing_attachments").select("storage_path").eq("tenant_id", tenantId).eq("id", data.id).maybeSingle();
      if (!error) path = sent?.storage_path ?? null;
    } else {
      const { data: attachment, error } = await context.supabase.from("sms_attachments").select("storage_path, status").eq("tenant_id", tenantId).eq("id", data.id).maybeSingle();
      if (!error && attachment?.status === "saved") path = attachment.storage_path;
    }
    if (!path) throw new Error("Attachment unavailable");
    const { data: signed, error: signError } = await context.supabase.storage.from("sms-attachments").createSignedUrl(path, 300);
    if (signError || !signed?.signedUrl) throw new Error("Attachment unavailable");
    return { url: signed.signedUrl };
  });
