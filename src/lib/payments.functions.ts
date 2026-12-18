import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { PAYMENT_METHODS } from "@/lib/invoice-rules";

export type PaymentRow = {
  id: string;
  invoice_id: string;
  provider: "venmo" | "card" | "ach" | "manual";
  amount_cents: number;
  surcharge_cents: number;
  net_to_business_cents: number;
  status: "pending" | "succeeded" | "failed" | "refunded";
  processed_at: string | null;
  note: string | null;
  created_at: string;
  method: string | null;
  received_date: string | null;
  reference: string | null;
  tip_cents: number;
  needs_review: boolean;
  review_reason: string | null;
  recorded_by_name: string | null;
};

const PAYMENT_COLUMNS =
  "id, invoice_id, provider, amount_cents, surcharge_cents, net_to_business_cents, status, processed_at, note, created_at, method, received_date, reference, tip_cents, needs_review, review_reason, recorded_by";

async function withRecorderNames(sb: any, rows: any[]): Promise<PaymentRow[]> {
  const ids = Array.from(new Set(rows.map((r) => r.recorded_by).filter(Boolean))) as string[];
  const names = new Map<string, string>();
  if (ids.length) {
    const { data } = await sb.from("profiles").select("id, full_name").in("id", ids);
    for (const p of (data ?? []) as { id: string; full_name: string | null }[]) names.set(p.id, p.full_name ?? "");
  }
  return rows.map(({ recorded_by, ...r }) => ({ ...r, recorded_by_name: recorded_by ? names.get(recorded_by) || null : null })) as PaymentRow[];
}

export const listInvoicePayments = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ invoice_id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }): Promise<PaymentRow[]> => {
    const { data: isMgr } = await context.supabase.rpc("has_financial_access" as never);
    if (!isMgr) return [];
    const { data: rows, error } = await (context.supabase as any)
      .from("payments")
      .select(PAYMENT_COLUMNS)
      .eq("invoice_id", data.invoice_id)
      .order("created_at", { ascending: false });
    if (error) throw new Error(error.message);
    return withRecorderNames(context.supabase, rows ?? []);
  });

export type PaymentForReview = PaymentRow & { invoice_number: string | null; client_name: string };

/** Payments that didn't match their invoice (paid short, paid twice, paid over) — for the office to sort out. */
export const listPaymentsNeedingReview = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<PaymentForReview[]> => {
    const { data: isMgr } = await context.supabase.rpc("has_financial_access" as never);
    if (!isMgr) return [];
    const { data: rows, error } = await (context.supabase as any)
      .from("payments")
      .select(`${PAYMENT_COLUMNS}, invoice:invoices(number, client:clients(first_name, last_name))`)
      .eq("needs_review", true)
      .order("created_at", { ascending: false })
      .limit(50);
    if (error) throw new Error(error.message);
    const named = await withRecorderNames(context.supabase, (rows ?? []).map(({ invoice: _i, ...r }: any) => r));
    return named.map((r, i) => {
      const inv = (rows ?? [])[i]?.invoice as { number?: string; client?: { first_name?: string | null; last_name?: string | null } } | null;
      return {
        ...r,
        invoice_number: inv?.number ?? null,
        client_name: [inv?.client?.first_name, inv?.client?.last_name].filter(Boolean).join(" ") || "—",
      };
    });
  });

/** Mark a flagged payment as looked at. The payment itself is not changed. */
export const resolvePaymentReview = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const { data: isMgr } = await context.supabase.rpc("has_financial_access" as never);
    if (!isMgr) throw new Error("Only owners and people with financial access can review payments.");
    const { error } = await (context.supabase as any).from("payments").update({ needs_review: false }).eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

const methodValues = PAYMENT_METHODS.map((m) => m.value) as [string, ...string[]];

/**
 * Record a payment received outside the app (Venmo, check, cash…). Full balance only:
 * the database refuses anything less, anything more, and a second payment on a paid invoice.
 * An extra amount is recorded separately as a tip held for the office. No receipt is sent.
 */
export const recordInvoicePayment = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({
      invoice_id: z.string().uuid(),
      amount_cents: z.number().int().min(1).max(100_000_000),
      method: z.enum(methodValues),
      received_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      reference: z.string().trim().max(120).optional(),
      note: z.string().trim().max(1000).optional(),
      tip_cents: z.number().int().min(0).max(10_000_000).default(0),
      request_id: z.string().uuid(),
    }).parse(input),
  )
  .handler(async ({ data, context }) => {
    const { data: out, error } = await (context.supabase as any).rpc("record_invoice_payment", {
      _invoice: data.invoice_id,
      _amount_cents: data.amount_cents,
      _method: data.method,
      _received: data.received_date,
      _reference: data.reference ?? null,
      _note: data.note ?? null,
      _tip_cents: data.tip_cents,
      _request_id: data.request_id,
    });
    if (error) throw new Error(error.message);
    return out as { ok: true; duplicate?: boolean; payment_id?: string; applied_cents?: number; tip_cents?: number };
  });
