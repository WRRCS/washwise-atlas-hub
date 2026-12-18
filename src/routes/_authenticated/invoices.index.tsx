import { createFileRoute, Link } from "@tanstack/react-router";
import { FinanceGate } from "@/components/finance-gate";
import { cleaningsLabel } from "@/lib/invoice-rules";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useMemo, useState } from "react";
import { PageHeader } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription,
} from "@/components/ui/dialog";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { toast } from "sonner";
import { format } from "date-fns";
import {
  listInvoices, getInvoiceOverview, createMonthlyBundle, previewMonthlyBundle, previewDraftArchive,
  archiveDraftInvoices, restoreArchivedInvoices, listUninvoicedCleanings, INVOICE_VIEWS,
  type InvoiceListRow, type InvoiceView,
} from "@/lib/invoices.functions";
import { listPaymentsNeedingReview, resolvePaymentReview } from "@/lib/payments.functions";
import { listClients } from "@/lib/entities.functions";
import { InvoiceActionsMenu } from "@/components/invoice-actions";
import {
  PAYMENT_METHODS, STATUS_CLASS, STATUS_LABEL, displayStatus, pacificToday, paymentMethodLabel,
} from "@/lib/invoice-rules";
import { dueDateFrom } from "@/lib/payment-terms";
import { formatDate } from "@/lib/invoice-email";
import { downloadCsv } from "@/lib/csv";
import { getInvoicingStatus } from "@/lib/invoicing-activation.functions";
import { invoicingState } from "@/lib/invoice-rules";
import {
  Layers, Plus, Search, ArrowUp, ArrowDown, ChevronDown, ChevronRight, Archive, ArchiveRestore, Download, AlertTriangle, MoreHorizontal,
} from "lucide-react";

type InvoiceSearch = {
  view?: InvoiceView; q?: string; client?: string; from?: string; to?: string;
  paid_from?: string; paid_to?: string; method?: string; sort?: string; dir?: "asc" | "desc"; page?: number;
};
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);
const dateStr = (v: unknown) => (typeof v === "string" && DATE.test(v) ? v : undefined);

