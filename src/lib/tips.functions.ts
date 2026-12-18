import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { Database } from "@/integrations/supabase/types";
import type { SupabaseClient } from "@supabase/supabase-js";
import { payrollWeekStart } from "./tip-payroll";

export type TipStatus = "needs_review" | "pending_payroll" | "paid";

export type TipRow = {
  id: string;
  payment_id: string | null;
  amount_cents: number;
  created_at: string;
  source: string;
  note: string | null;
  employee_id: string | null;
  employee_name: string | null;
  invoice_number: string | null;
  job_id: string | null;
  job_start: string | null;
  client_id: string | null;
  client_name: string | null;
  clean_date: string | null;
  received_date: string | null;
  paid: boolean;
  paid_out_date: string | null;
  employee_released: boolean;
  distribution_status: TipStatus;
  property_name: string | null;
  payment_method: string | null;
  total_tip_cents: number | null;
  eligible_employee_ids: string[];
  payroll_period_start: string | null;
};

const tipSelect =
  "id, payment_id, amount_cents, created_at, source, note, employee_id, job_id, employee:profiles!tips_employee_id_fkey(full_name), invoice:invoices(number), job:jobs(scheduled_start, client:clients(first_name, last_name)), client_id, clean_date, received_date, paid, paid_out_date, client:clients(first_name, last_name), employee_released, distribution_status, property_name, payment_method, total_tip_cents, eligible_employee_ids, payroll_period_start";

type TipQueryRow = Omit<
  TipRow,
  "employee_name" | "invoice_number" | "job_start" | "client_name" | "distribution_status"
> & {
  distribution_status: string | null;
  employee: { full_name: string | null } | null;
  invoice: { number: string | null } | null;
  job: {
    scheduled_start: string | null;
    client: { first_name: string | null; last_name: string | null } | null;
  } | null;
  client: { first_name: string | null; last_name: string | null } | null;
};

function mapTip(raw: unknown): TipRow {
  const r = raw as TipQueryRow;
  return {
    id: r.id,
    payment_id: r.payment_id ?? null,
    amount_cents: r.amount_cents,
    created_at: r.created_at,
    source: r.source,
    note: r.note,
    employee_id: r.employee_id,
    employee_name: r.employee?.full_name ?? null,
    invoice_number: r.invoice?.number ?? null,
    job_id: r.job_id,
    job_start: r.job?.scheduled_start ?? null,
    client_id: r.client_id ?? null,
    client_name: (() => {
      const c = r.client ?? r.job?.client;
      return c ? `${c.first_name ?? ""} ${c.last_name ?? ""}`.trim() : null;
    })(),
    clean_date: r.clean_date ?? null,
    received_date: r.received_date ?? null,
    paid: !!r.paid,
    paid_out_date: r.paid_out_date ?? null,
    employee_released: !!r.employee_released,
    distribution_status: (r.distribution_status ??
      (r.paid ? "paid" : "pending_payroll")) as TipStatus,
    property_name: r.property_name ?? null,
    payment_method: r.payment_method ?? null,
    total_tip_cents: r.total_tip_cents ?? null,
    eligible_employee_ids: r.eligible_employee_ids ?? [],
    payroll_period_start: r.payroll_period_start ?? null,
  };
}

async function assertManager(supabase: SupabaseClient<Database>) {
  const { data: ok, error } = await supabase.rpc("has_financial_access");
  if (error) throw new Error(error.message);
  if (!ok) throw new Error("Only owners and people with financial access can manage tips");
}

function todayPacific(): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** Managers see every tip; the database limits employees to their own released rows. */
export const listTips = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ from: z.string(), to: z.string() }).parse(input))
  .handler(async ({ data, context }): Promise<TipRow[]> => {
    const { data: rows, error } = await context.supabase
      .from("tips")
      .select(tipSelect)
      .gte("received_date", data.from.slice(0, 10))
      .lt("received_date", data.to.slice(0, 10))
      .order("received_date", { ascending: false })
      .order("created_at", { ascending: false });
    if (error) throw new Error(error.message);
    return (rows ?? []).map(mapTip);
  });

/** Admin-only weekly payroll source; employees cannot use the month query to retrieve unreleased rows. */
export const listTipPayroll = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ week_start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).parse(input),
  )
  .handler(async ({ data, context }): Promise<TipRow[]> => {
    await assertManager(context.supabase);
    const weekStart = payrollWeekStart(data.week_start);
    const { data: rows, error } = await context.supabase
      .from("tips")
      .select(tipSelect)
      .eq("payroll_period_start", weekStart)
      .order("received_date", { ascending: true })
      .order("created_at", { ascending: true });
    if (error) throw new Error(error.message);
    return (rows ?? []).map(mapTip);
  });

/** Release one payment allocation to its cleaner's My Tips page. No notice is sent. */
export const releaseTip = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    await assertManager(context.supabase);
    const { data: rows, error } = await context.supabase
      .from("tips")
      .update({
        employee_released: true,
        released_at: new Date().toISOString(),
        released_by: context.userId,
      })
      .eq("id", data.id)
      .neq("source", "manual")
      .select("id");
    if (error) throw new Error(error.message);
    if (!rows?.length) throw new Error("Payment tip not found or not allowed");
    return { ok: true };
  });

export const assignTip = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ id: z.string().uuid(), employee_id: z.string().uuid() }).parse(input),
  )
  .handler(async ({ data, context }) => {
    await assertManager(context.supabase);
    const { data: rows, error } = await context.supabase
      .from("tips")
      .update({ employee_id: data.employee_id, note: null })
      .eq("id", data.id)
      .select("id");
    if (error) throw new Error(error.message);
    if (!rows?.length) throw new Error("Tip not found or not allowed");
    return { ok: true };
  });

