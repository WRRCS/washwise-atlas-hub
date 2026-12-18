import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { renderEmailForClientContext } from "@/lib/templates.functions";
import { clientContact } from "@/lib/privacy";
import { dueDateFrom } from "@/lib/payment-terms";
import { computeInvoiceTotals, calcCardSurcharge, lineTotalForPrice, totalsFromLineTotals, CARD_SURCHARGE_BP } from "@/lib/invoice-totals";
import { pacificToday, pacificDate, pacificMidnightIso, isMonthlyInProgress, isBillableServiceDate } from "@/lib/invoice-rules";
import { invoicePayUrl } from "@/lib/invoice-pay-link";
import { buildInvoiceEmailHtml, buildInvoiceEmailText, invoiceTemplateVars, renderIntro, type InvoiceEmailInput } from "@/lib/invoice-email";

export type InvoiceStatus = "draft" | "sent" | "paid" | "overdue" | "cancelled" | "void";

/** The business's card surcharge setting. It stays off until credit-only charging is verified. */
async function surchargeSetting(sb: any, tenantId: string | null | undefined): Promise<{ enabled: boolean; bp: number }> {
  if (!tenantId) return { enabled: false, bp: CARD_SURCHARGE_BP };
  const { data } = await sb.from("tenants").select("card_surcharge_enabled, card_surcharge_bp").eq("id", tenantId).maybeSingle();
  return { enabled: !!data?.card_surcharge_enabled, bp: (data?.card_surcharge_bp as number | undefined) ?? CARD_SURCHARGE_BP };
}

async function requireManager(context: { supabase: any }, what: string) {
  const { data: isMgr } = await context.supabase.rpc("has_financial_access" as never);
  if (!isMgr) throw new Error(`Only owners and people with financial access can ${what}.`);
}

// ============= List / Filter =============

const HISTORICAL_BLOCK = "This invoice is from before your invoicing start date, so it can't be sent. It is kept for your records only.";

/** The business's official invoicing start date (null while none is chosen). */
async function activationDate(sb: any): Promise<string | null> {
  const { data, error } = await sb.rpc("invoicing_activation_date");
  if (error) throw new Error(error.message);
  return (data as string | null) ?? null;
}

export const INVOICE_VIEWS = ["all", "draft", "sent", "not_due", "past_due", "paid", "void", "archived", "historical"] as const;
export type InvoiceView = (typeof INVOICE_VIEWS)[number];
const INVOICE_SORTS = ["client", "number", "issue_date", "due_date", "subject", "status", "total_cents", "balance_cents"] as const;
export const INVOICE_PAGE_SIZE = 50;

const LIST_COLUMNS =
  "id, number, status, subject, total_cents, paid_cents, balance_cents, surcharge_cents, payment_terms_days, currency, issue_date, due_date, sent_at, sent_method, paid_at, archived_at, is_historical, cleanings_count, bundle_month, job_id, client_id, client:clients(id, first_name, last_name, company_name, preferred_payment_method, pays_by_check), property:client_properties(label)";

export const listInvoices = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({
      view: z.enum(INVOICE_VIEWS).default("all"),
      client_id: z.string().uuid().optional(),
      from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      paid_from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      paid_to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      method: z.string().max(40).optional(),
      q: z.string().trim().max(80).optional(),
      sort: z.enum(INVOICE_SORTS).default("issue_date"),
      dir: z.enum(["asc", "desc"]).default("desc"),
      page: z.number().int().min(1).max(10000).default(1),
    }).parse(input ?? {}),
  )
  .handler(async ({ data, context }) => {
    const sb = context.supabase as any;
    const today = pacificToday();
    let q = sb.from("invoices").select(LIST_COLUMNS, { count: "exact" });

    if (data.view === "archived") q = q.not("archived_at", "is", null);
    else q = q.is("archived_at", null);
    // Invoices from before the official start date are reviewed on their own tab and left out of every other list.
    if (data.view !== "archived") q = q.eq("is_historical", data.view === "historical");
    if (data.view === "draft") q = q.eq("status", "draft");
    if (data.view === "sent") q = q.in("status", ["sent", "overdue"]);
    if (data.view === "not_due") q = q.in("status", ["sent", "overdue"]).or(`due_date.is.null,due_date.gte.${today}`);
    if (data.view === "past_due") q = q.in("status", ["sent", "overdue"]).lt("due_date", today);
    if (data.view === "paid") q = q.eq("status", "paid");
    if (data.view === "void") q = q.in("status", ["void", "cancelled"]);
    if (data.client_id) q = q.eq("client_id", data.client_id);
    if (data.from) q = q.gte("issue_date", data.from);
    if (data.to) q = q.lte("issue_date", data.to);
    // Paid dates are Pacific calendar days.
    if (data.paid_from) q = q.gte("paid_at", pacificMidnightIso(data.paid_from));
    if (data.paid_to) q = q.lt("paid_at", pacificMidnightIso(dueDateFrom(data.paid_to, 1)));

    if (data.method) {
      let pq = sb.from("payments").select("invoice_id").eq("status", "succeeded").limit(1000);
      pq = data.method === "card_online" ? pq.eq("provider", "card") : pq.eq("method", data.method);
      const { data: paid, error: pe } = await pq;
      if (pe) throw new Error(pe.message);
      const ids = Array.from(new Set(((paid ?? []) as { invoice_id: string }[]).map((r) => r.invoice_id)));
      if (!ids.length) return { rows: [], total: 0, page: 1, pageSize: INVOICE_PAGE_SIZE };
      q = q.in("id", ids);
    }

    if (data.q) {
      const term = data.q.replace(/[%,()*\\"]/g, " ").trim();
      if (term) {
        const { data: matches } = await sb.from("clients").select("id")
          .or(`first_name.ilike.%${term}%,last_name.ilike.%${term}%,company_name.ilike.%${term}%`).limit(200);
        const ids = ((matches ?? []) as { id: string }[]).map((c) => c.id);
        const parts = [`number.ilike.%${term}%`, `subject.ilike.%${term}%`];
        if (ids.length) parts.push(`client_id.in.(${ids.join(",")})`);
        q = q.or(parts.join(","));
      }
    }

    const ascending = data.dir === "asc";
    if (data.sort === "client") q = q.order("client(first_name)", { ascending }).order("client(last_name)", { ascending });
    else q = q.order(data.sort, { ascending, nullsFirst: false });
    q = q.order("created_at", { ascending: false }).order("id");

    const fromRow = (data.page - 1) * INVOICE_PAGE_SIZE;
    const { data: rows, error, count } = await q.range(fromRow, fromRow + INVOICE_PAGE_SIZE - 1);
    if (error) throw new Error(error.message);
    return { rows: (rows ?? []) as InvoiceListRow[], total: (count as number | null) ?? 0, page: data.page, pageSize: INVOICE_PAGE_SIZE };
  });

export type InvoiceListRow = {
  id: string; number: string; status: string; subject: string | null;
  total_cents: number; paid_cents: number; balance_cents: number; surcharge_cents: number; payment_terms_days: number | null; currency: string;
  issue_date: string | null; due_date: string | null; sent_at: string | null; sent_method: string | null;
  paid_at: string | null; archived_at: string | null; is_historical: boolean; cleanings_count: number | null; bundle_month: string | null;
  job_id: string | null; client_id: string;
  client: { id: string; first_name: string | null; last_name: string | null; company_name: string | null; preferred_payment_method: string | null; pays_by_check: boolean | null } | null;
  property: { label: string | null } | null;
};

export type InvoiceOverview = {
  today: string;
  past_due: { count: number; cents: number };
  not_due: { count: number; cents: number };
  draft: { count: number; cents: number };
  paid: { count: number; cents: number };
  issued_30: { count: number; cents: number };
  avg_days_residential: number | null;
  avg_days_commercial: number | null;
};

/** The figures in the cards at the top of the Invoices page, worked out in the database. */
export const getInvoiceOverview = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({
      paid_from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      paid_to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    }).parse(input),
  )
  .handler(async ({ data, context }): Promise<InvoiceOverview> => {
    const { data: out, error } = await (context.supabase as any).rpc("invoice_overview", { _paid_from: data.paid_from, _paid_to: data.paid_to });
    if (error) throw new Error(error.message);
    return out as InvoiceOverview;
  });

// ============= Detail =============

export const getInvoice = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const [{ data: inv, error }, { data: items, error: ie }] = await Promise.all([
      context.supabase
        .from("invoices")
        .select("id, number, status, subject, subtotal_cents, discount_cents, tax_rate_bp, tax_cents, surcharge_cents, total_cents, amount_cents, paid_cents, balance_cents, currency, issue_date, due_date, sent_at, sent_by, sent_method, paid_at, archived_at, is_historical, card_surcharge, allow_card, allow_venmo, cleanings_count, payment_terms_days, bundle_month, job_id, client_id, property_id, client_message, terms_text, tenant_id, client:clients(id, first_name, last_name, service_address, preferred_payment_method, preferred_delivery, pays_by_check), property:client_properties(id, label, address)")
        .eq("id", data.id)
        .maybeSingle(),
      context.supabase
        .from("invoice_line_items")
        .select("id, description, details, quantity, unit_price_cents, line_total_cents, service_date, sort_order, hours, hours_manual, job_id")
        .eq("invoice_id", data.id)
        .order("sort_order")
        .order("service_date"),
    ]);
    if (error) throw new Error(error.message);
    if (ie) throw new Error(ie.message);
    if (!inv) return null;
    // CPNI is merged in only for viewers allowed to see it.
    const contact = inv.client_id
      ? await clientContact(context.supabase, inv.client_id)
      : { email: null, phone: null, billing_address: null };
    const client = inv.client
      ? { ...(inv.client as { id: string; first_name: string | null; last_name: string | null; service_address: string | null }), email: contact.email, phone: contact.phone, billing_address: contact.billing_address }
      : null;
    let sentByName: string | null = null;
    if ((inv as any).sent_by) {
      const { data: who } = await context.supabase.from("profiles").select("full_name").eq("id", (inv as any).sent_by).maybeSingle();
      sentByName = (who?.full_name as string | null) ?? null;
    }
    const surcharge = await surchargeSetting(context.supabase, (inv as any).tenant_id);
    return { ...inv, client, line_items: items ?? [], sent_by_name: sentByName, surcharge_available: surcharge.enabled, surcharge_bp: surcharge.bp };
  });

