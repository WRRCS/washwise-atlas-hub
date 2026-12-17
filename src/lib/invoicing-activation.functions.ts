import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { paymentMethodLabel } from "./invoice-rules";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
type Tally = { count: number; cents: number };

/** What a start date would do (or, for the saved date, where things stand). Nothing is changed. */
export type ActivationPreview = {
  date: string | null;
  today: string;
  active_date: string | null;
  set_at: string | null;
  cleanup_at: string | null;
  cleanup_count: number | null;
  drafts: Tally;
  sent: Tally;
  paid: Tally;
  voided: number;
  already_archived: number;
  mixed: number;
  kept_active: number;
  uninvoiced_before: number;
  to_generate: number;
  payments: number;
  tips: number;
};

/** The saved start date with the current historical figures. Owners and managers. */
export const getInvoicingStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<ActivationPreview> => {
    const sb = context.supabase as any;
    const { data: current, error: ce } = await sb.rpc("invoicing_activation_date");
    if (ce) throw new Error(ce.message);
    const { data, error } = await sb.rpc("preview_invoicing_activation", { _date: (current as string | null) ?? null });
    if (error) throw new Error(error.message);
    return data as ActivationPreview;
  });

/** Review figures for a start date being considered. Reads only. */
export const previewInvoicingActivation = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ date: z.string().regex(DATE) }).parse(input))
  .handler(async ({ data, context }): Promise<ActivationPreview> => {
    const { data: out, error } = await (context.supabase as any).rpc("preview_invoicing_activation", { _date: data.date });
    if (error) throw new Error(error.message);
    return out as ActivationPreview;
  });

/** Owner only. Flags earlier invoices as historical; archives nothing and contacts nobody. Null clears the date. */
export const setInvoicingActivationDate = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ date: z.string().regex(DATE).nullable() }).parse(input))
  .handler(async ({ data, context }) => {
    const { data: out, error } = await (context.supabase as any).rpc("set_invoicing_activation_date", { _date: data.date });
    if (error) throw new Error(error.message);
    return out as { date: string | null; flagged: number; created: number };
  });

/** Every historical invoice with its lines and payments, for the backup file saved before the clean-up. */
export const getHistoricalBackup = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data: isOwner } = await context.supabase.rpc("is_owner" as never);
    if (!isOwner) throw new Error("Only an owner can download the invoice backup.");
    const sb = context.supabase as any;
    const rows: any[] = [];
    for (let from = 0; ; from += 500) {
      const { data: page, error } = await sb.from("invoices")
        .select("id, number, status, subject, issue_date, due_date, sent_at, paid_at, archived_at, total_cents, paid_cents, balance_cents, bundle_month, created_at, client:clients(first_name, last_name), property:client_properties(label), lines:invoice_line_items(description, service_date, line_total_cents), payments(amount_cents, tip_cents, status, method, provider, received_date)")
        .eq("is_historical", true)
        .order("issue_date").order("id").range(from, from + 499);
      if (error) throw new Error(error.message);
      rows.push(...(page ?? []));
      if ((page ?? []).length < 500) break;
    }
    const usd = (c: number | null | undefined) => ((c ?? 0) / 100).toFixed(2);
    return rows.map((r) => ({
      invoice_number: r.number,
      status: r.status,
      archived: r.archived_at ? "yes" : "no",
      client: [r.client?.first_name, r.client?.last_name].filter(Boolean).join(" "),
      property: r.property?.label ?? "",
      subject: r.subject ?? "",
      issue_date: r.issue_date ?? "",
      due_date: r.due_date ?? "",
      sent: r.sent_at ?? "",
      paid: r.paid_at ?? "",
      month_end_invoice: r.bundle_month ? String(r.bundle_month).slice(0, 7) : "",
      total: usd(r.total_cents),
      amount_paid: usd(r.paid_cents),
      balance: usd(r.balance_cents),
      cleanings: (r.lines ?? []).length,
      lines: ((r.lines ?? []) as any[])
        .map((l) => `${l.service_date ?? ""} ${l.description} $${usd(l.line_total_cents)}`.trim()).join(" | "),
      payments: ((r.payments ?? []) as any[])
        .map((p) => `${p.received_date ?? ""} ${paymentMethodLabel(p.method, p.provider)} $${usd(p.amount_cents)}${p.tip_cents ? ` + tip $${usd(p.tip_cents)}` : ""} (${p.status})`.trim()).join(" | "),
      created: r.created_at ?? "",
    }));
  });

/** Owner only, after the review and the backup: archive the unsent, unpaid historical drafts. Restorable. */
export const archiveHistoricalDrafts = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ expected_count: z.number().int().min(0) }).parse(input))
  .handler(async ({ data, context }) => {
    const { data: out, error } = await (context.supabase as any).rpc("archive_historical_drafts", { _expected_count: data.expected_count });
    if (error) throw new Error(error.message);
    return out as { count: number; cents: number };
  });
