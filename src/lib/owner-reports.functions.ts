import { createServerFn } from "@tanstack/react-start";
import { requirePayrollAccess } from "@/lib/finance-access.server";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { addDaysKey, microsOf, mondayOf, payrollEntry, HOUR_US } from "./payroll-week";

const rangeSchema = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

export type TransactionRow = {
  kind: "invoice" | "payment";
  occurred_on: string;
  client_id: string | null;
  client_name: string | null;
  invoice_id: string | null;
  invoice_number: string | null;
  job_id: string | null;
  method: string | null;
  amount_cents: number;
  status: string | null;
};

export const reportTransactions = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => rangeSchema.parse(input))
  .handler(async ({ data, context }): Promise<TransactionRow[]> => {
    const { data: rows, error } = await (context.supabase as any).rpc("report_transactions", {
      _from: data.from, _to: data.to,
    });
    if (error) throw new Error(error.message);
    return (rows ?? []).map((r: any) => ({ ...r, amount_cents: Number(r.amount_cents) }));
  });

export type InvoiceReportRow = {
  id: string;
  number: string | null;
  client_id: string | null;
  client_name: string | null;
  client_email: string | null;
  client_phone: string | null;
  billing_address: string | null;
  status: string;
  subtotal_cents: number;
  total_cents: number;
  paid_cents: number;
  issue_date: string | null;
  due_date: string | null;
  sent_at: string | null;
  paid_at: string | null;
  job_id: string | null;
};

export const reportInvoices = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => rangeSchema.parse(input))
  .handler(async ({ data, context }): Promise<InvoiceReportRow[]> => {
    const { data: rows, error } = await (context.supabase as any).rpc("report_invoices", {
      _from: data.from, _to: data.to,
    });
    if (error) throw new Error(error.message);
    return (rows ?? []).map((r: any) => ({
      ...r,
      subtotal_cents: Number(r.subtotal_cents),
      total_cents: Number(r.total_cents),
      paid_cents: Number(r.paid_cents),
    }));
  });

export type ClientBalanceRow = {
  client_id: string;
  client_name: string;
  email: string | null;
  phone: string | null;
  invoiced_cents: number;
  paid_cents: number;
  balance_cents: number;
  late_balance_cents: number;
  invoice_count: number;
  last_invoice_date: string | null;
  last_paid_at: string | null;
  avg_payment_days: number;
};

export const reportClientBalances = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<ClientBalanceRow[]> => {
    const { data: rows, error } = await (context.supabase as any).rpc("report_client_balances");
    if (error) throw new Error(error.message);
    return (rows ?? []).map((r: any) => ({
      ...r,
      invoiced_cents: Number(r.invoiced_cents),
      paid_cents: Number(r.paid_cents),
      balance_cents: Number(r.balance_cents),
      late_balance_cents: Number(r.late_balance_cents),
      invoice_count: Number(r.invoice_count),
      avg_payment_days: Number(r.avg_payment_days),
    }));
  });

export type ClientDirectoryRow = {
  client_id: string;
  first_name: string | null;
  last_name: string | null;
  client_name: string;
  email: string | null;
  phone: string | null;
  billing_address: string | null;
  service_address: string | null;
  is_active: boolean | null;
  is_airbnb_host: boolean | null;
  created_at: string;
  properties: { id: string; label: string | null; address: string | null; is_primary: boolean }[];
  jobs_count: number;
  last_job_at: string | null;
  lifetime_revenue_cents: number;
  has_sop: boolean;
};

export const reportClientDirectory = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<ClientDirectoryRow[]> => {
    const { data: rows, error } = await (context.supabase as any).rpc("report_client_directory");
    if (error) throw new Error(error.message);
    return (rows ?? []).map((r: any) => ({
      ...r,
      properties: r.properties ?? [],
      jobs_count: Number(r.jobs_count),
      lifetime_revenue_cents: Number(r.lifetime_revenue_cents),
    }));
  });

export type TimesheetRow = {
  entry_id: string;
  user_id: string | null;
  full_name: string | null;
  work_date: string;
  started_at: string;
  ended_at: string | null;
  hours: number;
  job_id: string | null;
  job_label: string | null;
  note: string | null;
};