// ============= Toggle card surcharge =============

export const setCardSurcharge = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ id: z.string().uuid(), enabled: z.boolean() }).parse(input),
  )
  .handler(async ({ data, context }) => {
    const { data: inv, error: ge } = await context.supabase
      .from("invoices")
      .select("subtotal_cents, discount_cents, tax_rate_bp, tenant_id, status")
      .eq("id", data.id)
      .maybeSingle();
    if (ge) throw new Error(ge.message);
    if (!inv) throw new Error("Invoice not found");
    if (inv.status !== "draft") throw new Error("The card surcharge can only be changed while the invoice is a draft.");
    const setting = await surchargeSetting(context.supabase, inv.tenant_id);
    if (data.enabled && !setting.enabled)
      throw new Error("The credit card surcharge is switched off until credit-only charging has been verified.");
    const taxable = Math.max(inv.subtotal_cents - (inv.discount_cents ?? 0), 0);
    const tax = Math.round((taxable * (inv.tax_rate_bp ?? 0)) / 10000);
    const surcharge = data.enabled ? calcCardSurcharge(inv.subtotal_cents, setting.bp) : 0;
    const total = taxable + tax + surcharge;
    const { error } = await context.supabase
      .from("invoices")
      .update({
        card_surcharge: data.enabled,
        surcharge_cents: surcharge,
        total_cents: total,
        amount_cents: total,
      })
      .eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true, surcharge_cents: surcharge, total_cents: total };
  });

