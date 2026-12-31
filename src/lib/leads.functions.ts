import { isAppUrl } from "@/lib/app-origin";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { clientContact, clientContactMap } from "@/lib/privacy";

export type LeadStatus = "new" | "contacted" | "qualified" | "estimate_sent" | "follow_up_needed" | "won" | "lost" | "archived";

/** Where a prospect came from. Staff pick one when logging a lead by hand. */
export const LEAD_SOURCES = [
  { value: "airbnb", label: "Airbnb message" },
  { value: "vrbo", label: "VRBO message" },
  { value: "phone", label: "Phone call" },
  { value: "text", label: "Text message" },
  { value: "website", label: "Website" },
  { value: "referral", label: "Referral" },
  { value: "other", label: "Other" },
] as const;

export type LeadSource = (typeof LEAD_SOURCES)[number]["value"];

const SOURCE_VALUES = LEAD_SOURCES.map((s) => s.value) as [LeadSource, ...LeadSource[]];

/** Every source string the app has ever written, mapped to something readable. */
const SOURCE_LABELS: Record<string, string> = {
  airbnb: "Airbnb message",
  airbnb_vrbo: "Airbnb / VRBO message",
  vrbo: "VRBO message",
  phone: "Phone call",
  text: "Text message",
  sms: "Text message",
  website: "Website",
  godaddy_website: "Website",
  godaddy: "Website",
  referral: "Referral",
  turno: "Booking site",
  other: "Other",
};

export function leadSourceLabel(source: string | null | undefined): string {
  if (!source) return "—";
  const key = source.trim().toLowerCase();
  if (SOURCE_LABELS[key]) return SOURCE_LABELS[key];
  return key
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim();
}

/** Nobody has replied to a lead once this many hours pass without contact. */
export const REPLY_STALE_HOURS = 72;

export type LeadRow = {
  id: string;
  client_id: string | null;
  source: string;
  status: LeadStatus;
  assigned_to: string | null;
  assigned_to_name: string | null;
  service_interest: string | null;
  notes: string | null;
  last_contacted_at: string | null;
  created_at: string;
  submitted_at: string;
  /** Contact details captured when the lead was logged (may predate a client record). */
  name: string | null;
  email: string | null;
  phone: string | null;
  client_name: string;
  client_email: string | null;
  client_phone: string | null;
  needs_reply: boolean;
  ack_status: string | null;
  ack_claimed_at: string | null;
};

async function getTenant(context: { supabase: any; userId: string }): Promise<string> {
  const { data: prof } = await context.supabase
    .from("profiles").select("tenant_id").eq("id", context.userId).maybeSingle();
  if (!prof) throw new Error("No profile");
  return prof.tenant_id;
}

function fullName(c: { first_name: string | null; last_name: string | null } | null | undefined) {
  if (!c) return "Unknown";
  return [c.first_name, c.last_name].filter(Boolean).join(" ") || "Unknown";
}

/** A lead waits on us when it's untouched, or nobody has followed up in REPLY_STALE_HOURS. */
function needsReply(
  status: string,
  lastContactedAt: string | null,
  createdAt: string,
  now = Date.now(),
): boolean {
  if (status === "new" || status === "follow_up_needed") return true;
  if (status !== "contacted") return false;
  const stamp = lastContactedAt ?? createdAt;
  return now - new Date(stamp).getTime() > REPLY_STALE_HOURS * 60 * 60 * 1000;
}

/** Database form of needsReply, shared by the paged list and the all-leads badge count. */
function needsReplyFilter(now = Date.now()): string {
  const cutoff = new Date(now - REPLY_STALE_HOURS * 3600000).toISOString();
  return `status.eq.new,status.eq.follow_up_needed,and(status.eq.contacted,last_contacted_at.lt.${cutoff}),and(status.eq.contacted,last_contacted_at.is.null,created_at.lt.${cutoff})`;
}

