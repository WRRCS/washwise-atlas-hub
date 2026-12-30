import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export type IntegrationProvider = "stripe" | "venmo" | "godaddy" | "turno";

export type IntegrationRow = {
  id: string;
  provider: IntegrationProvider;
  is_connected: boolean;
  connected_at: string | null;
  external_account_id: string | null;
  webhook_token: string | null;
  updated_at: string;
};

export const listIntegrations = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<IntegrationRow[]> => {
    const { data, error } = await context.supabase
      .from("integrations")
      .select("id, provider, is_connected, connected_at, external_account_id, settings, updated_at")
      .order("provider");
    if (error) throw new Error(error.message);
    return (data ?? []).map((r: any) => ({
      id: r.id,
      provider: r.provider,
      is_connected: r.is_connected,
      connected_at: r.connected_at,
      external_account_id: r.external_account_id,
      webhook_token: (r.settings as { webhook_token?: string } | null)?.webhook_token ?? null,
      updated_at: r.updated_at,
    }));
  });

export const setIntegrationConnected = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({
      provider: z.enum(["stripe", "venmo", "godaddy", "turno"]),
      connected: z.boolean(),
      external_account_id: z.string().nullable().optional(),
    }).parse(input),
  )
  .handler(async ({ data, context }) => {
    (await import("@/lib/practice.server")).blockInPractice("outside connections are switched off.");
    const { data: prof } = await context.supabase
      .from("profiles").select("tenant_id").eq("id", context.userId).maybeSingle();
    if (!prof) throw new Error("No profile");
    const patch: {
      is_connected: boolean;
      connected_at: string | null;
      external_account_id?: string | null;
      access_token?: string | null;
      refresh_token?: string | null;
    } = {
      is_connected: data.connected,
      connected_at: data.connected ? new Date().toISOString() : null,
    };
    if (data.external_account_id !== undefined) patch.external_account_id = data.external_account_id;
    if (!data.connected) { patch.access_token = null; patch.refresh_token = null; }
    const { error } = await context.supabase
      .from("integrations")
      .update(patch)
      .eq("tenant_id", prof.tenant_id)
      .eq("provider", data.provider);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const rotateGodaddyWebhookToken = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    (await import("@/lib/practice.server")).blockInPractice("outside connections are switched off.");
    const { data: prof } = await context.supabase
      .from("profiles").select("tenant_id").eq("id", context.userId).maybeSingle();
    if (!prof) throw new Error("No profile");
    const token = crypto.randomUUID().replace(/-/g, "");
    const { error } = await context.supabase
      .from("integrations")
      .update({ settings: { webhook_token: token } })
      .eq("tenant_id", prof.tenant_id)
      .eq("provider", "godaddy");
    if (error) throw new Error(error.message);
    return { token, tenant_id: prof.tenant_id };
  });

export type WebsiteAckSettings = {
  enabled: boolean;
  can_manage: boolean;
  changed_at: string | null;
  changed_by_name: string | null;
  business_name: string; sign_off: string; reply_to: string; phone: string; website: string; logo_url: string; accent_color: string;
};

async function readWebsiteAck(context: { supabase: any }): Promise<WebsiteAckSettings> {
  const [{ data: row }, { data: manage }] = await Promise.all([
    context.supabase.from("website_ack_settings").select("enabled, changed_at, changed_by, business_name, sign_off, reply_to, phone, website, logo_url, accent_color").maybeSingle(),
    context.supabase.rpc("is_owner_or_manager"),
  ]);
  let name: string | null = null;
  if (row?.changed_by) {
    const { data: who } = await context.supabase.from("profiles").select("full_name").eq("id", row.changed_by).maybeSingle();
    name = who?.full_name ?? null;
  }
  return {
    // Anything other than a saved "on" for this business counts as off.
    enabled: row?.enabled === true, can_manage: manage === true,
    changed_at: row?.changed_at ?? null, changed_by_name: name,
    business_name: row?.business_name ?? "", sign_off: row?.sign_off ?? "", reply_to: row?.reply_to ?? "", phone: row?.phone ?? "",
    website: row?.website ?? "", logo_url: row?.logo_url ?? "", accent_color: row?.accent_color ?? "",
  };
}

export const getWebsiteAckSettings = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<WebsiteAckSettings> => readWebsiteAck(context));

const ackDetail = z.string().max(500);
/** Changes this business's own estimate acknowledgment switch or wording details; the database checks the role and requires the approval tick to switch on. */
export const saveWebsiteAckSettings = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({
    enabled: z.boolean().optional(),
    confirmed: z.boolean().default(false),
    details: z.object({ business_name: ackDetail, sign_off: ackDetail, reply_to: ackDetail, phone: ackDetail, website: ackDetail, logo_url: ackDetail, accent_color: ackDetail }).optional(),
  }).refine((v) => v.enabled !== true || v.confirmed, "Confirm that automatic acknowledgments are approved.").parse(input))
  .handler(async ({ data, context }): Promise<WebsiteAckSettings> => {
    const { error } = await (context.supabase as any).rpc("save_website_ack_settings", {
      p_enabled: data.enabled ?? null, p_confirmed: data.confirmed, p_details: data.details ?? null,
    });
    if (error) throw new Error(["42501", "22023"].includes(error.code) ? error.message : "The setting could not be saved. Nothing was changed.");
    return readWebsiteAck(context);
  });