/** Show or hide the card / Venmo payment options for one invoice (e.g. check-paying clients). */
export const setInvoicePaymentOptions = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ id: z.string().uuid(), allow_card: z.boolean().optional(), allow_venmo: z.boolean().optional() }).parse(input),
  )
  .handler(async ({ data, context }) => {
    const patch: Record<string, boolean> = {};
    if (data.allow_card !== undefined) patch.allow_card = data.allow_card;
    if (data.allow_venmo !== undefined) patch.allow_venmo = data.allow_venmo;
    const { error } = await (context.supabase as any).from("invoices").update(patch).eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

// ============= Send =============

// ============= Compose invoice email =============

/**
 * Builds the exact email a client receives for an invoice. Shared by the
 * review preview and the real send so what staff approve is what goes out.
 */
async function composeInvoiceEmail(supabase: any, invoiceId: string, toEmail?: string | null) {
    const { data: inv, error: ge } = await supabase
      .from("invoices")
      .select("id, tenant_id, client_id, property_id, number, currency, issue_date, due_date, subtotal_cents, discount_cents, tax_cents, surcharge_cents, total_cents, allow_card, allow_venmo, client_message, terms_text, client:clients(first_name, last_name, company_name, pays_by_check), property:client_properties(label, address, property_type)")
      .eq("id", invoiceId).maybeSingle();
    if (ge) throw new Error(ge.message);
    if (!inv) throw new Error("Invoice not found");

    const { data: items, error: ie } = await supabase
      .from("invoice_line_items")
      .select("description, details, quantity, hours, unit_price_cents, line_total_cents, service_date")
      .eq("invoice_id", inv.id)
      .order("sort_order")
      .order("service_date");
    if (ie) throw new Error(ie.message);

    // Build Venmo pay link if the tenant has Venmo configured.
    let venmoLink = "";
    try {
      const { data: venmoRow } = await supabase
        .from("integrations")
        .select("is_connected, settings")
        .eq("tenant_id", inv.tenant_id).eq("provider", "venmo").maybeSingle();
      const vs = (venmoRow?.settings as { handle?: string; test_mode?: boolean } | null) ?? {};
      if ((inv as any).allow_venmo !== false && venmoRow?.is_connected && vs.handle) {
        const handle = vs.handle.replace(/^@/, "");
        // Venmo payers pay the invoice without the card processing fee.
        const amount = (Math.max((inv.total_cents ?? 0) - (inv.surcharge_cents ?? 0), 0) / 100).toFixed(2);
        const note = vs.test_mode ? `[TEST] Invoice ${inv.number ?? ""}` : `Invoice ${inv.number ?? ""}`;
        const params = new URLSearchParams({ txn: "pay", amount, note: note.trim() });
        venmoLink = `https://venmo.com/${encodeURIComponent(handle)}?${params.toString()}`;
      }
    } catch { /* non-fatal */ }

    // Card-payment link: the app's own public pay page for this invoice.
    const { getAppOrigin } = await import("@/lib/app-url.server");
    const { data: tokenRow } = await (supabase as any).from("invoices").select("pay_token").eq("id", inv.id).maybeSingle();
    const payLink = invoicePayUrl(getAppOrigin(), inv.id, (tokenRow?.pay_token as string | undefined) ?? null);

    // Recipient: the address typed in the Send box, else the client's saved email.
    let to = toEmail ?? null;
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    if (!to && inv.client_id) {
      const { data: cl } = await supabaseAdmin
        .from("clients").select("email, billing_email").eq("id", inv.client_id).eq("tenant_id", inv.tenant_id).maybeSingle();
      to = ((cl as any)?.billing_email as string | null) || ((cl as any)?.email as string | null) || null;
    }

    const { data: biz } = await (supabaseAdmin as any)
      .from("tenants")
      .select("name, legal_name, business_email, business_phone, address, invoice_footer, primary_color")
      .eq("id", inv.tenant_id).maybeSingle();

    const c = inv.client as { first_name?: string | null; last_name?: string | null; company_name?: string | null; pays_by_check?: boolean | null } | null;
    const pr = inv.property as { label?: string | null; address?: string | null; property_type?: string | null } | null;
    const emailInput: InvoiceEmailInput = {
      invoiceNumber: inv.number ?? "",
      issueDate: inv.issue_date ?? null,
      dueDate: inv.due_date ?? null,
      currency: inv.currency ?? "usd",
      subtotalCents: inv.subtotal_cents ?? 0,
      discountCents: inv.discount_cents ?? 0,
      taxCents: inv.tax_cents ?? 0,
      surchargeCents: inv.surcharge_cents ?? 0,
      totalCents: inv.total_cents ?? 0,
      lines: (items ?? []).map((l: any) => ({
        description: l.description ?? "",
        details: (l as any).details ?? null,
        quantity: l.quantity == null ? null : Number(l.quantity),
        hours: (l as any).hours == null ? null : Number((l as any).hours),
        unitPriceCents: l.unit_price_cents ?? 0,
        lineTotalCents: l.line_total_cents ?? 0,
        serviceDate: l.service_date ?? null,
      })),
      client: {
        firstName: c?.first_name ?? null,
        lastName: c?.last_name ?? null,
        companyName: c?.company_name ?? null,
        paysByCheck: !!c?.pays_by_check,
      },
      property: pr ? { label: pr.label ?? null, address: pr.address ?? null, propertyType: pr.property_type ?? null } : null,
      clientMessage: (inv as any).client_message ?? null,
      termsText: (inv as any).terms_text ?? null,
      payLink,
      allowCard: (inv as any).allow_card !== false,
      venmoLink: venmoLink || null,
      business: {
        name: "Wash Rinse Repeat Cleaning",
        legalName: biz?.legal_name ?? null,
        phone: biz?.business_phone ?? null,
        email: biz?.business_email ?? null,
        address: biz?.address ?? null,
        footer: biz?.invoice_footer ?? null,
        color: biz?.primary_color ?? null,
      },
    };

    // The personal note at the top is the "Invoice sent" wording on the Templates page.
    const vars = invoiceTemplateVars(emailInput);
    const rendered = await renderEmailForClientContext({
      supabase: supabase,
      tenantId: inv.tenant_id,
      event: "invoice_sent",
      clientId: inv.client_id,
      vars,
    });
    const introHtml = renderIntro(rendered ? rendered.body_html : null, vars);
    const subject = rendered?.subject?.replace(/\{\{\s*\w+\s*\}\}/g, "").trim() ||
      `Invoice ${inv.number ?? ""} from Wash Rinse Repeat Cleaning`.replace("  ", " ");
    const html = buildInvoiceEmailHtml(emailInput, introHtml);
    const text = buildInvoiceEmailText(emailInput, introHtml);

    return {
      invoiceId: inv.id as string,
      to: to as string | null,
      subject: subject.replace(/&amp;/g, "&").replace(/&#39;/g, "'").replace(/&quot;/g, '"'),
      html,
      text,
    };
}

/** Preview the client email for an invoice without sending anything. */
export const previewInvoiceEmail = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ id: z.string().uuid(), to_email: z.string().trim().max(255).optional() }).parse(input),
  )
  .handler(async ({ data, context }) => {
    const { data: isMgr } = await context.supabase.rpc("has_financial_access" as never);
    if (!isMgr) throw new Error("Only owners and people with financial access can preview invoice emails.");
    const to = data.to_email && z.string().email().safeParse(data.to_email).success ? data.to_email : null;
    const email = await composeInvoiceEmail(context.supabase, data.id, to);
    return { to: email.to, subject: email.subject, html: email.html };
  });

export const sendInvoice = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ id: z.string().uuid(), to_email: z.string().trim().email().max(255).optional() }).parse(input),
  )
  .handler(async ({ data, context }) => {
    const { data: isMgr } = await context.supabase.rpc("has_financial_access" as never);
    if (!isMgr) throw new Error("Only owners and people with financial access can send invoices.");
    const { to, subject, html, text, invoiceId } = await composeInvoiceEmail(context.supabase, data.id, data.to_email);
    if (!to) throw new Error("Enter an email address to send this invoice to.");
    // Invoices go only to an address saved on the invoice's client (main or secondary email).
    {
      const { data: invRow } = await (context.supabase as any).from("invoices").select("client_id, tenant_id, archived_at, status, is_historical").eq("id", data.id).maybeSingle();
      if (!invRow?.client_id) throw new Error("Add a client to this invoice before sending it.");
      if (invRow.is_historical) throw new Error(HISTORICAL_BLOCK);
      if (invRow.archived_at) throw new Error("This draft is archived. Restore it before sending.");
      if (invRow.status === "paid" || invRow.status === "void" || invRow.status === "cancelled")
        throw new Error("A paid or voided invoice can't be sent again.");
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { data: cl } = await (supabaseAdmin as any)
        .from("clients").select("email, secondary_email, billing_email").eq("id", invRow.client_id).eq("tenant_id", invRow.tenant_id).maybeSingle();
      const allowed = [cl?.email, cl?.secondary_email, cl?.billing_email].filter(Boolean).map((e: string) => e.trim().toLowerCase());
      if (!allowed.includes(to.trim().toLowerCase()))
        throw new Error("Invoices can only be sent to an email saved on the client (main, second or billing). Update the client first to use a different address.");
    }

    // Real mail outside Practice Mode; a saved preview inside it.
  const { sendEmailOrPreview: sendLovableEmail } = await import("@/lib/practice.server");
    const result: any = await sendLovableEmail(
      {
        to,
        from: "Wash Rinse Repeat Cleaning <info@washrinserepeatcleaning.com>",
        sender_domain: "notify.washrinserepeatcleaning.com",
        subject,
        html,
        text,
        purpose: "transactional",
        idempotency_key: `invoice-sent-${invoiceId}-${Date.now()}`,
        label: "invoice_sent",
      },
      { apiKey: process.env["LOVABLE_API_KEY"]!, sendUrl: process.env["LOVABLE_SEND_URL"] },
    );
    if (result && result.sent === false) {
      throw new Error("That email address has unsubscribed or bounced before, so the invoice wasn't emailed.");
    }

    const { error } = await context.supabase
      .from("invoices")
      .update({ status: "sent", sent_at: new Date().toISOString(), sent_by: context.userId, sent_method: "email" } as never)
      .eq("id", data.id);
    if (error) throw new Error(error.message);

    return { ok: true, to };
  });

// ============= Delete =============

/** Permanently delete a draft invoice and its lines. Owners/managers only. */
export const deleteInvoice = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const { data: isMgr } = await context.supabase.rpc("has_financial_access" as never);
    if (!isMgr) throw new Error("Only owners and people with financial access can delete invoices.");
    const { data: inv } = await context.supabase.from("invoices").select("id, status, paid_cents").eq("id", data.id).maybeSingle();
    if (!inv) throw new Error("Invoice not found");
    if (inv.status !== "draft" || ((inv as any).paid_cents ?? 0) > 0)
      throw new Error("Only a draft can be deleted. Void a sent invoice instead so its history is kept.");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    await supabaseAdmin.from("invoice_line_items").delete().eq("invoice_id", data.id);
    const { error } = await supabaseAdmin.from("invoices").delete().eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

// ============= Un-send =============