/** Hand-entered cash tips preserve the existing immediate My Tips visibility. */
export const addManualTip = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        amount_cents: z.number().int().positive(),
        employee_ids: z.array(z.string().uuid()).min(1),
        note: z.string().max(300).optional(),
        client_id: z.string().uuid().optional(),
        property_name: z.string().trim().max(200).optional(),
        clean_date: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional(),
        received_date: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional(),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    await assertManager(context.supabase);
    const { data: prof } = await context.supabase
      .from("profiles")
      .select("tenant_id")
      .eq("id", context.userId)
      .maybeSingle();
    if (!prof?.tenant_id) throw new Error("No workspace");
    const receivedDate = data.received_date ?? todayPacific();
    const n = data.employee_ids.length;
    const share = Math.floor(data.amount_cents / n);
    const rem = data.amount_cents - share * n;
    const rows = data.employee_ids.map((employeeId, i) => ({
      tenant_id: prof.tenant_id,
      employee_id: employeeId,
      amount_cents: share + (i < rem ? 1 : 0),
      total_tip_cents: data.amount_cents,
      eligible_employee_ids: data.employee_ids,
      source: "manual",
      payment_method: "cash",
      employee_released: true,
      distribution_status: "pending_payroll",
      note: data.note ?? null,
      client_id: data.client_id ?? null,
      property_name: data.property_name || null,
      clean_date: data.clean_date ?? null,
      received_date: receivedDate,
      payroll_period_start: payrollWeekStart(receivedDate),
    }));
    const { error } = await context.supabase.from("tips").insert(rows);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const updateTip = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        amount_cents: z.number().int().positive(),
        employee_id: z.string().uuid().nullable(),
        client_id: z.string().uuid().nullable(),
        property_name: z.string().trim().max(200).nullable().optional(),
        clean_date: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .nullable(),
        received_date: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional(),
        note: z.string().max(300).nullable(),
        distribution_status: z.enum(["needs_review", "pending_payroll", "paid"]).optional(),
        paid_out_date: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .nullable()
          .optional(),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    await assertManager(context.supabase);
    const { id, ...patch } = data;
    const { data: rows, error } = await context.supabase
      .from("tips")
      .update(patch)
      .eq("id", id)
      .select("id");
    if (error) throw new Error(error.message);
    if (!rows?.length) throw new Error("Tip not found or not allowed");
    return { ok: true };
  });

export const setTipStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        status: z.enum(["needs_review", "pending_payroll", "paid"]),
        paid_out_date: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .nullable()
          .optional(),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    await assertManager(context.supabase);
    const paidOut = data.status === "paid" ? (data.paid_out_date ?? todayPacific()) : null;
    const { data: rows, error } = await context.supabase
      .from("tips")
      .update({ distribution_status: data.status, paid_out_date: paidOut })
      .eq("id", data.id)
      .select("id");
    if (error) throw new Error(error.message);
    if (!rows?.length) throw new Error("Tip not found or not allowed");
    return { ok: true };
  });

/** Correct a whole payment distribution, including a customer-designated recipient. */
export const correctTipAllocations = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        payment_id: z.string().uuid(),
        employee_ids: z.array(z.string().uuid()).min(1).max(100),
        amount_cents: z.array(z.number().int().nonnegative()).min(1).max(100),
        note: z.string().trim().max(300).optional(),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    await assertManager(context.supabase);
    const { data: count, error } = await context.supabase.rpc("admin_set_tip_allocations", {
      _payment_id: data.payment_id,
      _employee_ids: data.employee_ids,
      _amount_cents: data.amount_cents,
      _admin_note: data.note,
    });
    if (error) throw new Error(error.message);
    return { ok: true, count: count as number };
  });

export const canManageTips = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data } = await context.supabase.rpc("has_financial_access");
    return { isManager: !!data };
  });

/** Kept for existing callers; status remains the primary representation. */
export const setTipPaid = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        paid: z.boolean(),
        paid_out_date: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .nullable(),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    await assertManager(context.supabase);
    const { data: rows, error } = await context.supabase
      .from("tips")
      .update({
        paid: data.paid,
        distribution_status: data.paid ? "paid" : "pending_payroll",
        paid_out_date: data.paid ? (data.paid_out_date ?? todayPacific()) : null,
      })
      .eq("id", data.id)
      .select("id");
    if (error) throw new Error(error.message);
    if (!rows?.length) throw new Error("Tip not found or not allowed");
    return { ok: true };
  });

/** Mark selected allocations paid after payroll; never connects to or updates QuickBooks. */
export const setTipsPaid = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        ids: z.array(z.string().uuid()).min(1).max(500),
        paid_out_date: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional(),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    await assertManager(context.supabase);
    const uniqueIds = [...new Set(data.ids)];
    const { data: existing, error: findError } = await context.supabase
      .from("tips")
      .select("id")
      .in("id", uniqueIds);
    if (findError) throw new Error(findError.message);
    if ((existing?.length ?? 0) !== uniqueIds.length)
      throw new Error("Some tips were not found or not allowed");
    const { data: rows, error } = await context.supabase
      .from("tips")
      .update({
        distribution_status: "paid",
        paid: true,
        paid_out_date: data.paid_out_date ?? todayPacific(),
      })
      .in("id", uniqueIds)
      .select("id");
    if (error) throw new Error(error.message);
    if ((rows?.length ?? 0) !== uniqueIds.length)
      throw new Error("Some tips could not be marked paid");
    return { ok: true, count: rows.length };
  });
