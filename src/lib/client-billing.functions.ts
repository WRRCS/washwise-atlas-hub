import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { DELIVERY_METHODS, PREFERRED_METHODS } from "./invoice-rules";

export type ClientBilling = {
  preferred_payment_method: string | null;
  preferred_delivery: string | null;
  billing_email: string | null;
  billing_phone: string | null;
  combine_properties: boolean;
  invoice_reminders: boolean;
};

async function requireManager(sb: any) {
  const { data: isMgr } = await sb.rpc("is_owner_or_manager");
  if (!isMgr) throw new Error("Only owners and managers can see billing preferences.");
}

/** How this client likes to be billed. Owners and managers only. */
export const getClientBilling = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ client_id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }): Promise<ClientBilling | null> => {
    const sb = context.supabase as any;
    await requireManager(sb);
    const [{ data: row, error }, { data: contact, error: ce }] = await Promise.all([
      sb.from("clients")
        .select("preferred_payment_method, preferred_delivery, combine_properties, invoice_reminders, pays_by_check")
        .eq("id", data.client_id).maybeSingle(),
      sb.rpc("client_billing_contact", { _client: data.client_id }),
    ]);
    if (error) throw new Error(error.message);
    if (ce) throw new Error(ce.message);
    if (!row) return null;
    const c = ((contact ?? []) as { billing_email: string | null; billing_phone: string | null }[])[0];
    return {
      preferred_payment_method: row.preferred_payment_method ?? (row.pays_by_check ? "check" : null),
      preferred_delivery: row.preferred_delivery ?? null,
      billing_email: c?.billing_email ?? null,
      billing_phone: c?.billing_phone ?? null,
      combine_properties: row.combine_properties !== false,
      invoice_reminders: !!row.invoice_reminders,
    };
  });

const methodValues = PREFERRED_METHODS.map((m) => m.value) as [string, ...string[]];
const deliveryValues = DELIVERY_METHODS.map((m) => m.value) as [string, ...string[]];

export const saveClientBilling = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({
      client_id: z.string().uuid(),
      preferred_payment_method: z.enum(methodValues).nullable(),
      preferred_delivery: z.enum(deliveryValues).nullable(),
      billing_email: z.union([z.string().trim().email().max(200), z.literal("")]),
      billing_phone: z.string().trim().max(40),
      combine_properties: z.boolean(),
      invoice_reminders: z.boolean(),
    }).parse(input),
  )
  .handler(async ({ data, context }) => {
    const sb = context.supabase as any;
    await requireManager(sb);
    const { data: saved, error } = await sb.from("clients").update({
      preferred_payment_method: data.preferred_payment_method,
      preferred_delivery: data.preferred_delivery,
      billing_email: data.billing_email || null,
      billing_phone: data.billing_phone || null,
      combine_properties: data.combine_properties,
      invoice_reminders: data.invoice_reminders,
    }).eq("id", data.client_id).select("id");
    if (error) throw new Error(error.message);
    if (!saved?.length) throw new Error("Client not found");
    return { ok: true };
  });