export type SalesSummaryRow = {
  day: string;
  sales_cents: number;
  labor_cost_cents: number;
  labor_hours: number;
  labor_pct_of_sales: number;
  jobs_completed_count: number;
};

export const reportSalesSummary = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => rangeSchema.parse(input))
  .handler(async ({ data, context }): Promise<SalesSummaryRow[]> => {
    const { data: rows, error } = await (context.supabase as any).rpc("get_sales_summary", {
      _from: data.from, _to: data.to,
    });
    if (error) throw new Error(error.message);
    return (rows ?? []).map((r: any) => ({
      day: r.day,
      sales_cents: Number(r.sales_cents),
      labor_cost_cents: Number(r.labor_cost_cents),
      labor_hours: Number(r.labor_hours),
      labor_pct_of_sales: Number(r.labor_pct_of_sales),
      jobs_completed_count: Number(r.jobs_completed_count),
    }));
  });

export const reportTimesheets = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => rangeSchema.parse(input))
  .handler(async ({ data, context }): Promise<TimesheetRow[]> => {
    const { data: rows, error } = await (context.supabase as any).rpc("report_timesheets", {
      _from: data.from, _to: data.to,
    });
    if (error) throw new Error(error.message);
    return (rows ?? []).map((r: any) => ({ ...r, hours: Number(r.hours) }));
  });

export type CommunicationRow = {
  sent_on: string | null;
  client_id: string | null;
  client_name: string | null;
  channel: string;
  direction: string;
  subject: string | null;
  status: string | null;
};

export const reportCommunications = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => rangeSchema.parse(input))
  .handler(async ({ data, context }): Promise<CommunicationRow[]> => {
    const { data: rows, error } = await (context.supabase as any).rpc("report_client_communications", {
      _from: data.from, _to: data.to,
    });
    if (error) throw new Error(error.message);
    return (rows ?? []) as CommunicationRow[];
  });

export type ClientAccount = {
  client: {
    id: string;
    name: string;
    service_address: string | null;
    is_active: boolean | null;
    is_airbnb_host: boolean | null;
    created_at: string;
    email: string | null;
    phone: string | null;
    billing_address: string | null;
    cpni_visible: boolean;
  };
  sop: string | null;
  specs: Record<string, any> | null;
  properties: { id: string; label: string | null; address: string | null; notes: string | null; is_primary: boolean }[];
  notes: { id: string; note: string; created_at: string }[];
  jobs: {
    id: string; status: string; scheduled_start: string; scheduled_end: string | null;
    actual_start: string | null; actual_end: string | null;
    service_name: string | null; price_cents: number | null; crew: string;
  }[];
  invoices: {
    id: string; number: string | null; status: string; total_cents: number;
    issue_date: string | null; due_date: string | null; paid_at: string | null;
  }[];
  payments: {
    id: string; provider: string; amount_cents: number; status: string;
    processed_at: string | null; note: string | null; invoice_number: string | null;
  }[];
  communications: { at: string; channel: string; direction: string; subject: string | null; status: string | null }[];
  totals: { invoiced_cents: number; paid_cents: number; outstanding_cents: number; jobs_count: number };
};

export const reportClientAccount = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ client_id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }): Promise<ClientAccount> => {
    const { data: row, error } = await (context.supabase as any).rpc("report_client_account", {
      _client_id: data.client_id,
    });
    if (error) throw new Error(error.message);
    return row as ClientAccount;
  });

export type PayrollWeek = { week_start: string; week_end: string; exact_hours: number; regular_hours: number; overtime_hours: number; gross_cents: number };
export type PayrollRow = {
  employee_id: string;
  full_name: string;
  /** Exact unrounded hours across the pay weeks covered. */
  hours: number;
  /** QuickBooks hours: each week's regular and overtime time rounded up once to the next hundredth. */
  regular_hours: number;
  overtime_hours: number;
  payroll_hours: number;
  hourly_rate_cents: number | null;
  /** Expected QuickBooks gross = payroll hours × rate (overtime at 1.5×). */
  gross_cents: number;
  /** null = the viewer may not see tips. */
  tips_cents: number | null;
  period_from: string;
  period_to: string;
  weeks: PayrollWeek[];
};