export const Route = createFileRoute("/_authenticated/invoices/")({
  validateSearch: (search: Record<string, unknown>): InvoiceSearch => {
    const view = str(search["view"]);
    const page = Number(search["page"]);
    return {
      view: view && (INVOICE_VIEWS as readonly string[]).includes(view) && view !== "all" ? (view as InvoiceView) : undefined,
      q: str(search["q"]),
      client: str(search["client"]),
      from: dateStr(search["from"]),
      to: dateStr(search["to"]),
      paid_from: dateStr(search["paid_from"]),
      paid_to: dateStr(search["paid_to"]),
      method: str(search["method"]),
      sort: str(search["sort"]),
      dir: search["dir"] === "asc" ? "asc" : search["dir"] === "desc" ? "desc" : undefined,
      page: Number.isInteger(page) && page > 1 ? page : undefined,
    };
  },
  head: () => ({ meta: [
    { title: "Invoices | WRRCS" },
    { name: "description", content: "Invoice overview, outstanding balances and payments for Wash Rinse Repeat Cleaning." },
    { property: "og:title", content: "Invoices | WRRCS" },
    { property: "og:description", content: "Invoice overview, outstanding balances and payments for Wash Rinse Repeat Cleaning." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary" },
  ] }),
  component: FinanceOnlyPage,
  errorComponent: ({ error }) => <div className="p-8 text-sm text-destructive">{(error as Error).message}</div>,
});

function money(cents: number | null | undefined) {
  return `$${((cents ?? 0) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
function fullName(c: { first_name: string | null; last_name: string | null } | null | undefined) {
  if (!c) return "—";
  return [c.first_name, c.last_name].filter(Boolean).join(" ") || "—";
}

const VIEW_TABS: { view: InvoiceView; label: string }[] = [
  { view: "all", label: "All invoices" },
  { view: "draft", label: "Draft" },
  { view: "sent", label: "Sent" },
  { view: "past_due", label: "Past Due" },
  { view: "paid", label: "Paid" },
  { view: "void", label: "Voided" },
  { view: "archived", label: "Archived" },
  { view: "historical", label: "Before start date" },
];

const PERIODS = ["This month", "Last month", "Last 30 days", "This year"] as const;
type Period = (typeof PERIODS)[number];
/** Pacific calendar range for the Paid card. */
function periodRange(period: Period, today: string): { from: string; to: string } {
  const [y, m] = today.split("-").map(Number) as [number, number];
  const pad = (n: number) => String(n).padStart(2, "0");
  if (period === "This month") return { from: `${y}-${pad(m)}-01`, to: today };
  if (period === "Last month") {
    const ly = m === 1 ? y - 1 : y;
    const lm = m === 1 ? 12 : m - 1;
    const first = `${ly}-${pad(lm)}-01`;
    return { from: first, to: dueDateFrom(`${y}-${pad(m)}-01`, -1) };
  }
  if (period === "Last 30 days") return { from: dueDateFrom(today, -29), to: today };
  return { from: `${y}-01-01`, to: today };
}

const COLUMNS: { key: string; label: string; align?: "right" }[] = [
  { key: "client", label: "Client" },
  { key: "number", label: "Invoice #" },
  { key: "issue_date", label: "Issue date" },
  { key: "due_date", label: "Due date" },
  { key: "subject", label: "Subject" },
  { key: "status", label: "Status" },
  { key: "total_cents", label: "Total", align: "right" },
  { key: "balance_cents", label: "Balance", align: "right" },
];

function InvoicesPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const listFn = useServerFn(listInvoices);
  const overviewFn = useServerFn(getInvoiceOverview);
  const clientsFn = useServerFn(listClients);
  const restoreFn = useServerFn(restoreArchivedInvoices);
  const qc = useQueryClient();

  const view: InvoiceView = search.view ?? "all";
  const sort = search.sort ?? "issue_date";
  const dir = search.dir ?? "desc";
  const page = search.page ?? 1;
  const setSearch = (patch: Partial<InvoiceSearch>) =>
    navigate({ to: ".", search: (prev) => ({ ...prev, page: undefined, ...patch }), replace: true });

  // The search box updates the address after a short pause in typing.
  const [qText, setQText] = useState(search.q ?? "");
  useEffect(() => {
    const t = setTimeout(() => { if ((search.q ?? "") !== qText.trim()) setSearch({ q: qText.trim() || undefined }); }, 300);
    return () => clearTimeout(t);
  }, [qText]); // eslint-disable-line react-hooks/exhaustive-deps

  const today = useMemo(() => pacificToday(), []);
  const [period, setPeriod] = useState<Period>("This month");
  const range = periodRange(period, today);

  const filters = {
    view, client_id: search.client, from: search.from, to: search.to, paid_from: search.paid_from, paid_to: search.paid_to,
    method: search.method, q: search.q, sort: sort as never, dir, page,
  };
  const { data: list, isLoading } = useQuery({
    queryKey: ["invoices", filters],
    queryFn: () => listFn({ data: filters }),
    placeholderData: keepPreviousData,
  });
  const { data: overview } = useQuery({
    queryKey: ["invoice-overview", range.from, range.to],
    queryFn: () => overviewFn({ data: { paid_from: range.from, paid_to: range.to } }),
    placeholderData: keepPreviousData,
  });
  const { data: clients = [] } = useQuery({ queryKey: ["clients"], queryFn: () => clientsFn({}) });
  const invoicingFn = useServerFn(getInvoicingStatus);
  const { data: invoicing } = useQuery({ queryKey: ["invoicing-status"], queryFn: () => invoicingFn(), retry: false });
  const invoicingNow = invoicing ? invoicingState(invoicing.active_date, invoicing.today) : null;
  const historicalOpen = invoicing ? invoicing.drafts.count + invoicing.sent.count + invoicing.paid.count : 0;

  const [bundleOpen, setBundleOpen] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);

  const rows = list?.rows ?? [];
  const total = list?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / (list?.pageSize ?? 50)));
  const filtered = !!(search.q || search.client || search.from || search.to || search.method || search.paid_from);

  const cards: { key: string; title: string; count?: number; cents?: number; body?: string; tone: string; active: boolean; onClick?: () => void }[] = [
    { key: "past_due", title: "Past due", count: overview?.past_due.count, cents: overview?.past_due.cents, tone: "text-destructive",
      active: view === "past_due", onClick: () => setSearch({ view: "past_due", paid_from: undefined, paid_to: undefined }) },
    { key: "not_due", title: "Sent but not due", count: overview?.not_due.count, cents: overview?.not_due.cents, tone: "text-warning",
      active: view === "not_due", onClick: () => setSearch({ view: "not_due", paid_from: undefined, paid_to: undefined }) },
    { key: "draft", title: "Draft", count: overview?.draft.count, cents: overview?.draft.cents, tone: "text-foreground",
      active: view === "draft", onClick: () => setSearch({ view: "draft", paid_from: undefined, paid_to: undefined }) },
    { key: "paid", title: "Paid", count: overview?.paid.count, cents: overview?.paid.cents, tone: "text-success",
      active: view === "paid" && search.paid_from === range.from && search.paid_to === range.to,
      onClick: () => setSearch({ view: "paid", paid_from: range.from, paid_to: range.to }) },
  ];
  const avgInvoice = overview && overview.issued_30.count > 0 ? Math.round(overview.issued_30.cents / overview.issued_30.count) : null;
  const days = (n: number | null | undefined) => (n == null ? "—" : `${Number(n)} day${Number(n) === 1 ? "" : "s"}`);

  return (
    <>
      <PageHeader
        title="Invoices"
        subtitle={`${total} ${total === 1 ? "invoice" : "invoices"} in this view`}
        action={
          <div className="flex gap-2">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" aria-label="More invoice tools"><MoreHorizontal className="size-4" /></Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-60">
                <DropdownMenuItem onSelect={() => setBundleOpen(true)}>
                  <Layers className="size-4 mr-2" /> Create monthly bundle
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setArchiveOpen(true)}>
                  <Archive className="size-4 mr-2" /> Archive old drafts…
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <Link to="/invoices/new">
              <Button className="bg-brand text-brand-foreground hover:opacity-90">
                <Plus className="size-4 mr-1.5" /> New invoice
              </Button>
            </Link>
          </div>
        }
      />
      <div className="max-w-7xl mx-auto w-full px-6 md:px-8 py-6 space-y-4">
        <PaymentsNeedingReview />

        {invoicing && invoicingNow !== "active" && (
          <div className="rounded-xl bg-warning/10 ring-1 ring-warning/30 px-4 py-3 text-sm flex flex-wrap items-center justify-between gap-3">
            <p>
              {invoicingNow === "paused"
                ? "No official invoicing start date is chosen yet, so finished cleanings are not creating invoices."
                : `Invoicing starts with cleanings on ${formatDate(invoicing.active_date!)}. Until then, finished cleanings are not creating invoices.`}
            </p>
            <Link to="/settings/business" className="text-brand font-medium hover:underline whitespace-nowrap">Business Settings</Link>
          </div>
        )}
        {invoicing?.active_date && historicalOpen > 0 && view !== "historical" && (
          <div className="rounded-xl bg-muted/60 px-4 py-3 text-sm flex flex-wrap items-center justify-between gap-3">
            <p>
              {historicalOpen} {historicalOpen === 1 ? "invoice" : "invoices"} from before {formatDate(invoicing.active_date)} {historicalOpen === 1 ? "is" : "are"} flagged as
              historical and left out of these totals ({invoicing.drafts.count} draft, {invoicing.sent.count} sent, {invoicing.paid.count} paid).
            </p>
            <button type="button" className="text-brand font-medium hover:underline whitespace-nowrap"
              onClick={() => setSearch({ view: "historical", paid_from: undefined, paid_to: undefined })}>Review them</button>
          </div>
        )}

        {/* Overview */}
        <section aria-label="Invoice overview" className="space-y-3">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {cards.map((c) => (
              <button
                key={c.key}
                type="button"
                onClick={c.onClick}
                aria-pressed={c.active}
                className={`text-left bg-card rounded-xl p-4 ring-1 transition hover:ring-brand/50 ${c.active ? "ring-2 ring-brand" : "ring-black/5"}`}
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs uppercase tracking-wider text-muted-foreground">{c.title}</p>
                  {c.key === "paid" && (
                    <select
                      aria-label="Paid period"
                      value={period}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => setPeriod(e.target.value as Period)}
                      className="text-xs border border-border rounded-md px-1.5 py-0.5 bg-background"
                    >
                      {PERIODS.map((p) => <option key={p} value={p}>{p}</option>)}
                    </select>
                  )}
                </div>
                <p className={`text-2xl font-medium tabular-nums mt-1 ${c.tone}`}>{c.cents == null ? "—" : money(c.cents)}</p>
                <p className="text-xs text-muted-foreground">{c.count == null ? "" : `${c.count} invoice${c.count === 1 ? "" : "s"}`}</p>
              </button>
            ))}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="bg-card rounded-xl ring-1 ring-black/5 px-4 py-3">
              <p className="text-xs uppercase tracking-wider text-muted-foreground">Total issued · past 30 days</p>
              <p className="text-lg font-medium tabular-nums">{overview ? money(overview.issued_30.cents) : "—"}
                <span className="text-xs text-muted-foreground font-normal"> · {overview?.issued_30.count ?? 0} invoices</span></p>
            </div>
            <div className="bg-card rounded-xl ring-1 ring-black/5 px-4 py-3">
              <p className="text-xs uppercase tracking-wider text-muted-foreground">Average invoice · past 30 days</p>
              <p className="text-lg font-medium tabular-nums">{avgInvoice == null ? "—" : money(avgInvoice)}</p>
            </div>
            <div className="bg-card rounded-xl ring-1 ring-black/5 px-4 py-3">
              <p className="text-xs uppercase tracking-wider text-muted-foreground">Average payment time</p>
              <p className="text-sm">
                Residential <span className="font-medium tabular-nums">{days(overview?.avg_days_residential)}</span>
                <span className="text-muted-foreground"> · </span>
                Commercial <span className="font-medium tabular-nums">{days(overview?.avg_days_commercial)}</span>
              </p>
            </div>
          </div>
        </section>

        {/* Filters */}
        <div className="bg-card rounded-xl ring-1 ring-black/5 p-4 space-y-3">
          <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Invoice status">
            {VIEW_TABS.filter((t) => t.view !== "historical" || !!invoicing?.active_date || view === "historical").map((t) => (
              <button
                key={t.view}
                type="button"
                role="tab"
                aria-selected={view === t.view || (t.view === "sent" && view === "not_due")}
                onClick={() => setSearch({ view: t.view === "all" ? undefined : t.view, paid_from: undefined, paid_to: undefined })}
                className={`px-3 py-1.5 rounded-full text-sm ${view === t.view ? "bg-brand text-brand-foreground" : "bg-muted hover:bg-muted/70"}`}
              >
                {t.label}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-3 items-end">
            <div className="space-y-1 grow min-w-48">
              <Label htmlFor="inv-search" className="text-xs">Search</Label>
              <div className="relative">
                <Search className="size-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
                <Input id="inv-search" value={qText} onChange={(e) => setQText(e.target.value)} placeholder="Client, invoice number or subject" className="pl-8" />
              </div>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Customer</Label>
              <Select value={search.client ?? "all"} onValueChange={(v) => setSearch({ client: v === "all" ? undefined : v })}>
                <SelectTrigger className="w-52"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All customers</SelectItem>
                  {clients.map((c) => <SelectItem key={c.id} value={c.id}>{fullName(c)}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="inv-from" className="text-xs">Issued from</Label>
              <Input id="inv-from" type="date" value={search.from ?? ""} onChange={(e) => setSearch({ from: e.target.value || undefined })} className="w-40" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="inv-to" className="text-xs">Issued to</Label>
              <Input id="inv-to" type="date" value={search.to ?? ""} onChange={(e) => setSearch({ to: e.target.value || undefined })} className="w-40" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Payment method</Label>
              <Select value={search.method ?? "all"} onValueChange={(v) => setSearch({ method: v === "all" ? undefined : v })}>
                <SelectTrigger className="w-52"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Any method</SelectItem>
                  {PAYMENT_METHODS.map((m) => <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>)}
                  <SelectItem value="card_online">{paymentMethodLabel("card_online")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {filtered && (
              <Button variant="ghost" onClick={() => { setQText(""); navigate({ to: ".", search: { view: search.view }, replace: true }); }}>
                Clear filters
              </Button>
            )}
          </div>
          {search.paid_from && search.paid_to && (
            <p className="text-xs text-muted-foreground">Showing invoices paid {formatDate(search.paid_from)} – {formatDate(search.paid_to)}.</p>
          )}
        </div>

        {view === "historical" && (
          <p className="text-sm text-muted-foreground">
            Invoices for cleanings before your official start date. They are kept exactly as they were for your review and are left out of balances,
            money owed, past due, revenue, reports and what clients see.
          </p>
        )}
        {view === "archived" && total > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 bg-card rounded-xl ring-1 ring-black/5 px-4 py-3 text-sm">
            <p className="text-muted-foreground">Archived drafts are kept on record but left out of every total, list and report.</p>
            <Button variant="outline" onClick={async () => {
              if (!confirm(`Restore all ${total} archived drafts? They return to the Draft list and Ready to Invoice.`)) return;
              try {
                const r = await restoreFn({ data: { ids: null } });
                toast.success(`${r.restored} drafts restored`);
                await qc.invalidateQueries();
              } catch (e) { toast.error(e instanceof Error ? e.message : "Could not restore"); }
            }}>
              <ArchiveRestore className="size-4 mr-1.5" /> Restore all
            </Button>
          </div>
        )}

        {/* Table */}
        <div className="bg-card rounded-xl ring-1 ring-black/5 overflow-x-auto">
          {isLoading ? (
            <div className="p-8 text-sm text-muted-foreground">Loading…</div>
          ) : rows.length === 0 ? (
            <div className="p-10 text-center text-sm text-muted-foreground">No invoices match this view.</div>
          ) : (
            <>
            <ul className="md:hidden divide-y divide-border/40">
              {rows.map((inv) => <InvoiceCard key={inv.id} inv={inv} today={today} />)}
            </ul>
            <table className="hidden md:table w-full text-sm min-w-[860px]">
              <thead className="text-xs uppercase tracking-wider text-muted-foreground bg-clay-100/50">
                <tr>
                  {COLUMNS.map((col) => (
                    <th key={col.key} className={`px-4 py-3 font-medium ${col.align === "right" ? "text-right" : "text-left"}`}
                      aria-sort={sort === col.key ? (dir === "asc" ? "ascending" : "descending") : "none"}>
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 uppercase tracking-wider hover:text-foreground"
                        onClick={() => setSearch({ sort: col.key, dir: sort === col.key && dir === "asc" ? "desc" : sort === col.key ? "asc" : col.key === "client" || col.key === "subject" ? "asc" : "desc" })}
                      >
                        {col.label}
                        {sort === col.key && (dir === "asc" ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />)}
                      </button>
                    </th>
                  ))}
                  <th className="px-2 py-3 sticky right-0 bg-clay-100"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((inv) => <InvoiceRow key={inv.id} inv={inv} today={today} />)}
              </tbody>
            </table>
            </>
          )}
        </div>

        {pages > 1 && (
          <div className="flex items-center justify-between text-sm">
            <p className="text-muted-foreground">Page {page} of {pages}</p>
            <div className="flex gap-2">
              <Button variant="outline" disabled={page <= 1} onClick={() => setSearch({ page: page - 1 > 1 ? page - 1 : undefined })}>Previous</Button>
              <Button variant="outline" disabled={page >= pages} onClick={() => setSearch({ page: page + 1 })}>Next</Button>
            </div>
          </div>
        )}

        <UninvoicedCleanings />
      </div>

      <MonthlyBundleDialog
        open={bundleOpen}
        onClose={() => setBundleOpen(false)}
        clients={clients}
      />
      <ArchiveDraftsDialog open={archiveOpen} onClose={() => setArchiveOpen(false)} today={today} />
    </>
  );
}

function InvoiceRow({ inv, today }: { inv: InvoiceListRow; today: string }) {
  const status = displayStatus(inv, today);
  return (
    <tr className="border-t border-border/40 hover:bg-clay-50/60">
      <td className="px-4 py-3">
        <Link to="/invoices/$invoiceId" params={{ invoiceId: inv.id }} search={{}} className="font-medium hover:underline">
          {fullName(inv.client)}
        </Link>
        {inv.property?.label && <p className="text-xs text-muted-foreground">{inv.property.label}</p>}
      </td>
      <td className="px-4 py-3 whitespace-nowrap">
        <Link to="/invoices/$invoiceId" params={{ invoiceId: inv.id }} search={{}} className="text-brand hover:underline">{inv.number}</Link>
      </td>
      <td className="px-4 py-3 text-muted-foreground whitespace-nowrap">{inv.issue_date ? formatDate(inv.issue_date) : "—"}</td>
      <td className="px-4 py-3 text-muted-foreground whitespace-nowrap">{inv.due_date ? formatDate(inv.due_date) : "—"}</td>
      <td className="px-4 py-3 max-w-56">
        <p className="truncate">{inv.subject ?? "—"}</p>
        {inv.cleanings_count && inv.bundle_month ? <p className="text-xs text-muted-foreground">{cleaningsLabel(inv.cleanings_count)}</p> : null}
      </td>
      <td className="px-4 py-3">
        <span className={`inline-block px-2 py-0.5 rounded-full text-[11px] font-medium whitespace-nowrap ${STATUS_CLASS[status]}`}>
          {STATUS_LABEL[status]}
        </span>
        {inv.is_historical && <p className="text-[11px] text-muted-foreground mt-0.5">Before start date</p>}
        {inv.sent_method === "marked" && (status === "sent" || status === "past_due") && (
          <p className="text-[11px] text-muted-foreground mt-0.5">Marked sent</p>
        )}
      </td>
      <td className="px-4 py-3 text-right tabular-nums font-medium">{money(inv.total_cents)}</td>
      <td className="px-4 py-3 text-right tabular-nums">{inv.status === "draft" ? "—" : money(inv.balance_cents)}</td>
      <td className="px-2 py-1 text-right sticky right-0 bg-card">
        <InvoiceActionsMenu invoice={actionInvoice(inv)} />
      </td>
    </tr>
  );
}

function actionInvoice(inv: InvoiceListRow) {
  return {
    id: inv.id, number: inv.number, status: inv.status, archived_at: inv.archived_at, total_cents: inv.total_cents,
    balance_cents: inv.balance_cents, surcharge_cents: inv.surcharge_cents, issue_date: inv.issue_date,
    bundle_month: inv.bundle_month, payment_terms_days: inv.payment_terms_days, client_name: fullName(inv.client),
    preferred_method: inv.client?.preferred_payment_method ?? (inv.client?.pays_by_check ? "check" : null),
  };
}

/** The same invoice as one stacked card, so phones never scroll sideways. */
function InvoiceCard({ inv, today }: { inv: InvoiceListRow; today: string }) {
  const status = displayStatus(inv, today);
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 px-4 py-3">
      <div className="min-w-0">
        <Link to="/invoices/$invoiceId" params={{ invoiceId: inv.id }} search={{}} className="font-medium hover:underline block truncate">
          {fullName(inv.client)}
        </Link>
        {inv.property?.label && <p className="text-xs text-muted-foreground truncate">{inv.property.label}</p>}
        <p className="text-xs text-muted-foreground mt-0.5">
          <Link to="/invoices/$invoiceId" params={{ invoiceId: inv.id }} search={{}} className="text-brand hover:underline">{inv.number}</Link>
          {inv.issue_date ? ` · ${formatDate(inv.issue_date)}` : ""}
          {inv.due_date ? ` · due ${formatDate(inv.due_date)}` : ""}
        </p>
        {inv.subject && <p className="text-xs truncate mt-0.5">{inv.subject}</p>}
        <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className={`inline-block px-2 py-0.5 rounded-full text-[11px] font-medium whitespace-nowrap ${STATUS_CLASS[status]}`}>{STATUS_LABEL[status]}</span>
          {inv.is_historical && <span className="text-[11px] text-muted-foreground">Before start date</span>}
          {inv.sent_method === "marked" && (status === "sent" || status === "past_due") && <span className="text-[11px] text-muted-foreground">Marked sent</span>}
          {inv.cleanings_count && inv.bundle_month ? <span className="text-[11px] text-muted-foreground">{cleaningsLabel(inv.cleanings_count)}</span> : null}
        </p>
      </div>
      <div className="flex flex-col items-end gap-1 shrink-0">
        <InvoiceActionsMenu invoice={actionInvoice(inv)} />
        <p className="tabular-nums font-medium">{money(inv.total_cents)}</p>
        {inv.status !== "draft" && <p className="text-xs tabular-nums text-muted-foreground">Balance {money(inv.balance_cents)}</p>}
      </div>
    </li>
  );
}

/** Payments that did not match their invoice, flagged so nothing is marked Paid by mistake. */
function PaymentsNeedingReview() {
  const fn = useServerFn(listPaymentsNeedingReview);
  const resolveFn = useServerFn(resolvePaymentReview);
  const qc = useQueryClient();
  const { data: items = [] } = useQuery({ queryKey: ["payments-review"], queryFn: () => fn() });
  if (items.length === 0) return null;
  return (
    <section className="rounded-xl bg-destructive/10 ring-1 ring-destructive/20 p-4 space-y-2">
      <h2 className="text-sm font-medium flex items-center gap-2"><AlertTriangle className="size-4 text-destructive" /> Payments needing review ({items.length})</h2>
      <ul className="space-y-1.5 text-sm">
        {items.map((p) => (
          <li key={p.id} className="flex flex-wrap items-center justify-between gap-2">
            <span>
              <Link to="/invoices/$invoiceId" params={{ invoiceId: p.invoice_id }} search={{}} className="font-medium underline">{p.invoice_number ?? "Invoice"}</Link>
              {" · "}{p.client_name} · {money(p.amount_cents)} by {paymentMethodLabel(p.method, p.provider)} — {p.review_reason}
            </span>
            <Button size="sm" variant="outline" onClick={async () => {
              try { await resolveFn({ data: { id: p.id } }); await qc.invalidateQueries({ queryKey: ["payments-review"] }); }
              catch (e) { toast.error(e instanceof Error ? e.message : "Failed"); }
            }}>Reviewed</Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Finished cleanings that never got an invoice. A list to look through — nothing is created from it. */
function UninvoicedCleanings() {
  const fn = useServerFn(listUninvoicedCleanings);
  const [open, setOpen] = useState(false);
  const { data: jobs = [] } = useQuery({ queryKey: ["uninvoiced-cleanings"], queryFn: () => fn() });
  if (jobs.length === 0) return null;
  return (
    <section className="bg-card rounded-xl ring-1 ring-black/5">
      <button type="button" className="w-full flex items-center justify-between gap-3 px-4 py-3 text-left" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <span className="text-sm font-medium flex items-center gap-2">
          {open ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
          Completed cleanings with no invoice ({jobs.length})
        </span>
        <span className="text-xs text-muted-foreground">Review only — no invoices are created from this list</span>
      </button>
      {open && (
        <div className="overflow-x-auto border-t border-border/40">
          <table className="w-full text-sm">
            <thead className="text-xs uppercase tracking-wider text-muted-foreground bg-clay-100/50">
              <tr>
                <th className="text-left px-4 py-2 font-medium">Cleaning date</th>
                <th className="text-left px-4 py-2 font-medium">Client</th>
                <th className="text-left px-4 py-2 font-medium">Property</th>
                <th className="text-left px-4 py-2 font-medium">Service</th>
                <th className="text-right px-4 py-2 font-medium">Set price</th>
              </tr>
            </thead>
            <tbody>
              {jobs.map((j) => (
                <tr key={j.job_id} className="border-t border-border/40">
                  <td className="px-4 py-2 whitespace-nowrap">
                    <Link to="/jobs/$jobId" params={{ jobId: j.job_id }} className="text-brand hover:underline">
                      {new Date(j.scheduled_start).toLocaleDateString("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric", year: "numeric" })}
                    </Link>
                  </td>
                  <td className="px-4 py-2">{j.client_name ?? "—"}</td>
                  <td className="px-4 py-2 text-muted-foreground">{j.property_label ?? "—"}</td>
                  <td className="px-4 py-2 text-muted-foreground">{j.service_name ?? "—"}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{(j.price_cents ?? 0) > 0 ? money(j.price_cents) : "Hourly"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/** One-time clean-up: archive old unsent drafts after seeing the exact count, the amount and saving a backup. */
function ArchiveDraftsDialog({ open, onClose, today }: { open: boolean; onClose: () => void; today: string }) {
  const previewFn = useServerFn(previewDraftArchive);
  const archiveFn = useServerFn(archiveDraftInvoices);
  const qc = useQueryClient();
  const [cutoff, setCutoff] = useState(today);
  const [downloaded, setDownloaded] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => { if (open) { setCutoff(today); setDownloaded(false); setConfirmed(false); } }, [open, today]);
  useEffect(() => { setDownloaded(false); setConfirmed(false); }, [cutoff]);

  const { data: preview, isFetching, error } = useQuery({
    queryKey: ["draft-archive-preview", cutoff],
    queryFn: () => previewFn({ data: { cutoff } }),
    enabled: open && DATE.test(cutoff),
    staleTime: 0,
    gcTime: 0,
  });
  const count = preview?.count ?? 0;

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Archive old draft invoices</DialogTitle>
          <DialogDescription>
            Clears unsent, unpaid drafts out of your lists and totals so you can start clean. They are kept on record and can be restored at any time.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1">
            <Label htmlFor="arch-cutoff" className="text-xs">Archive drafts dated on or before</Label>
            <Input id="arch-cutoff" type="date" value={cutoff} onChange={(e) => setCutoff(e.target.value)} className="w-48" />
          </div>
          <div className="rounded-lg bg-muted/50 px-4 py-3">
            {error ? (
              <p className="text-sm text-destructive">{(error as Error).message}</p>
            ) : isFetching || !preview ? (
              <p className="text-sm text-muted-foreground">Counting drafts…</p>
            ) : (
              <>
                <p className="text-2xl font-medium tabular-nums">{count} draft{count === 1 ? "" : "s"} · {money(preview.cents)}</p>
                <p className="text-xs text-muted-foreground">unsent and unpaid, dated through {formatDate(cutoff)}</p>
              </>
            )}
          </div>
          <ul className="text-xs text-muted-foreground list-disc pl-5 space-y-0.5">
            <li>Not marked Sent or Paid, not counted as income, and nothing goes to any client.</li>
            <li>Cleanings, photos, timesheets and client details are untouched.</li>
            <li>Those cleanings are not invoiced again.</li>
          </ul>
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="outline" disabled={!preview || count === 0} onClick={() => {
              if (!preview) return;
              downloadCsv(`wrrcs-draft-invoices-backup-through-${cutoff}.csv`, preview.backup);
              setDownloaded(true);
            }}>
              <Download className="size-4 mr-1.5" /> Download backup
            </Button>
            {downloaded && <span className="text-xs text-success">Backup saved to your downloads</span>}
          </div>
          <label className="flex items-start gap-2 text-sm">
            <Checkbox checked={confirmed} disabled={!downloaded} onCheckedChange={(v) => setConfirmed(v === true)} className="mt-0.5" />
            <span>I've saved the backup and want to archive these {count} drafts.</span>
          </label>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button
            disabled={busy || !downloaded || !confirmed || count === 0}
            className="bg-brand text-brand-foreground hover:opacity-90"
            onClick={async () => {
              setBusy(true);
              try {
                const r = await archiveFn({ data: { cutoff, expected_count: count } });
                toast.success(`${r.count} drafts archived`);
                await qc.invalidateQueries();
                onClose();
              } catch (e) {
                toast.error(e instanceof Error ? e.message : "Could not archive");
              } finally { setBusy(false); }
            }}
          >
            <Archive className="size-4 mr-1.5" /> {busy ? "Archiving…" : `Archive ${count} drafts`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function MonthlyBundleDialog({
  open, onClose, clients,
}: {
  open: boolean;
  onClose: () => void;
  clients: { id: string; first_name: string | null; last_name: string | null }[];
}) {
  const previewFn = useServerFn(previewMonthlyBundle);
  const createFn = useServerFn(createMonthlyBundle);
  const navigate = Route.useNavigate();

  const [clientId, setClientId] = useState<string>("");
  const [month, setMonth] = useState<string>(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  });
  const [busy, setBusy] = useState(false);

  const { data: jobs = [], isFetching } = useQuery({
    queryKey: ["bundle-preview", clientId, month],
    queryFn: () => previewFn({ data: { client_id: clientId, month } }),
    enabled: !!clientId && !!month && open,
  });

  const subtotal = jobs.reduce((s, j) => s + (j.price_cents ?? 0), 0);

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Create monthly bundle</DialogTitle>
          <DialogDescription>
            Puts every completed cleaning that month on one invoice. Separate draft invoices for those cleanings are folded in; sent or paid ones are left alone. Clients set to "Bill monthly" get this automatically as each cleaning is completed.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1">
            <Label className="text-xs">Client</Label>
            <Select value={clientId} onValueChange={setClientId}>
              <SelectTrigger><SelectValue placeholder="Select client" /></SelectTrigger>
              <SelectContent>
                {clients.map((c) => (
                  <SelectItem key={c.id} value={c.id}>{fullName(c)}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Month</Label>
            <Input type="month" value={month} onChange={(e) => setMonth(e.target.value)} />
          </div>

          {clientId && (
            <div className="rounded-lg border border-border/60 p-3 text-sm bg-clay-50">
              {isFetching ? (
                <p className="text-muted-foreground">Loading…</p>
              ) : jobs.length === 0 ? (
                <p className="text-muted-foreground">No completed jobs found for that month.</p>
              ) : (
                <>
                  <ul className="space-y-1 max-h-48 overflow-auto">
                    {jobs.map((j) => (
                      <li key={j.id} className="flex justify-between gap-3">
                        <span className="truncate">
                          {(j.service_type as { name?: string } | null)?.name ?? "Cleaning"} —{" "}
                          {format(new Date(j.scheduled_start), "MMM d, yyyy")}
                        </span>
                        <span className="tabular-nums text-muted-foreground">{money(j.price_cents)}</span>
                      </li>
                    ))}
                  </ul>
                  <div className="pt-2 mt-2 border-t border-border/60 flex justify-between font-medium">
                    <span>Subtotal ({jobs.length} cleaning{jobs.length !== 1 ? "s" : ""})</span>
                    <span className="tabular-nums">{money(subtotal)}</span>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button
            disabled={!clientId || jobs.length === 0 || busy}
            onClick={async () => {
              setBusy(true);
              try {
                const res = await createFn({ data: { client_id: clientId, month } });
                toast.success(`Created ${res.number} (${cleaningsLabel(res.count)})`);
                onClose();
                navigate({ to: "/invoices/$invoiceId", params: { invoiceId: res.id } });
              } catch (e) {
                toast.error(e instanceof Error ? e.message : "Failed to create bundle");
              } finally {
                setBusy(false);
              }
            }}
            className="bg-brand text-brand-foreground hover:opacity-90"
          >
            Create invoice
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function FinanceOnlyPage() {
  return <FinanceGate><InvoicesPage /></FinanceGate>;
}