/** Pull a sent invoice back: it returns to draft and disappears from the client portal. */
export const unsendInvoice = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const { data: inv, error: ge } = await context.supabase
      .from("invoices")
      .select("id, status")
      .eq("id", data.id)
      .maybeSingle();
    if (ge) throw new Error(ge.message);
    if (!inv) throw new Error("Invoice not found");
    if (inv.status !== "sent" && inv.status !== "overdue")
      throw new Error("Only a sent invoice can be un-sent");

    const { error } = await context.supabase
      .from("invoices")
      .update({ status: "draft", sent_at: null, sent_by: null, sent_method: null } as never)
      .eq("id", data.id);
    if (error) throw new Error(error.message);

    // Stop any invoice email that hasn't gone out yet.
    await context.supabase
      .from("notifications")
      .update({
        status: "failed",
        error: "Invoice un-sent by staff",
        recalled_at: new Date().toISOString(),
        recalled_by: context.userId,
      } as never)
      .eq("status", "pending")
      .eq("recipient_type", "client")
      .contains("payload", { invoice_id: data.id } as never);

    return { ok: true };
  });

// ============= Mark as sent / void =============

/**
 * Jobber-style "Mark as Sent": the draft becomes an outstanding invoice with an issue date and
 * due date, and NOTHING goes to the client — no email, text or phone notice, and no payment.
 */
export const markInvoiceSent = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({
      id: z.string().uuid(),
      issue_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      payment_terms_days: z.number().int().min(0).max(365).nullable(),
      due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
    }).parse(input),
  )
  .handler(async ({ data, context }) => {
    if (data.payment_terms_days == null && !data.due_date) throw new Error("Choose payment terms or a due date.");
    const { data: histRow } = await (context.supabase as any).from("invoices").select("is_historical").eq("id", data.id).maybeSingle();
    if (histRow?.is_historical) throw new Error(HISTORICAL_BLOCK);
    const { data: out, error } = await (context.supabase as any).rpc("mark_invoice_sent", {
      _invoice: data.id,
      _issue_date: data.issue_date,
      _terms_days: data.payment_terms_days ?? 0,
      _due_date: data.payment_terms_days == null ? data.due_date : null,
    });
    if (error) throw new Error(error.message);
    return out as { ok: true; issue_date: string; due_date: string };
  });

/** Void an unpaid invoice: it stays on record but is no longer owed. Nothing is sent. */
export const voidInvoice = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    await requireManager(context, "void invoices");
    const { data: inv } = await context.supabase.from("invoices").select("id, status, paid_cents").eq("id", data.id).maybeSingle();
    if (!inv) throw new Error("Invoice not found");
    if (inv.status === "paid" || ((inv as any).paid_cents ?? 0) > 0) throw new Error("An invoice with a payment on it can't be voided.");
    const { error } = await context.supabase
      .from("invoices")
      .update({ status: "void" })
      .eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

/** Pick the due date by hand on a draft; the terms then read "Custom due date". */
export const setInvoiceDueDate = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ id: z.string().uuid(), due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).parse(input),
  )
  .handler(async ({ data, context }) => {
    await requireManager(context, "change due dates");
    const { data: inv } = await context.supabase.from("invoices").select("id, status, issue_date").eq("id", data.id).maybeSingle();
    if (!inv) throw new Error("Invoice not found");
    if (inv.status !== "draft") throw new Error("The due date can only be changed while the invoice is a draft.");
    if (inv.issue_date && data.due_date < String(inv.issue_date).slice(0, 10)) throw new Error("The due date cannot be before the issue date.");
    const { error } = await context.supabase.from("invoices")
      .update({ due_date: data.due_date, payment_terms_days: null } as never).eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

// ============= Create similar invoice =============

/** A new draft with the same client, property, wording and lines. Dated today; never sent to anyone. */
export const createSimilarInvoice = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    await requireManager(context, "create invoices");
    const sb = context.supabase as any;
    const [{ data: src, error }, { data: lines, error: le }] = await Promise.all([
      sb.from("invoices")
        .select("tenant_id, client_id, property_id, subject, currency, discount_cents, tax_rate_bp, payment_terms_days, client_message, terms_text, allow_card, allow_venmo, card_surcharge")
        .eq("id", data.id).maybeSingle(),
      sb.from("invoice_line_items")
        .select("description, details, quantity, unit_price_cents, line_total_cents, hours, sort_order")
        .eq("invoice_id", data.id).order("sort_order").order("service_date"),
    ]);
    if (error) throw new Error(error.message);
    if (le) throw new Error(le.message);
    if (!src) throw new Error("Invoice not found");
    const copied = (lines ?? []) as { description: string; details: string | null; quantity: number; unit_price_cents: number; line_total_cents: number; hours: number | null; sort_order: number }[];
    if (!copied.length) throw new Error("That invoice has no lines to copy.");

    const setting = await surchargeSetting(sb, src.tenant_id);
    const totals = totalsFromLineTotals(copied.map((l) => l.line_total_cents), src.discount_cents ?? 0, src.tax_rate_bp ?? 0, !!src.card_surcharge && setting.enabled, setting.bp);
    const issue = pacificToday();
    const terms = (src.payment_terms_days as number | null) ?? 14;
    const { data: num, error: ne } = await sb.rpc("next_invoice_number", { _tenant: src.tenant_id, _issue_date: issue });
    if (ne || !num) throw new Error(ne?.message ?? "Could not generate invoice number");
    const { data: created, error: ie } = await sb.from("invoices").insert({
      tenant_id: src.tenant_id, client_id: src.client_id, property_id: src.property_id, job_id: null,
      number: num as string, status: "draft", subject: src.subject, currency: src.currency ?? "usd",
      subtotal_cents: totals.subtotal_cents, discount_cents: totals.discount_cents, tax_rate_bp: src.tax_rate_bp ?? 0,
      tax_cents: totals.tax_cents, surcharge_cents: totals.surcharge_cents, total_cents: totals.total_cents, amount_cents: totals.total_cents,
      issue_date: issue, due_date: dueDateFrom(issue, terms), payment_terms_days: terms,
      client_message: src.client_message, terms_text: src.terms_text,
      allow_card: src.allow_card, allow_venmo: src.allow_venmo,
      card_surcharge: !!src.card_surcharge && setting.enabled, cleanings_count: copied.length,
    }).select("id, number").single();
    if (ie) throw new Error(ie.message);
    // Lines are copied without their cleaning links or dates: the new invoice bills new work.
    const { error: lie } = await sb.from("invoice_line_items").insert(copied.map((l, i) => ({
      invoice_id: created.id, tenant_id: src.tenant_id, description: l.description, details: l.details,
      quantity: l.quantity, unit_price_cents: l.unit_price_cents, line_total_cents: l.line_total_cents,
      hours: l.hours, hours_manual: l.hours != null, service_date: null, job_id: null, sort_order: i,
    })));
    if (lie) {
      await sb.from("invoices").delete().eq("id", created.id).eq("status", "draft");
      throw new Error(lie.message);
    }
    return { id: created.id as string, number: created.number as string };
  });

/** Whether the credit card surcharge can be used, for Business Settings. */
export const getSurchargeStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await requireManager(context, "see invoice settings");
    const { data: tid } = await (context.supabase as any).rpc("current_tenant_id");
    const setting = await surchargeSetting(context.supabase, tid as string | null);
    return { enabled: setting.enabled, percent: setting.bp / 100 };
  });

// ============= Ready to invoice (dashboard) =============

export type ReadyInvoice = {
  id: string; number: string; total_cents: number; issue_date: string | null; bundle_month: string | null;
  cleanings_count: number | null; client_name: string; property: string | null; service_date: string | null;
  preferred_method: string | null; preferred_delivery: string | null; bill_monthly: boolean;
};

