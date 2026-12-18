/** Shared invoicing rules used by the screens, the server and the tests. */

export const BUSINESS_TZ = "America/Los_Angeles";

/** Today's calendar date in Pacific time (YYYY-MM-DD), whatever the server or browser clock zone is. */
export function pacificToday(now: Date = new Date()): string {
  return now.toLocaleDateString("en-CA", { timeZone: BUSINESS_TZ });
}

/** The Pacific calendar date of a moment in time. */
export function pacificDate(iso: string | Date): string {
  return new Date(iso).toLocaleDateString("en-CA", { timeZone: BUSINESS_TZ });
}

/** The instant a Pacific calendar day starts, as a UTC timestamp (daylight saving aware). */
export function pacificMidnightIso(ymd: string): string {
  for (const offset of ["-07:00", "-08:00"]) {
    const d = new Date(`${ymd}T00:00:00${offset}`);
    const hour = new Intl.DateTimeFormat("en-US", { timeZone: BUSINESS_TZ, hour: "numeric", hourCycle: "h23" }).format(d);
    if (Number(hour) === 0 && pacificDate(d) === ymd) return d.toISOString();
  }
  return new Date(`${ymd}T00:00:00-08:00`).toISOString();
}

export const PAYMENT_METHODS = [
  { value: "venmo", label: "Venmo" },
  { value: "check", label: "Check" },
  { value: "cash", label: "Cash" },
  { value: "credit_card_external", label: "Credit Card – Externally Processed" },
  { value: "debit_card_external", label: "Debit Card – Externally Processed" },
  { value: "bank_transfer", label: "Bank Transfer" },
  { value: "other", label: "Other" },
] as const;

export type PaymentMethod = (typeof PAYMENT_METHODS)[number]["value"];

/** Label for a recorded payment: the method chosen in Record Payment, else how it arrived. */
export function paymentMethodLabel(method: string | null | undefined, provider?: string | null): string {
  if (method === "card_online") return "Card (paid online)";
  const match = PAYMENT_METHODS.find((m) => m.value === method);
  if (match) return match.label;
  if (provider === "card") return "Card (paid online)";
  if (provider === "venmo") return "Venmo";
  if (provider === "ach") return "Bank Transfer";
  return "Recorded by hand";
}

/** How a client usually pays: the hand-recorded methods plus paying by card through the invoice link. */
export const PREFERRED_METHODS = [
  { value: "card_online", label: "Card (paid online)" },
  ...PAYMENT_METHODS,
] as const;

export const DELIVERY_METHODS = [
  { value: "email", label: "Email" },
  { value: "text", label: "Text message" },
  { value: "email_text", label: "Email and text" },
  { value: "none", label: "Do not send (pays separately)" },
] as const;

export function deliveryLabel(value: string | null | undefined): string {
  return DELIVERY_METHODS.find((d) => d.value === value)?.label ?? "Not set";
}

export type InvoiceLike = {
  status: string;
  due_date?: string | null;
  archived_at?: string | null;
};

export type DisplayStatus = "archived" | "draft" | "sent" | "past_due" | "paid" | "void";

/** The status shown to staff. "Past due" is worked out from the due date in Pacific time. */
export function displayStatus(inv: InvoiceLike, today: string = pacificToday()): DisplayStatus {
  if (inv.archived_at) return "archived";
  if (inv.status === "paid") return "paid";
  if (inv.status === "cancelled" || inv.status === "void") return "void";
  if (inv.status === "draft") return "draft";
  if (inv.status === "overdue") return "past_due";
  return inv.due_date && inv.due_date.slice(0, 10) < today ? "past_due" : "sent";
}

export const STATUS_LABEL: Record<DisplayStatus, string> = {
  archived: "Archived",
  draft: "Draft",
  sent: "Sent",
  past_due: "Past due",
  paid: "Paid",
  void: "Voided",
};

/** Status colours from the app's own palette. */
export const STATUS_CLASS: Record<DisplayStatus, string> = {
  archived: "bg-muted text-muted-foreground",
  draft: "bg-muted text-foreground",
  sent: "bg-warning/15 text-warning",
  past_due: "bg-destructive/10 text-destructive",
  paid: "bg-success/15 text-success",
  void: "bg-muted text-muted-foreground line-through",
};