/** Owner/manager-only wages for the whole Mon–Sun pay weeks the range touches, using the shared weekly payroll rule; tips separate. */
export const reportPayroll = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => rangeSchema.parse(input))
  .handler(async ({ data, context }): Promise<PayrollRow[]> => {
    const sb = context.supabase as any;
    await requirePayrollAccess(sb, context.userId);

    const periodFrom = mondayOf(data.from), periodTo = addDaysKey(mondayOf(data.to), 6);
    const { data: rows, error } = await sb.rpc("report_timesheets", { _from: periodFrom, _to: periodTo });
    if (error) throw new Error(error.message);
    // Exact microseconds per employee per pay week, straight from the adjusted paid segments.
    const weeks = new Map<string, Map<string, number>>();
    for (const r of rows ?? []) {
      if (!r.user_id || !r.started_at || !r.ended_at) continue;
      const perWeek = weeks.get(r.user_id) ?? new Map<string, number>();
      const key = mondayOf(r.work_date);
      perWeek.set(key, (perWeek.get(key) ?? 0) + Math.max(0, microsOf(r.ended_at) - microsOf(r.started_at)));
      weeks.set(r.user_id, perWeek);
    }

    const toEnd = new Date(new Date(periodTo + "T00:00:00Z").getTime() + 86400000).toISOString();
    // Tip amounts are financial information: without that access they are left out, never shown as $0.
    const { data: canFinance } = await sb.rpc("has_financial_access");
    const { data: tips } = !canFinance ? { data: [] as any[] } : await sb
      .from("tips")
      .select("employee_id, amount_cents")
      .gte("created_at", periodFrom + "T00:00:00Z")
      .lt("created_at", toEnd);
    const tipMap = new Map<string, number>();
    for (const t of tips ?? []) {
      if (!t.employee_id) continue;
      tipMap.set(t.employee_id, (tipMap.get(t.employee_id) ?? 0) + (t.amount_cents ?? 0));
    }

    const ids = [...new Set([...weeks.keys(), ...tipMap.keys()])];
    if (!ids.length) return [];
    const {data:tenant}=await context.supabase.rpc("current_tenant_id");
    if(!tenant) throw new Error("Business not found");
    const {supabaseAdmin}=await import("@/integrations/supabase/client.server");
    const { data: profs,error:rateError } = await supabaseAdmin.from("profiles").select("id, full_name, hourly_rate_cents").eq("tenant_id",tenant).in("id", ids);
    if(rateError)throw new Error(rateError.message);
    const pm = new Map<string, any>((profs ?? []).map((p: any) => [p.id, p]));
    return ids
      .map((id) => {
        const p = pm.get(id);
        const rate = p?.hourly_rate_cents ?? null;
        const list: PayrollWeek[] = [...(weeks.get(id) ?? [])].sort(([a], [b]) => a.localeCompare(b)).map(([week, us]) => {
          const e = payrollEntry(us, rate);
          return { week_start: week, week_end: addDaysKey(week, 6), exact_hours: e.exactUs / HOUR_US, regular_hours: e.regularHundredths / 100, overtime_hours: e.overtimeHundredths / 100, gross_cents: e.expectedCents ?? 0 };
        });
        const sum = (f: (w: PayrollWeek) => number) => list.reduce((t, w) => t + f(w), 0);
        const regular = Math.round(sum((w) => w.regular_hours) * 100) / 100, overtime = Math.round(sum((w) => w.overtime_hours) * 100) / 100;
        return {
          employee_id: id,
          full_name: p?.full_name ?? "Unknown",
          hours: sum((w) => w.exact_hours),
          regular_hours: regular,
          overtime_hours: overtime,
          payroll_hours: Math.round((regular + overtime) * 100) / 100,
          hourly_rate_cents: rate,
          gross_cents: sum((w) => w.gross_cents),
          tips_cents: canFinance ? tipMap.get(id) ?? 0 : null,
          period_from: periodFrom,
          period_to: periodTo,
          weeks: list,
        };
      })
      .sort((a, b) => a.full_name.localeCompare(b.full_name));
  });