/** Drafts waiting for review. Month-end drafts whose month isn't over are listed separately. */
export const getReadyToInvoice = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await requireManager(context, "see invoices");
    const sb = context.supabase as any;
    const { data: rows, error, count } = await sb.from("invoices")
      .select("id, number, total_cents, issue_date, bundle_month, cleanings_count, client:clients(first_name, last_name, preferred_payment_method, preferred_delivery, pays_by_check, bill_monthly), property:client_properties(label), lines:invoice_line_items(service_date)", { count: "exact" })
      .eq("status", "draft").is("archived_at", null).eq("is_historical", false)
      .order("issue_date", { ascending: false }).order("created_at", { ascending: false }).order("id")
      .limit(300);
    if (error) throw new Error(error.message);
    const today = pacificToday();
    const ready: ReadyInvoice[] = [];
    const monthly: ReadyInvoice[] = [];
    for (const r of (rows ?? []) as any[]) {
      const dates = ((r.lines ?? []) as { service_date: string | null }[]).map((l) => l.service_date).filter(Boolean).sort() as string[];
      const item: ReadyInvoice = {
        id: r.id, number: r.number, total_cents: r.total_cents ?? 0, issue_date: r.issue_date, bundle_month: r.bundle_month,
        cleanings_count: r.cleanings_count,
        client_name: [r.client?.first_name, r.client?.last_name].filter(Boolean).join(" ") || "—",
        property: r.property?.label ?? null,
        service_date: dates.length ? dates[dates.length - 1]! : null,
        preferred_method: r.client?.preferred_payment_method ?? (r.client?.pays_by_check ? "check" : null),
        preferred_delivery: r.client?.preferred_delivery ?? null,
        bill_monthly: !!r.client?.bill_monthly,
      };
      (isMonthlyInProgress(item, today) ? monthly : ready).push(item);
    }
    const sum = (list: ReadyInvoice[]) => list.reduce((s, i) => s + i.total_cents, 0);
    return {
      ready, monthly,
      ready_cents: sum(ready), monthly_cents: sum(monthly),
      truncated: ((count as number | null) ?? 0) > (rows ?? []).length,
    };
  });

// ============= One-time clean-up of old drafts =============

const cutoffSchema = z.object({ cutoff: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) });

/** Exactly which unsent, unpaid drafts a cutoff date would archive — also the backup download. */
export const previewDraftArchive = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => cutoffSchema.parse(input))
  .handler(async ({ data, context }) => {
    const { data: isOwner } = await context.supabase.rpc("is_owner" as never);
    if (!isOwner) throw new Error("Only an owner can archive draft invoices.");
    const sb = context.supabase as any;
    const rows: any[] = [];
    for (let from = 0; ; from += 500) {
      const { data: page, error } = await sb.from("invoices")
        .select("id, number, subject, issue_date, due_date, total_cents, bundle_month, created_at, client:clients(first_name, last_name), property:client_properties(label), lines:invoice_line_items(description, service_date, line_total_cents)")
        .eq("status", "draft").is("archived_at", null).eq("paid_cents", 0).lte("issue_date", data.cutoff)
        .order("issue_date").order("id").range(from, from + 499);
      if (error) throw new Error(error.message);
      rows.push(...(page ?? []));
      if ((page ?? []).length < 500) break;
    }
    const backup = rows.map((r) => ({
      invoice_number: r.number,
      client: [r.client?.first_name, r.client?.last_name].filter(Boolean).join(" "),
      property: r.property?.label ?? "",
      subject: r.subject ?? "",
      issue_date: r.issue_date ?? "",
      due_date: r.due_date ?? "",
      month_end_invoice: r.bundle_month ? String(r.bundle_month).slice(0, 7) : "",
      total: ((r.total_cents ?? 0) / 100).toFixed(2),
      cleanings: (r.lines ?? []).length,
      lines: ((r.lines ?? []) as any[])
        .map((l) => `${l.service_date ?? ""} ${l.description} $${((l.line_total_cents ?? 0) / 100).toFixed(2)}`.trim()).join(" | "),
      created: r.created_at ?? "",
    }));
    return { count: rows.length, cents: rows.reduce((s, r) => s + (r.total_cents ?? 0), 0), backup };
  });

/** Archive the reviewed drafts. Nothing is sent, paid, deleted or counted as income; it can be undone. */
export const archiveDraftInvoices = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => cutoffSchema.extend({ expected_count: z.number().int().min(0) }).parse(input))
  .handler(async ({ data, context }) => {
    const { data: out, error } = await (context.supabase as any).rpc("archive_draft_invoices", { _cutoff: data.cutoff, _expected_count: data.expected_count });
    if (error) throw new Error(error.message);
    return out as { count: number; cents: number };
  });

/** Bring archived drafts back as ordinary drafts (one, several, or all of them). */
export const restoreArchivedInvoices = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ ids: z.array(z.string().uuid()).max(2000).nullable() }).parse(input))
  .handler(async ({ data, context }) => {
    const { data: n, error } = await (context.supabase as any).rpc("restore_archived_invoices", { _ids: data.ids });
    if (error) throw new Error(error.message);
    return { restored: (n as number | null) ?? 0 };
  });

export type UninvoicedCleaning = {
  job_id: string; scheduled_start: string; client_id: string | null; client_name: string | null;
  property_label: string | null; service_name: string | null; price_cents: number | null;
};

/** Finished cleanings that never got an invoice. For review only — nothing is created from this list. */
export const listUninvoicedCleanings = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<UninvoicedCleaning[]> => {
    const { data, error } = await (context.supabase as any).rpc("uninvoiced_completed_jobs");
    if (error) throw new Error(error.message);
    return (data ?? []) as UninvoicedCleaning[];
  });

// ============= Monthly bundle =============

