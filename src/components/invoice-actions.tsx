import { useEffect, useMemo, useState } from "react";
import { usePracticeMode } from "@/lib/practice-mode";
import { simulateCardPayment } from "@/lib/practice.functions";
import { useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  MoreHorizontal, Mail, CheckCircle2, HandCoins, Pencil, Eye, Ban, Trash2, Undo2, ArchiveRestore, Copy, Printer,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  markInvoiceSent, voidInvoice, deleteInvoice, unsendInvoice, restoreArchivedInvoices, createSimilarInvoice,
} from "@/lib/invoices.functions";
import { recordInvoicePayment } from "@/lib/payments.functions";
import { dueDateFrom, termsOptions } from "@/lib/payment-terms";
import {
  PAYMENT_METHODS, defaultIssueDate, dollarsToCents, pacificToday, paymentProblem, type PaymentMethod,
} from "@/lib/invoice-rules";
import { formatDate } from "@/lib/invoice-email";

/** The few invoice facts the shared actions need, whichever screen they are on. */
export type ActionInvoice = {
  id: string;
  number: string;
  status: string;
  archived_at?: string | null;
  total_cents: number;
  balance_cents: number;
  surcharge_cents?: number | null;
  issue_date?: string | null;
  bundle_month?: string | null;
  payment_terms_days?: number | null;
  client_name: string;
  preferred_method?: string | null;
};

const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;
const fieldClass = "w-full border border-border rounded-lg px-3 py-2 text-sm bg-background";

