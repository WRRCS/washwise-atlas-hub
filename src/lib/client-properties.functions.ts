import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export type ClientProperty = {
  id: string;
  client_id: string;
  label: string;
  address: string;
  notes: string | null;
  is_primary: boolean;
  is_active: boolean;
  property_type: string | null;
  default_service_type_id: string | null;
  service_frequency: string | null;
  price_cents: number | null;
  pricing_type: string | null;
  sop: string | null;
  sop_id: string | null;
  requires_turno_photo_upload: boolean;
};

export const listClientProperties = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { client_id: string }) => input)
  .handler(async ({ data, context }): Promise<ClientProperty[]> => {
    const { data: rows, error } = await context.supabase
      .from("client_properties")
      .select("id, client_id, label, address, notes, is_primary, is_active, property_type, default_service_type_id, service_frequency, price_cents, pricing_type, sop, sop_id, requires_turno_photo_upload")
      .eq("client_id", data.client_id)
      .eq("is_active", true)
      .order("is_primary", { ascending: false })
      .order("label");
    if (error) throw new Error(error.message);
    return (rows ?? []) as ClientProperty[];
  });

const upsertSchema = z.object({
  id: z.string().uuid().optional(),
  client_id: z.string().uuid(),
  label: z.string().trim().min(1).max(80),
  address: z.string().trim().min(1).max(400),
  notes: z.string().trim().max(1000).optional(),
  is_primary: z.boolean().optional(),
  is_active: z.boolean().optional(),
  property_type: z.string().trim().max(60).optional(),
  default_service_type_id: z.string().uuid().nullable().optional(),
  service_frequency: z.string().trim().max(60).optional(),
  price_cents: z.number().int().nonnegative().nullable().optional(),
  pricing_type: z.enum(["hourly", "flat"]).nullable().optional(),
  sop: z.string().trim().max(12000).optional(),
  sop_id: z.string().uuid().nullable().optional(),
  requires_turno_photo_upload: z.boolean().optional(),
});

export const upsertClientProperty = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => upsertSchema.parse(input))
  .handler(async ({ data, context }) => {
    const { data: prof } = await context.supabase
      .from("profiles").select("tenant_id").eq("id", context.userId).maybeSingle();
    if (!prof) throw new Error("No profile");

    if (data.is_primary) {
      await context.supabase
        .from("client_properties")
        .update({ is_primary: false })
        .eq("client_id", data.client_id);
    }

    if (data.id) {
      const { error } = await context.supabase
        .from("client_properties")
        .update({
          label: data.label,
          address: data.address,
          notes: data.notes ?? null,
          is_primary: data.is_primary ?? false,
          is_active: data.is_active ?? true,
          property_type: data.property_type ?? null,
          service_frequency: data.service_frequency ?? null,
          price_cents: data.price_cents ?? null,
        ...(data.pricing_type !== undefined ? { pricing_type: data.pricing_type } : {}),
        sop: data.sop || null,
        ...(data.sop_id !== undefined ? { sop_id: data.sop_id } : {}),
        ...(data.requires_turno_photo_upload !== undefined ? { requires_turno_photo_upload: data.requires_turno_photo_upload } : {}),
        ...(data.default_service_type_id !== undefined ? { default_service_type_id: data.default_service_type_id } : {}),
        })
        .eq("id", data.id);
      if (error) throw new Error(error.message);
      return { id: data.id };
    }
    const { data: row, error } = await context.supabase
      .from("client_properties")
      .insert({
        tenant_id: prof.tenant_id,
        client_id: data.client_id,
        label: data.label,
        address: data.address,
        notes: data.notes ?? null,
        is_primary: data.is_primary ?? false,
        is_active: data.is_active ?? true,
        property_type: data.property_type ?? null,
        service_frequency: data.service_frequency ?? null,
        price_cents: data.price_cents ?? null,
        ...(data.pricing_type !== undefined ? { pricing_type: data.pricing_type } : {}),
        sop: data.sop || null,
        ...(data.sop_id !== undefined ? { sop_id: data.sop_id } : {}),
        ...(data.requires_turno_photo_upload !== undefined ? { requires_turno_photo_upload: data.requires_turno_photo_upload } : {}),
        ...(data.default_service_type_id !== undefined ? { default_service_type_id: data.default_service_type_id } : {}),
      })
      .select("id").single();
    if (error) throw new Error(error.message);
    return { id: row.id };
  });

export const deleteClientProperty = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { id: string }) => input)
  .handler(async ({ data, context }) => {
    const { error } = await context.supabase
      .from("client_properties")
      .delete()
      .eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export type ScheduleLocation = { client_id: string; property_id: string; label: string; client_name: string; address: string; color: string | null };

/** Every active client property, for picking a cleaning's client on the schedule (owners/managers). */
export const listScheduleLocations = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<ScheduleLocation[]> => {
    const { data: allowed } = await context.supabase.rpc("is_owner_or_manager");
    if (!allowed) return [];
    const { data: rows, error } = await context.supabase
      .from("client_properties")
      .select("id, client_id, label, address, color, client:clients!inner(first_name, last_name, company_name, is_active)")
      .eq("is_active", true)
      .eq("client.is_active", true);
    if (error) throw new Error(error.message);
    return (rows ?? [])
      .map((r: any) => ({
        client_id: r.client_id,
        property_id: r.id,
        label: r.label,
        address: r.address,
        color: r.color ?? null,
        client_name: r.client?.company_name?.trim() || [r.client?.first_name, r.client?.last_name].filter(Boolean).join(" ").trim() || "Client",
      }))
      .sort((a, b) => a.client_name.localeCompare(b.client_name) || a.label.localeCompare(b.label));
  });