export const createMonthlyBundle = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({
      client_id: z.string().uuid(),
      month: z.string().regex(/^\d{4}-\d{2}$/), // YYYY-MM
    }).parse(input),
  )
  .handler(async ({ data, context }) => {
    const { data: prof } = await context.supabase
      .from("profiles").select("tenant_id").eq("id", context.userId).maybeSingle();
    if (!prof) throw new Error("No profile");

    const [year, month] = data.month.split("-").map(Number);
    const start = new Date(Date.UTC(year, month - 1, 1));
    const end = new Date(Date.UTC(year, month, 1));

    const sb = context.supabase;
    const monthStart = `${data.month}-01`;
    // Completed jobs for the client in the month (UTC-padded window, then filter by Pacific date)
    const { data: rawJobs, error: je } = await sb
      .from("jobs")
      .select("id, scheduled_start, price_cents, service_type:service_types(name)")
      .eq("client_id", data.client_id)
      .eq("status", "completed")
      .gte("scheduled_start", new Date(start.getTime() - 86400000).toISOString())
      .lt("scheduled_start", new Date(end.getTime() + 86400000).toISOString())
      .order("scheduled_start");
    if (je) throw new Error(je.message);
    const pacificDate = (iso: string) =>
      new Date(iso).toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });
    // Cleanings from before the official invoicing start date are historical and never invoiced again.
    const startDate = await activationDate(sb);
    const inMonth = (rawJobs ?? []).filter((j) => pacificDate(j.scheduled_start).startsWith(data.month));
    const jobs = startDate ? inMonth.filter((j) => isBillableServiceDate(pacificDate(j.scheduled_start), startDate)) : inMonth;
    if (jobs.length === 0)
      throw new Error(inMonth.length ? "Every completed cleaning that month is from before your invoicing start date." : "No completed jobs found in that month.");
    const jobIds = jobs.map((j) => j.id);

    // Existing draft bundle for this month (reuse it so attached photos are kept)
    const { data: bundle } = await sb
      .from("invoices").select("id, number")
      .eq("client_id", data.client_id).eq("bundle_month", monthStart).eq("status", "draft").is("archived_at", null).eq("is_historical", false)
      .order("created_at").limit(1).maybeSingle();

    // Jobs already on a sent/paid invoice stay where they are
    const [{ data: single }, { data: lines }] = await Promise.all([
      sb.from("invoices").select("id, job_id, status, is_historical").in("job_id", jobIds),
      sb.from("invoice_line_items").select("job_id, invoice:invoices(id, status, is_historical)").in("job_id", jobIds),
    ]);
    const locked = new Set<string>();
    const singleDrafts: string[] = [];
    for (const i of single ?? []) {
      if (i.status === "draft" && !i.is_historical) singleDrafts.push(i.id);
      else locked.add(i.job_id as string);
    }
    for (const l of (lines ?? []) as any[]) {
      if (l.invoice && (l.invoice.status !== "draft" || l.invoice.is_historical) && l.invoice.id !== bundle?.id) locked.add(l.job_id);
    }
    const toBundle = jobs.filter((j) => !locked.has(j.id));
    if (toBundle.length === 0)
      throw new Error("Every completed cleaning that month is already on a sent, paid or historical invoice.");

    // Remove the separate draft invoices for these jobs; they move onto the bundle
    const draftToDelete = (single ?? [])
      .filter((i) => i.status === "draft" && !i.is_historical && toBundle.some((j) => j.id === i.job_id))
      .map((i) => i.id);
    if (draftToDelete.length) {
      await sb.from("invoice_line_items").delete().in("invoice_id", draftToDelete);
      const { error: de } = await sb.from("invoices").delete().in("id", draftToDelete);
      if (de) throw new Error(de.message);
    }
    void singleDrafts;

    const [{ data: clientRow }, { data: tenantRow }] = await Promise.all([
      sb.from("clients").select("payment_terms_days").eq("id", data.client_id).maybeSingle(),
      sb.from("tenants").select("payment_terms_days").eq("id", prof.tenant_id).maybeSingle(),
    ]);
    const terms =
      (clientRow as { payment_terms_days?: number | null } | null)?.payment_terms_days ??
      (tenantRow as { payment_terms_days?: number | null } | null)?.payment_terms_days ??
      14;
    // Jobs with no set price bill hourly from the cleaners' clocked time.
    const { data: tenantRate } = await (sb as any).from("tenants").select("hourly_rate_cents").eq("id", prof.tenant_id).maybeSingle();
    const rate = (tenantRate?.hourly_rate_cents as number | undefined) ?? 4500;
    const { data: tes } = await (sb as any).from("job_visits").select("job_id, arrived_at, left_at").in("job_id", toBundle.map((j) => j.id));
    const hoursByJob = new Map<string, number>();
    for (const t of (tes ?? []) as any[]) {
      if (!t.left_at) continue;
      const h = (new Date(t.left_at).getTime() - new Date(t.arrived_at).getTime()) / 3600000;
      hoursByJob.set(t.job_id, (hoursByJob.get(t.job_id) ?? 0) + h);
    }
    const lineFor = (j: { id: string; price_cents: number | null }) => {
      if ((j.price_cents ?? 0) > 0) return { unit: j.price_cents as number, total: j.price_cents as number, hours: null as number | null };
      const h = Math.round((hoursByJob.get(j.id) ?? 0) * 100) / 100;
      return { unit: rate, total: Math.round(h * rate), hours: h };
    };
    const subtotal = toBundle.reduce((sum, j) => sum + lineFor(j).total, 0);
    const lastDay = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
    const issue = lastDay;
    const due = dueDateFrom(issue, terms);

    let invoiceId: string;
    let number: string;
    if (bundle) {
      invoiceId = bundle.id;
      number = bundle.number;
      await sb.from("invoice_line_items").delete().eq("invoice_id", invoiceId);
      const { error: ue } = await sb.from("invoices").update({
        subtotal_cents: subtotal, total_cents: subtotal, amount_cents: subtotal, surcharge_cents: 0,
        cleanings_count: toBundle.length, issue_date: issue, due_date: due, payment_terms_days: terms,
      }).eq("id", invoiceId);
      if (ue) throw new Error(ue.message);
    } else {
      const { data: num, error: ne } = await sb.rpc("next_invoice_number", { _tenant: prof.tenant_id as string, _issue_date: issue });
      if (ne || !num) throw new Error(ne?.message ?? "Could not generate invoice number");
      number = num as string;
      const { data: invoice, error: ie } = await sb
        .from("invoices")
        .insert({
          tenant_id: prof.tenant_id, client_id: data.client_id, job_id: null, number, status: "draft",
          currency: "usd", subtotal_cents: subtotal, surcharge_cents: 0, total_cents: subtotal,
          amount_cents: subtotal, issue_date: issue, due_date: due, payment_terms_days: terms,
          cleanings_count: toBundle.length, bundle_month: monthStart,
        })
        .select("id").single();
      if (ie) throw new Error(ie.message);
      invoiceId = invoice.id;
    }

    const items = toBundle.map((j, i) => {
      const label = new Date(j.scheduled_start).toLocaleDateString("en-US", {
        year: "numeric", month: "long", day: "numeric", timeZone: "America/Los_Angeles",
      });
      const svc = (j.service_type as { name?: string } | null)?.name ?? "Cleaning";
      return {
        invoice_id: invoiceId, tenant_id: prof.tenant_id, job_id: j.id,
        description: `${svc} — ${label}`, quantity: 1,
        unit_price_cents: lineFor(j).unit, line_total_cents: lineFor(j).total, hours: lineFor(j).hours,
        service_date: pacificDate(j.scheduled_start), sort_order: i,
      };
    });
    const { error: lie } = await sb.from("invoice_line_items").insert(items);
    if (lie) throw new Error(lie.message);

    return { id: invoiceId, number, count: toBundle.length };
  });

// Completed jobs count for the client in a given month (for the bundle UI preview)
export const previewMonthlyBundle = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({
      client_id: z.string().uuid(),
      month: z.string().regex(/^\d{4}-\d{2}$/),
    }).parse(input),
  )
  .handler(async ({ data, context }) => {
    const [year, month] = data.month.split("-").map(Number);
    const start = new Date(Date.UTC(year, month - 1, 1)).toISOString();
    const end = new Date(Date.UTC(year, month, 1)).toISOString();
    const { data: jobs, error } = await context.supabase
      .from("jobs")
      .select("id, scheduled_start, price_cents, service_type:service_types(name)")
      .eq("client_id", data.client_id)
      .eq("status", "completed")
      .gte("scheduled_start", start)
      .lt("scheduled_start", end)
      .order("scheduled_start");
    if (error) throw new Error(error.message);
    const startDate = await activationDate(context.supabase);
    if (!startDate) return jobs ?? [];
    return (jobs ?? []).filter((j) => isBillableServiceDate(pacificDate(j.scheduled_start), startDate));
  });


// ============= Payment terms on a single invoice =============