export const listLeads = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({
      status: z.enum(["new","contacted","qualified","estimate_sent","follow_up_needed","won","lost","archived"]).nullable().optional(),
      source: z.string().nullable().optional(),
      days: z.number().int().positive().max(365).nullable().optional(),
      offset: z.number().int().nonnegative().default(0),
      needs_reply: z.boolean().optional(),
    }).parse(input ?? {}),
  )
  .handler(async ({ data, context }): Promise<LeadRow[]> => {
    let q = context.supabase
      .from("leads")
      .select("id, client_id, source, status, assigned_to, service_interest, notes, last_contacted_at, created_at, submitted_at, name, email, phone, ack_status, ack_claimed_at, assignee:profiles!leads_assigned_to_fkey(full_name), client:clients(id, first_name, last_name)")
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(data.offset, data.offset + 49);
    if (data.needs_reply) q = q.or(needsReplyFilter());
    if (data.status) q = q.eq("status", data.status);
    if (data.source) q = q.eq("source", data.source);
    if (data.days) {
      const from = new Date(Date.now() - data.days * 24 * 60 * 60 * 1000).toISOString();
      q = q.gte("created_at", from);
    }
    const { data: rows, error } = await q;
    if (error) throw new Error(error.message);
    const contacts = await clientContactMap(
      context.supabase,
      (rows ?? []).map((r: any) => r.client_id),
    );
    return (rows ?? []).map((r: any) => ({
      id: r.id,
      client_id: r.client_id,
      source: r.source,
      status: r.status,
      assigned_to: r.assigned_to,
      assigned_to_name: r.assignee?.full_name ?? null,
      service_interest: r.service_interest,
      notes: r.notes,
      last_contacted_at: r.last_contacted_at,
      created_at: r.created_at,
      submitted_at: r.submitted_at ?? r.created_at,
      name: r.name ?? null,
      email: r.email ?? null,
      phone: r.phone ?? null,
      client_name: r.name ?? (r.client ? fullName(r.client) : "Unknown"),
      client_email: r.email ?? contacts.get(r.client_id)?.email ?? null,
      client_phone: r.phone ?? contacts.get(r.client_id)?.phone ?? null,
      needs_reply: needsReply(r.status, r.last_contacted_at, r.created_at),
      ack_status: r.ack_status ?? null,
      ack_claimed_at: r.ack_claimed_at ?? null,
    }));
  });

/** All leads waiting on a response, independent of the page or filters currently shown. */
export const countNeedsReplyLeads = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<number> => {
    const { count, error } = await context.supabase
      .from("leads")
      .select("id", { count: "exact", head: true })
      .or(needsReplyFilter());
    if (error) throw new Error(error.message);
    return count ?? 0;
  });

export const countNewLeads = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<number> => {
    const { count, error } = await context.supabase
      .from("leads")
      .select("id", { count: "exact", head: true })
      .eq("status", "new");
    if (error) throw new Error(error.message);
    return count ?? 0;
  });

export type NeedsReplyRow = {
  id: string;
  name: string;
  source: string;
  phone: string | null;
  email: string | null;
  service_interest: string | null;
  waiting_since: string;
  hours_waiting: number;
};

/** Leads that are still waiting on a response, longest wait first. */
export const listNeedsReply = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<NeedsReplyRow[]> => {
    const { data: rows, error } = await context.supabase
      .from("leads")
      .select("id, name, email, phone, source, status, service_interest, last_contacted_at, created_at, client:clients(first_name, last_name)")
      .in("status", ["new", "contacted", "follow_up_needed"])
      .order("created_at", { ascending: false })
      .limit(200);
    if (error) throw new Error(error.message);
    const now = Date.now();
    return (rows ?? [])
      .filter((r: any) => needsReply(r.status, r.last_contacted_at, r.created_at, now))
      .map((r: any) => {
        const waitingSince = (r.status === "new" ? null : r.last_contacted_at) ?? r.created_at;
        return {
          id: r.id,
          name: r.client ? fullName(r.client) : (r.name ?? "Unknown"),
          source: r.source,
          phone: r.phone ?? null,
          email: r.email ?? null,
          service_interest: r.service_interest ?? null,
          waiting_since: waitingSince,
          hours_waiting: Math.max(0, Math.round((now - new Date(waitingSince).getTime()) / 3_600_000)),
        };
      })
      .sort((a, b) => b.hours_waiting - a.hours_waiting);
  });

export const getLead = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const { data: row, error } = await context.supabase
      .from("leads")
      .select("id, tenant_id, client_id, source, status, assigned_to, service_interest, notes, payload, last_contacted_at, created_at, updated_at, submitted_at, city, cleaning_frequency, property_size, requested_service_date, name, email, phone, ack_status, ack_status_at, ack_claimed_at, ack_attempts, ack_error, assignee:profiles!leads_assigned_to_fkey(full_name), client:clients(id, first_name, last_name, service_address)")
      .eq("id", data.id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!row) throw new Error("Lead not found");
    const contact = row.client_id
      ? await clientContact(context.supabase, row.client_id)
      : { email: null, phone: null, billing_address: null };
    const client = row.client
      ? { ...(row.client as { id: string; first_name: string | null; last_name: string | null; service_address: string | null }), email: contact.email ?? row.email ?? null, phone: contact.phone ?? row.phone ?? null, billing_address: contact.billing_address }
      : null;
    const { data: matches, error: matchError } = await context.supabase.rpc("website_lead_matches", { p_lead: data.id });
    if (matchError) throw new Error(matchError.message);
    const { data: tenant } = await context.supabase.from("tenants").select("timezone").eq("id", row.tenant_id).maybeSingle();
    return { ...row, client, matches: matches ?? [], timezone: tenant?.timezone ?? "UTC" };
  });

