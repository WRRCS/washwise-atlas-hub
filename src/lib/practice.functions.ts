import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { PracticePreview, PracticeStatus } from "@/lib/practice";

const NONE: PracticeStatus = { is_practice: false, can_switch: false, real_ok: true, business_name: null };

/** Whether the signed-in person is in Practice Mode or may switch to it. */
export const getPracticeStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<PracticeStatus> => {
    const { data, error } = await (context.supabase as any).rpc("practice_mode_status");
    if (error || !data) return NONE;
    return { ...NONE, ...(data as Partial<PracticeStatus>) };
  });

/**
 * "Switch to Practice Mode": owners and managers only, from their normal sign-in.
 * Returns a single-use code the browser redeems for the hidden practice identity.
 */
export const enterPracticeMode = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ tokenHash: string }> => {
    const { isPracticeRequest, practiceSignInCode } = await import("@/lib/practice.server");
    if (isPracticeRequest()) throw new Error("You are already in Practice Mode.");
    const { data: status } = await (context.supabase as any).rpc("practice_mode_status");
    if (!(status as PracticeStatus | null)?.can_switch) throw new Error("Practice Mode is for owners and managers only.");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: prof } = await supabaseAdmin.from("profiles").select("tenant_id, full_name").eq("id", context.userId).maybeSingle();
    if (!prof?.tenant_id) throw new Error("No business found for your account.");
    const tokenHash = await practiceSignInCode(supabaseAdmin as any, { id: context.userId, tenantId: prof.tenant_id, fullName: prof.full_name ?? null });
    return { tokenHash };
  });

/** "Reset Practice Data": only inside Practice Mode; the database refuses it for a real business. */
export const resetPracticeData = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ ok: true }> => {
    const { isPracticeRequest } = await import("@/lib/practice.server");
    if (!isPracticeRequest()) throw new Error("Practice data can only be reset from inside Practice Mode.");
    const { error } = await (context.supabase as any).rpc("reset_practice_data");
    if (error) throw new Error(error.message);
    return { ok: true };
  });

/** Emails and texts that Practice Mode kept as previews instead of sending. */
export const listPracticePreviews = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ total: number; previews: PracticePreview[] }> => {
    const { data, error, count } = await (context.supabase as any)
      .from("practice_outbox")
      .select("id, channel, recipient, subject, body, created_at", { count: "exact" })
      .order("created_at", { ascending: false })
      .limit(50);
    if (error) return { total: 0, previews: [] };
    return { total: count ?? (data ?? []).length, previews: (data ?? []) as PracticePreview[] };
  });

/** Pay a practice invoice by "card" with no card and no payment company involved. */
export const simulateCardPayment = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ invoice_id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }): Promise<{ ok: true; applied_cents: number }> => {
    const { isPracticeRequest } = await import("@/lib/practice.server");
    if (!isPracticeRequest()) throw new Error("Simulated card payments only work inside Practice Mode.");
    const { data: out, error } = await (context.supabase as any).rpc("practice_simulate_card_payment", { _invoice: data.invoice_id });
    if (error) throw new Error(error.message);
    return { ok: true, applied_cents: Number((out as any)?.applied_cents ?? 0) };
  });