/** Change the payment terms on a draft invoice; the due date is recalculated. */
export const setInvoiceTerms = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ id: z.string().uuid(), payment_terms_days: z.number().int().min(0).max(365) }).parse(input),
  )
  .handler(async ({ data, context }) => {
    const { data: inv, error: ge } = await context.supabase
      .from("invoices").select("id, status, issue_date").eq("id", data.id).maybeSingle();
    if (ge) throw new Error(ge.message);
    if (!inv) throw new Error("Invoice not found");
    if (inv.status !== "draft") throw new Error("Payment terms can only be changed while the invoice is a draft.");

    const issue = (inv.issue_date ?? new Date().toISOString()).slice(0, 10);
    const { error } = await context.supabase
      .from("invoices")
      .update({
        payment_terms_days: data.payment_terms_days,
        due_date: dueDateFrom(issue, data.payment_terms_days),
      } as never)
      .eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

// ============= Hourly lines =============

/** Edit (or reset to clocked time) the billed hours on an hourly line of a draft invoice. */
export const setLineItemHours = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ id: z.string().uuid(), hours: z.number().min(0).max(1000).nullable() }).parse(input),
  )
  .handler(async ({ data, context }) => {
    const sb = context.supabase as any;
    const { data: li, error } = await sb
      .from("invoice_line_items")
      .select("id, invoice_id, job_id, unit_price_cents, hours, invoice:invoices(status, card_surcharge)")
      .eq("id", data.id).maybeSingle();
    if (error) throw new Error(error.message);
    if (!li) throw new Error("Line not found");
    if (li.invoice?.status !== "draft") throw new Error("Hours can only be changed while the invoice is a draft.");
    let hours = data.hours;
    let manual = true;
    if (hours === null) {
      manual = false;
      const { data: te } = await (sb as any).from("job_visits").select("arrived_at, left_at").eq("job_id", li.job_id);
      const secs = (te ?? []).reduce((s: number, t: any) =>
        s + (t.left_at ? (new Date(t.left_at).getTime() - new Date(t.arrived_at).getTime()) / 1000 : 0), 0);
      hours = Math.round((secs / 3600) * 100) / 100;
    }
    const lineTotal = Math.round(hours * li.unit_price_cents);
    const { error: ue } = await sb.from("invoice_line_items")
      .update({ hours, hours_manual: manual, line_total_cents: lineTotal }).eq("id", data.id);
    if (ue) throw new Error(ue.message);
    await refreshInvoiceTotals(sb, li.invoice_id, !!li.invoice?.card_surcharge);
    return { ok: true, hours };
  });

/** Re-add a draft invoice's line totals into its subtotal, tax, surcharge and total. */
async function refreshInvoiceTotals(sb: any, invoiceId: string, cardSurcharge: boolean) {
  const { data: lines } = await sb.from("invoice_line_items").select("line_total_cents").eq("invoice_id", invoiceId);
  const subtotal = (lines ?? []).reduce((s: number, l: any) => s + (l.line_total_cents ?? 0), 0);
  const { data: invRow } = await sb.from("invoices").select("discount_cents, tax_rate_bp, tenant_id").eq("id", invoiceId).maybeSingle();
  const setting = await surchargeSetting(sb, invRow?.tenant_id);
  const taxable = Math.max(subtotal - (invRow?.discount_cents ?? 0), 0);
  const tax = Math.round((taxable * (invRow?.tax_rate_bp ?? 0)) / 10000);
  const surcharge = cardSurcharge ? calcCardSurcharge(subtotal, setting.bp) : 0;
  const total = taxable + tax + surcharge;
  const { error: ie } = await sb.from("invoices")
    .update({ subtotal_cents: subtotal, tax_cents: tax, surcharge_cents: surcharge, total_cents: total, amount_cents: total })
    .eq("id", invoiceId);
  if (ie) throw new Error(ie.message);
}

/** Type in a new unit price (or hourly rate) for any line on a draft invoice,
 *  including lines created from completed cleanings. Owners/managers only. */
export const setLineItemUnitPrice = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ id: z.string().uuid(), unit_price_cents: z.number().int().min(0).max(100_000_000) }).parse(input),
  )
  .handler(async ({ data, context }) => {
    await requireInvoiceManager(context);
    const sb = context.supabase as any;
    const { data: li, error } = await sb
      .from("invoice_line_items")
      .select("id, invoice_id, quantity, hours, invoice:invoices(status, card_surcharge)")
      .eq("id", data.id).maybeSingle();
    if (error) throw new Error(error.message);
    if (!li) throw new Error("Line not found");
    if (li.invoice?.status !== "draft") throw new Error("Prices can only be changed while the invoice is a draft. Un-send it first.");
    const { error: ue } = await sb.from("invoice_line_items")
      .update({ unit_price_cents: data.unit_price_cents, line_total_cents: lineTotalForPrice(li, data.unit_price_cents) })
      .eq("id", data.id);
    if (ue) throw new Error(ue.message);
    await refreshInvoiceTotals(sb, li.invoice_id, !!li.invoice?.card_surcharge);
    return { ok: true };
  });

// ============= Invoice editor (create / edit drafts) =============

const editorLineSchema = z.object({
  description: z.string().trim().min(1, "Each line needs a name").max(200),
  details: z.string().trim().max(1000).optional(),
  quantity: z.number().int().min(1).max(10000),
  unit_price_cents: z.number().int().min(0).max(100_000_000),
  service_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
});

const invoiceEditorSchema = z.object({
  client_id: z.string().uuid(),
  property_id: z.string().uuid().nullable().optional(),
  subject: z.string().trim().min(1).max(200).default("For Services Rendered"),
  issue_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  payment_terms_days: z.number().int().min(0).max(365),
  discount_cents: z.number().int().min(0).max(100_000_000).default(0),
  tax_rate_bp: z.number().int().min(0).max(10000).default(0),
  client_message: z.string().trim().max(4000).optional(),
  terms_text: z.string().trim().max(4000).optional(),
  allow_card: z.boolean().default(true),
  allow_venmo: z.boolean().default(true),
  card_surcharge: z.boolean().default(false),
  line_items: z.array(editorLineSchema).min(1, "Add at least one line item"),
  save_defaults: z.boolean().default(false),
});

type InvoiceEditorInput = z.infer<typeof invoiceEditorSchema>;

async function requireInvoiceManager(context: { supabase: any; userId: string }) {
  const { data: isMgr } = await context.supabase.rpc("has_financial_access" as never);
  if (!isMgr) throw new Error("Only owners and people with financial access can edit invoices.");
  const { data: prof } = await context.supabase
    .from("profiles").select("tenant_id").eq("id", context.userId).maybeSingle();
  if (!prof) throw new Error("No profile");
  return prof.tenant_id as string;
}

async function verifyProperty(sb: any, tenantId: string, clientId: string, propertyId: string | null | undefined) {
  if (!propertyId) return null;
  const { data: prop, error } = await sb
    .from("client_properties").select("id").eq("id", propertyId)
    .eq("client_id", clientId).eq("tenant_id", tenantId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!prop) throw new Error("Select a property belonging to this client");
  return propertyId;
}

function editorTotals(data: InvoiceEditorInput, surcharge: { enabled: boolean; bp: number }) {
  return computeInvoiceTotals(data.line_items, data.discount_cents, data.tax_rate_bp, data.card_surcharge && surcharge.enabled, surcharge.bp);
}

async function insertEditorLines(
  sb: any,
  tenantId: string,
  invoiceId: string,
  lines: InvoiceEditorInput["line_items"],
  sortBase = 0,
) {
  if (!lines.length) return;
  const rows = lines.map((l, i) => ({
    invoice_id: invoiceId,
    tenant_id: tenantId,
    description: l.description,
    details: l.details?.trim() || null,
    quantity: l.quantity,
    unit_price_cents: l.unit_price_cents,
    line_total_cents: Math.round(l.quantity * l.unit_price_cents),
    service_date: l.service_date ?? null,
    sort_order: sortBase + i,
  }));
  const { error } = await sb.from("invoice_line_items").insert(rows);
  if (error) throw new Error(error.message);
}

/** Tenant-level reusable defaults for the editor's message and terms. */
export const getInvoiceEditorDefaults = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data: prof } = await context.supabase
      .from("profiles").select("tenant_id").eq("id", context.userId).maybeSingle();
    if (!prof) throw new Error("No profile");
    const { data: tenant, error } = await context.supabase
      .from("tenants")
      .select("payment_terms_days, invoice_message_default, invoice_terms_default, card_surcharge_enabled, card_surcharge_bp")
      .eq("id", prof.tenant_id).maybeSingle();
    if (error) throw new Error(error.message);
    return {
      payment_terms_days: (tenant as any)?.payment_terms_days ?? 14,
      invoice_message_default: (tenant as any)?.invoice_message_default ?? "",
      invoice_terms_default: (tenant as any)?.invoice_terms_default ?? "",
      card_surcharge_enabled: !!(tenant as any)?.card_surcharge_enabled,
      card_surcharge_bp: ((tenant as any)?.card_surcharge_bp as number | undefined) ?? CARD_SURCHARGE_BP,
    };
  });