/** What is still owed on an invoice. Paid and voided invoices owe nothing. */
export function invoiceBalanceCents(inv: { status: string; total_cents?: number | null; paid_cents?: number | null }): number {
  if (inv.status === "paid" || inv.status === "cancelled" || inv.status === "void") return 0;
  return Math.max((inv.total_cents ?? 0) - (inv.paid_cents ?? 0), 0);
}

export type PaymentCheck = {
  balanceCents: number;
  amountCents: number;
  tipCents: number;
  receivedDate: string;
  method: string;
  today?: string;
};

/** Full payments only. Returns the reason a payment can't be recorded, or null when it can. */
export function paymentProblem(p: PaymentCheck): string | null {
  const today = p.today ?? pacificToday();
  const dollars = (c: number) => `$${(c / 100).toFixed(2)}`;
  if (!PAYMENT_METHODS.some((m) => m.value === p.method)) return "Choose a payment method.";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(p.receivedDate)) return "Enter the date the payment was received.";
  if (p.receivedDate > today) return "The payment date cannot be in the future.";
  if (p.balanceCents <= 0) return "This invoice has no balance to pay.";
  if (!Number.isFinite(p.amountCents) || p.amountCents < p.balanceCents)
    return `Partial payments are not accepted. The full balance of ${dollars(p.balanceCents)} must be recorded.`;
  if (p.amountCents > p.balanceCents)
    return `The payment is more than the balance of ${dollars(p.balanceCents)}. Enter anything extra in the Tip box.`;
  if (!Number.isFinite(p.tipCents) || p.tipCents < 0) return "The tip cannot be negative.";
  return null;
}

/** Turn a typed dollar amount into cents; NaN when it isn't a number. */
export function dollarsToCents(raw: string): number {
  const cleaned = raw.replace(/[$,\s]/g, "");
  if (cleaned === "") return NaN;
  const n = Number(cleaned);
  return Number.isFinite(n) ? Math.round(n * 100) : NaN;
}

export type DraftLike = { bundle_month?: string | null };

/**
 * Month-end drafts stay out of the daily Ready to Invoice list until their month is over.
 * A finished month's draft is ready; the current (or a later) month is still in progress.
 */
export function isMonthlyInProgress(draft: DraftLike, today: string = pacificToday()): boolean {
  if (!draft.bundle_month) return false;
  return draft.bundle_month.slice(0, 7) >= today.slice(0, 7);
}

/** Issue date offered when marking as sent: a finished month's bundle keeps its month-end date, everything else is today. */
export function defaultIssueDate(draft: { bundle_month?: string | null; issue_date?: string | null }, today: string = pacificToday()): string {
  const issue = draft.issue_date?.slice(0, 10);
  if (draft.bundle_month && issue && issue <= today) return issue;
  return today;
}

// ============= Official invoicing start date =============

/** paused: no start date chosen; scheduled: the date is still ahead; active: invoicing has started. */
export type InvoicingState = "paused" | "scheduled" | "active";

export function invoicingState(activationDate: string | null | undefined, today: string = pacificToday()): InvoicingState {
  if (!activationDate) return "paused";
  return activationDate.slice(0, 10) > today ? "scheduled" : "active";
}

/**
 * Whether a cleaning may be invoiced by the new system: only once a start date is chosen,
 * and only for cleanings on or after it. Earlier cleanings are historical and never invoiced again.
 */
export function isBillableServiceDate(serviceDate: string, activationDate: string | null | undefined): boolean {
  if (!activationDate) return false;
  return serviceDate.slice(0, 10) >= activationDate.slice(0, 10);
}

/** Money a client owes: only invoices that were sent and are not yet paid. Drafts, paid and voided invoices never count. */
export function countsAsOutstanding(status: string | null | undefined): boolean {
  return status === "sent" || status === "overdue";
}

/** "1 cleaning", "2 cleanings". */
export function cleaningsLabel(count: number): string {
  return `${count} cleaning${count === 1 ? "" : "s"}`;
}