export const updateLeadStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({
      id: z.string().uuid(),
      status: z.enum(["new","contacted","qualified","estimate_sent","follow_up_needed","won","lost","archived"]),
      note: z.string().max(1000).optional(),
    }).parse(input),
  )
  .handler(async ({ data, context }) => {
    if (data.status === "won") throw new Error("Use Convert to Customer to link a customer first.");
    const patch: Record<string, unknown> = { status: data.status };
    if (data.status === "contacted" || data.status === "qualified") {
      patch.last_contacted_at = new Date().toISOString();
    }
    if (data.note && data.note.trim()) {
      // Append to existing notes with a timestamp.
      const { data: existing } = await context.supabase
        .from("leads").select("notes").eq("id", data.id).maybeSingle();
      const stamp = new Date().toISOString().slice(0, 16).replace("T", " ");
      const entry = `[${stamp}] ${data.status}: ${data.note.trim()}`;
      patch.notes = existing?.notes ? `${existing.notes}\n\n${entry}` : entry;
    }
    const { error } = await context.supabase.from("leads").update(patch as never).eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const assignLead = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({
      id: z.string().uuid(),
      assigned_to: z.string().uuid().nullable(),
    }).parse(input),
  )
  .handler(async ({ data, context }) => {
    const { error } = await context.supabase
      .from("leads")
      .update({ assigned_to: data.assigned_to })
      .eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

/** Log a prospect from anywhere: a call, a text, an Airbnb message, a referral. */
export const createLead = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({
      name: z.string().trim().min(1, "Name is required").max(200),
      phone: z.string().trim().max(60).nullable().optional(),
      email: z.string().trim().max(255).nullable().optional(),
      source: z.enum(SOURCE_VALUES).default("other"),
      service_interest: z.string().trim().max(200).nullable().optional(),
      address: z.string().trim().max(300).nullable().optional(),
      notes: z.string().trim().max(2000).nullable().optional(),
    }).parse(input),
  )
  .handler(async ({ data, context }) => {
    if (data.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(data.email)) {
      throw new Error("That email address doesn't look right.");
    }
    const tenantId = await getTenant(context);
    const { data: row, error } = await context.supabase
      .from("leads")
      .insert({
        tenant_id: tenantId,
        name: data.name,
        email: data.email || null,
        phone: data.phone || null,
        source: data.source,
        status: "new",
        service_interest: data.service_interest || null,
        notes: data.notes || null,
        payload: data.address ? { address: data.address } : {},
      } as never)
      .select("id")
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!row) throw new Error("Could not save that lead. Try again.");
    return { ok: true, id: row.id };
  });

export const convertLeadToClient = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ id: z.string().uuid(), client_id: z.string().uuid().nullable().optional() }).parse(input))
  .handler(async ({ data, context }) => {
    const { data: clientId, error } = await context.supabase.rpc("convert_website_lead", { p_lead: data.id, ...(data.client_id ? { p_client: data.client_id } : {}) });
    if (error) throw new Error(error.message);
    return { ok: true, client_id: clientId };
  });

/** Sends a failed or unconfirmed website acknowledgment again. The database checks the role, the business, the switch and the status first. */
export const retryLeadAcknowledgment = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    (await import("@/lib/practice.server")).blockInPractice("nothing real is sent.");
    const { data: claim, error } = await context.supabase.rpc("claim_website_ack_retry", { p_lead: data.id });
    if (error || !claim) throw new Error(error && ["42501", "22023", "P0002"].includes(error.code) ? error.message : "The acknowledgment could not be sent again. Nothing was sent.");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { deliverAck } = await import("@/lib/website-ack.server");
    const outcome = await deliverAck(supabaseAdmin, claim as never);
    return { status: outcome.status };
  });

export const countNewWebsiteLeads = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { count, error } = await context.supabase.from("leads").select("id", { count: "exact", head: true }).eq("source", "website").eq("status", "new");
    if (error) throw new Error(error.message);
    return count ?? 0;
  });

export const sendTestLeadWebhook = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ origin: z.string().url() }).parse(input))
  .handler(async ({ data, context }) => {
    (await import("@/lib/practice.server")).blockInPractice("outside connections are switched off.");
    const tenantId = await getTenant(context);
    const { data: integ } = await context.supabase
      .from("integrations")
      .select("settings, is_connected")
      .eq("tenant_id", tenantId).eq("provider", "godaddy").maybeSingle();
    const token = (integ?.settings as { webhook_token?: string } | null)?.webhook_token;
    if (!token) throw new Error("Generate the webhook URL first.");
    if (!integ?.is_connected) throw new Error("Enable the Website Integration first.");

    // Only ever post to this app's own lead endpoint — never a caller-chosen server.
    if (!isAppUrl(data.origin)) throw new Error("Invalid origin");
    const url = `${new URL(data.origin).origin}/api/public/hooks/lead/${tenantId}?token=${encodeURIComponent(token)}`;
    const resp = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        submission_id: crypto.randomUUID(),
        name: "Test Lead",
        email: "test@example.com",
        phone: "(555) 555-0100",
        service: "House Cleaning",
        message: "This is a fictional Website Integration test submission.",
        source: "godaddy_website",
        _test: "true",
      }),
    });
    const text = await resp.text();
    if (!resp.ok) throw new Error(`Webhook returned ${resp.status}: ${text.slice(0, 200)}`);
    return { ok: true };
  });