/** Save the editor's message/terms as the reusable business defaults. Owners/managers only. */
export const saveInvoiceEditorDefaults = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({
      client_message: z.string().trim().max(4000).optional(),
      terms_text: z.string().trim().max(4000).optional(),
    }).parse(input),
  )
  .handler(async ({ data, context }) => {
    const tenantId = await requireInvoiceManager(context);
    const { error } = await context.supabase
      .from("tenants")
      .update({
        invoice_message_default: data.client_message?.trim() || null,
        invoice_terms_default: data.terms_text?.trim() || null,
      } as never)
      .eq("id", tenantId);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

/** Create a draft invoice from the editor. Owners/managers only. */
export const createInvoice = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => invoiceEditorSchema.parse(input))
  .handler(async ({ data, context }) => {
    const tenantId = await requireInvoiceManager(context);
    const sb = context.supabase;
    const propertyId = await verifyProperty(sb, tenantId, data.client_id, data.property_id);
    const surcharge = await surchargeSetting(sb, tenantId);
    data.card_surcharge = data.card_surcharge && surcharge.enabled;
    const totals = editorTotals(data, surcharge);
    const { data: num, error: ne } = await sb.rpc("next_invoice_number", { _tenant: tenantId, _issue_date: data.issue_date });
    if (ne || !num) throw new Error(ne?.message ?? "Could not generate invoice number");
    const { data: invoice, error } = await sb
      .from("invoices")
      .insert({
        tenant_id: tenantId,
        client_id: data.client_id,
        property_id: propertyId,
        job_id: null,
        number: num as string,
        status: "draft",
        subject: data.subject,
        currency: "usd",
        subtotal_cents: totals.subtotal_cents,
        discount_cents: totals.discount_cents,
        tax_rate_bp: data.tax_rate_bp,
        tax_cents: totals.tax_cents,
        surcharge_cents: totals.surcharge_cents,
        total_cents: totals.total_cents,
        amount_cents: totals.total_cents,
        issue_date: data.issue_date,
        due_date: dueDateFrom(data.issue_date, data.payment_terms_days),
        payment_terms_days: data.payment_terms_days,
        client_message: data.client_message?.trim() || null,
        terms_text: data.terms_text?.trim() || null,
        allow_card: data.allow_card,
        allow_venmo: data.allow_venmo,
        card_surcharge: data.card_surcharge,
        cleanings_count: data.line_items.length,
      })
      .select("id, number").single();
    if (error) throw new Error(error.message);
    await insertEditorLines(sb, tenantId, invoice.id, data.line_items);
    if (data.save_defaults) {
      await sb.from("tenants").update({
        invoice_message_default: data.client_message?.trim() || null,
        invoice_terms_default: data.terms_text?.trim() || null,
      } as never).eq("id", tenantId);
    }
    return { id: invoice.id as string, number: invoice.number as string };
  });

/** Replace a draft invoice's content from the editor. Owners/managers only.
 *  Job-linked lines (created when a job is completed) are preserved as-is —
 *  their hours stay managed from the invoice page — while every other line is
 *  replaced by the editor's lines. Totals always cover both kinds. */
export const updateInvoice = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ id: z.string().uuid() })
      .merge(invoiceEditorSchema.extend({
        line_items: z.array(editorLineSchema),
        // Typed-in prices for lines that came from completed cleanings.
        job_line_prices: z.array(z.object({
          id: z.string().uuid(),
          unit_price_cents: z.number().int().min(0).max(100_000_000),
        })).max(500).default([]),
      }))
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const tenantId = await requireInvoiceManager(context);
    const sb = context.supabase;
    const { data: inv, error: ge } = await sb
      .from("invoices").select("id, status, tenant_id").eq("id", data.id).maybeSingle();
    if (ge) throw new Error(ge.message);
    if (!inv) throw new Error("Invoice not found");
    if (inv.status !== "draft") throw new Error("Only draft invoices can be edited. Un-send it first.");
    const surcharge = await surchargeSetting(sb, tenantId);
    data.card_surcharge = data.card_surcharge && surcharge.enabled;
    const propertyId = await verifyProperty(sb, tenantId, data.client_id, data.property_id);
    // Job-linked lines stay untouched; include them in the totals.
    const { data: jobLines, error: jlErr } = await sb.from("invoice_line_items")
      .select("id, quantity, hours, unit_price_cents, line_total_cents, sort_order").eq("invoice_id", data.id).not("job_id", "is", null);
    if (jlErr) throw new Error(jlErr.message);
    const kept = jobLines ?? [];
    // Apply typed-in prices to cleaning lines; hours and links stay as they are.
    const priceById = new Map(data.job_line_prices.map((p) => [p.id, p.unit_price_cents]));
    for (const l of kept as any[]) {
      const price = priceById.get(l.id);
      if (price === undefined || price === l.unit_price_cents) continue;
      const total = lineTotalForPrice(l, price);
      const { error: pe } = await sb.from("invoice_line_items")
        .update({ unit_price_cents: price, line_total_cents: total })
        .eq("id", l.id).eq("invoice_id", data.id);
      if (pe) throw new Error(pe.message);
      l.unit_price_cents = price;
      l.line_total_cents = total;
    }
    if (!kept.length && !data.line_items.length) {
      throw new Error("Add at least one line item");
    }
    const totals = computeInvoiceTotals(
      [
        ...kept.map((l: any) => ({ quantity: 1, unit_price_cents: l.line_total_cents ?? 0 })),
        ...data.line_items,
      ],
      data.discount_cents,
      data.tax_rate_bp,
      data.card_surcharge,
      surcharge.bp,
    );
    const { error } = await sb
      .from("invoices")
      .update({
        client_id: data.client_id,
        property_id: propertyId,
        subject: data.subject,
        subtotal_cents: totals.subtotal_cents,
        discount_cents: totals.discount_cents,
        tax_rate_bp: data.tax_rate_bp,
        tax_cents: totals.tax_cents,
        surcharge_cents: totals.surcharge_cents,
        total_cents: totals.total_cents,
        amount_cents: totals.total_cents,
        issue_date: data.issue_date,
        due_date: dueDateFrom(data.issue_date, data.payment_terms_days),
        payment_terms_days: data.payment_terms_days,
        client_message: data.client_message?.trim() || null,
        terms_text: data.terms_text?.trim() || null,
        allow_card: data.allow_card,
        allow_venmo: data.allow_venmo,
        card_surcharge: data.card_surcharge,
        cleanings_count: kept.length + data.line_items.length,
      })
      .eq("id", data.id);
    if (error) throw new Error(error.message);
    // Replace only the non-job lines; job-linked lines keep their identity so
    // hours recalculation and duplicate-invoice guards keep working.
    const { error: de } = await sb.from("invoice_line_items")
      .delete().eq("invoice_id", data.id).is("job_id", null);
    if (de) throw new Error(de.message);
    const sortBase = kept.reduce((m: number, l: any) => Math.max(m, (l.sort_order ?? 0) + 1), 0);
    await insertEditorLines(sb, tenantId, data.id, data.line_items, sortBase);
    if (data.save_defaults) {
      await sb.from("tenants").update({
        invoice_message_default: data.client_message?.trim() || null,
        invoice_terms_default: data.terms_text?.trim() || null,
      } as never).eq("id", tenantId);
    }
    return { ok: true };
  });