/** Mark as Sent: the invoice becomes outstanding and the client is not contacted in any way. */
export function MarkSentDialog({ invoice, open, onOpenChange, onDone }: {
  invoice: ActionInvoice; open: boolean; onOpenChange: (open: boolean) => void; onDone?: () => void;
}) {
  const qc = useQueryClient();
  const markFn = useServerFn(markInvoiceSent);
  const [issue, setIssue] = useState("");
  const [terms, setTerms] = useState<string>("14");
  const [customDue, setCustomDue] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    const today = pacificToday();
    setIssue(defaultIssueDate(invoice, today));
    setTerms(invoice.payment_terms_days == null ? "custom" : String(invoice.payment_terms_days));
    setCustomDue("");
  }, [open, invoice.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const isCustom = terms === "custom";
  const due = isCustom ? customDue : issue ? dueDateFrom(issue, Number(terms)) : "";
  const problem = !issue ? "Choose the issue date." : !due ? "Choose the due date." : due < issue ? "The due date cannot be before the issue date." : null;

  const submit = async () => {
    if (problem) return;
    setBusy(true);
    try {
      await markFn({ data: { id: invoice.id, issue_date: issue, payment_terms_days: isCustom ? null : Number(terms), due_date: isCustom ? customDue : null } });
      toast.success(`${invoice.number} marked as sent — nothing was sent to the client`);
      onOpenChange(false);
      await qc.invalidateQueries();
      onDone?.();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not mark as sent");
    } finally { setBusy(false); }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Mark {invoice.number} as sent</DialogTitle>
          <DialogDescription>
            {invoice.client_name} · {money(invoice.total_cents)}. The invoice moves to outstanding with the full amount owed.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <p className="rounded-lg bg-success/10 text-sm px-3 py-2">
            Nothing is sent to the client — no email, no text, no phone notice — and no payment is taken or recorded.
          </p>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label htmlFor="ms-issue" className="text-xs">Issue date</Label>
              <Input id="ms-issue" type="date" value={issue} onChange={(e) => setIssue(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="ms-terms" className="text-xs">Payment terms</Label>
              <select id="ms-terms" value={terms} onChange={(e) => setTerms(e.target.value)} className={fieldClass}>
                {termsOptions(invoice.payment_terms_days).map((t) => <option key={t.days} value={t.days}>{t.label}</option>)}
                <option value="custom">Custom due date</option>
              </select>
            </div>
          </div>
          {isCustom ? (
            <div className="space-y-1">
              <Label htmlFor="ms-due" className="text-xs">Due date</Label>
              <Input id="ms-due" type="date" min={issue || undefined} value={customDue} onChange={(e) => setCustomDue(e.target.value)} />
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Due {due ? formatDate(due) : "—"}</p>
          )}
          {problem && issue && <p className="text-sm text-destructive">{problem}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          <Button onClick={submit} disabled={busy || !!problem} className="bg-brand text-brand-foreground hover:opacity-90">
            <CheckCircle2 className="size-4 mr-1.5" /> {busy ? "Saving…" : "Mark as sent"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Record Payment: full balance only, with an optional extra amount kept separately as a tip. */
export function RecordPaymentDialog({ invoice, open, onOpenChange, defaultMethod, onDone }: {
  invoice: ActionInvoice; open: boolean; onOpenChange: (open: boolean) => void; defaultMethod?: PaymentMethod; onDone?: () => void;
}) {
  const qc = useQueryClient();
  const recordFn = useServerFn(recordInvoicePayment);
  // A card surcharge never applies to payments taken outside the app.
  const balance = Math.max(invoice.balance_cents - (invoice.surcharge_cents ?? 0), 0);
  const total = Math.max(invoice.total_cents - (invoice.surcharge_cents ?? 0), 0);
  const [amount, setAmount] = useState("");
  const [tip, setTip] = useState("");
  const [method, setMethod] = useState<string>("");
  const [date, setDate] = useState("");
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [requestId, setRequestId] = useState("");
  const [busy, setBusy] = useState(false);
  const today = useMemo(() => (open ? pacificToday() : ""), [open]);

  useEffect(() => {
    if (!open) return;
    const preferred = defaultMethod ?? invoice.preferred_method ?? "";
    setAmount((balance / 100).toFixed(2));
    setTip("");
    setMethod(PAYMENT_METHODS.some((m) => m.value === preferred) ? preferred : "");
    setDate(pacificToday());
    setReference("");
    setNote("");
    setRequestId(crypto.randomUUID());
  }, [open, invoice.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const amountCents = dollarsToCents(amount);
  const tipCents = tip.trim() === "" ? 0 : dollarsToCents(tip);
  const extra = Number.isFinite(amountCents) && amountCents > balance ? amountCents - balance : 0;
  const problem = paymentProblem({ balanceCents: balance, amountCents, tipCents, receivedDate: date, method, today: today || undefined });

  const submit = async () => {
    if (problem) return;
    setBusy(true);
    try {
      const res = await recordFn({ data: {
        invoice_id: invoice.id, amount_cents: amountCents, method: method as PaymentMethod, received_date: date,
        reference: reference.trim() || undefined, note: note.trim() || undefined, tip_cents: tipCents, request_id: requestId,
      } });
      toast.success(res.duplicate ? "That payment was already recorded" : `Payment recorded — ${invoice.number} is paid`);
      onOpenChange(false);
      await qc.invalidateQueries();
      onDone?.();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not record the payment");
    } finally { setBusy(false); }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Record payment</DialogTitle>
          <DialogDescription>For a payment you already received. No receipt is sent to the client.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-1 rounded-lg bg-muted/50 px-3 py-2 text-sm">
            <dt className="text-muted-foreground">Client</dt><dd className="text-right font-medium">{invoice.client_name}</dd>
            <dt className="text-muted-foreground">Invoice number</dt><dd className="text-right font-medium">{invoice.number}</dd>
            <dt className="text-muted-foreground">Invoice total</dt><dd className="text-right tabular-nums">{money(total)}</dd>
            <dt className="text-muted-foreground">Outstanding balance</dt><dd className="text-right tabular-nums font-medium">{money(balance)}</dd>
          </dl>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label htmlFor="rp-amount" className="text-xs">Payment amount</Label>
              <Input id="rp-amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="rp-method" className="text-xs">Payment method</Label>
              <select id="rp-method" value={method} onChange={(e) => setMethod(e.target.value)} className={fieldClass}>
                <option value="">Choose…</option>
                {PAYMENT_METHODS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="rp-date" className="text-xs">Actual payment date</Label>
              <Input id="rp-date" type="date" max={today || undefined} value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="rp-ref" className="text-xs">Check number or transaction reference</Label>
              <Input id="rp-ref" value={reference} onChange={(e) => setReference(e.target.value)} maxLength={120} />
            </div>
            <div className="space-y-1 col-span-2">
              <Label htmlFor="rp-tip" className="text-xs">Tip included with this payment (optional)</Label>
              <Input id="rp-tip" inputMode="decimal" placeholder="0.00" value={tip} onChange={(e) => setTip(e.target.value)} />
              <p className="text-xs text-muted-foreground">
                Kept separate from the invoice and from cleaning income. It goes to Admin Tips for you to assign — cleaners don't see it and nothing is split automatically.
              </p>
            </div>
            <div className="space-y-1 col-span-2">
              <Label htmlFor="rp-note" className="text-xs">Internal notes</Label>
              <Textarea id="rp-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} />
            </div>
          </div>
          {extra > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-warning/15 px-3 py-2 text-sm">
              <span>That is {money(extra)} more than the balance.</span>
              <Button type="button" size="sm" variant="outline" onClick={() => {
                setAmount((balance / 100).toFixed(2));
                setTip(((extra + (Number.isFinite(tipCents) ? tipCents : 0)) / 100).toFixed(2));
              }}>Record the extra {money(extra)} as a tip</Button>
            </div>
          )}
          {problem && extra === 0 && method !== "" && <p className="text-sm text-destructive">{problem}</p>}
          {!problem && (
            <p className="text-sm text-muted-foreground">
              Applied to invoice {money(amountCents)}{tipCents > 0 ? ` · Tip ${money(tipCents)}` : ""} · Remaining balance $0.00
            </p>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          <Button onClick={submit} disabled={busy || !!problem} className="bg-brand text-brand-foreground hover:opacity-90">
            <HandCoins className="size-4 mr-1.5" /> {busy ? "Saving…" : "Record payment"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Every invoice action in one tidy menu, used on the list, the invoice itself and the dashboard. */
export function InvoiceActionsMenu({ invoice, label, onDeleted, onEdit, onSendEmail }: {
  invoice: ActionInvoice;
  /** Shows a labelled button instead of the three-dot icon. */
  label?: string;
  onDeleted?: () => void;
  /** On the invoice's own page these open in place instead of navigating. */
  onEdit?: () => void;
  onSendEmail?: () => void;
}) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const voidFn = useServerFn(voidInvoice);
  const deleteFn = useServerFn(deleteInvoice);
  const unsendFn = useServerFn(unsendInvoice);
  const restoreFn = useServerFn(restoreArchivedInvoices);
  const similarFn = useServerFn(createSimilarInvoice);
  // Practice Mode only: a card payment with no card and no payment company.
  const inPractice = usePracticeMode();
  const simulateFn = useServerFn(simulateCardPayment);
  const [sentOpen, setSentOpen] = useState(false);
  const [payOpen, setPayOpen] = useState(false);

  const archived = !!invoice.archived_at;
  const isDraft = invoice.status === "draft" && !archived;
  const isOpen = invoice.status === "sent" || invoice.status === "overdue";
  const canPay = (isDraft || isOpen) && invoice.balance_cents > 0;

  const run = async (work: () => Promise<unknown>, done: string, after?: () => void) => {
    try {
      await work();
      toast.success(done);
      await qc.invalidateQueries();
      after?.();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "That didn't work");
    }
  };
  const go = (search: { send?: boolean; edit?: boolean }) =>
    navigate({ to: "/invoices/$invoiceId", params: { invoiceId: invoice.id }, search });

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          {label ? (
            <Button variant="outline">{label} <MoreHorizontal className="size-4 ml-1.5" /></Button>
          ) : (
            <Button variant="ghost" size="icon" aria-label={`Actions for invoice ${invoice.number}`}><MoreHorizontal className="size-4" /></Button>
          )}
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          {archived ? (
            <DropdownMenuItem onSelect={() => run(() => restoreFn({ data: { ids: [invoice.id] } }), `${invoice.number} restored as a draft`)}>
              <ArchiveRestore className="size-4 mr-2" /> Restore draft
            </DropdownMenuItem>
          ) : (
            <>
              {(isDraft || isOpen) && (
                <>
                  <DropdownMenuLabel className="text-xs text-muted-foreground">Send as</DropdownMenuLabel>
                  <DropdownMenuItem onSelect={() => (onSendEmail ? onSendEmail() : go({ send: true }))}>
                    <Mail className="size-4 mr-2" /> Email{isOpen ? " (send again)" : ""}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuLabel className="text-xs text-muted-foreground">Mark as</DropdownMenuLabel>
                  {isDraft && (
                    <DropdownMenuItem onSelect={() => setSentOpen(true)}>
                      <CheckCircle2 className="size-4 mr-2" /> Sent
                    </DropdownMenuItem>
                  )}
                  {canPay && (
                    <DropdownMenuItem onSelect={() => setPayOpen(true)}>
                      <HandCoins className="size-4 mr-2" /> Paid — record payment
                    </DropdownMenuItem>
                  )}
                  {inPractice && isOpen && invoice.balance_cents > 0 && (
                    <DropdownMenuItem onSelect={() => run(() => simulateFn({ data: { invoice_id: invoice.id } }), `${invoice.number}: simulated card payment recorded. No card was charged.`)}>
                      <HandCoins className="size-4 mr-2" /> Simulate card payment
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuSeparator />
                </>
              )}
              {isDraft && (
                <DropdownMenuItem onSelect={() => (onEdit ? onEdit() : go({ edit: true }))}>
                  <Pencil className="size-4 mr-2" /> Edit invoice
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onSelect={() => window.open(`/pay/${invoice.id}?preview=1`, "_blank", "noopener")}>
                <Eye className="size-4 mr-2" /> Preview as client
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => window.open(`/pay/${invoice.id}?preview=1&print=1`, "_blank", "noopener")}>
                <Printer className="size-4 mr-2" /> Print or save PDF
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={async () => {
                try {
                  const made = await similarFn({ data: { id: invoice.id } });
                  toast.success(`Draft ${made.number} created — nothing was sent`);
                  await qc.invalidateQueries();
                  await navigate({ to: "/invoices/$invoiceId", params: { invoiceId: made.id }, search: { edit: true } });
                } catch (e) {
                  toast.error(e instanceof Error ? e.message : "That didn't work");
                }
              }}>
                <Copy className="size-4 mr-2" /> Create similar invoice
              </DropdownMenuItem>
              {isOpen && (
                <DropdownMenuItem onSelect={() => {
                  if (!confirm("Return this invoice to draft? The client can no longer see or pay it.")) return;
                  void run(() => unsendFn({ data: { id: invoice.id } }), `${invoice.number} returned to draft`);
                }}>
                  <Undo2 className="size-4 mr-2" /> Return to draft
                </DropdownMenuItem>
              )}
              {(isDraft || isOpen) && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => {
                    if (!confirm(`Void invoice ${invoice.number}? It stays on record but is no longer owed. Nothing is sent to the client.`)) return;
                    void run(() => voidFn({ data: { id: invoice.id } }), `${invoice.number} voided`);
                  }}>
                    <Ban className="size-4 mr-2" /> Void invoice
                  </DropdownMenuItem>
                </>
              )}
              {isDraft && (
                <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={() => {
                  if (!confirm(`Delete draft ${invoice.number} permanently? This can't be undone.`)) return;
                  void run(() => deleteFn({ data: { id: invoice.id } }), "Draft deleted", onDeleted);
                }}>
                  <Trash2 className="size-4 mr-2" /> Delete draft
                </DropdownMenuItem>
              )}
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <MarkSentDialog invoice={invoice} open={sentOpen} onOpenChange={setSentOpen} />
      <RecordPaymentDialog invoice={invoice} open={payOpen} onOpenChange={setPayOpen} />
    </>
  );
}


