import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { CalendarClock, FileCheck2 } from "lucide-react";
import { getReadyToInvoice, type ReadyInvoice } from "@/lib/invoices.functions";
import { InvoiceActionsMenu } from "@/components/invoice-actions";
import { PREFERRED_METHODS, deliveryLabel } from "@/lib/invoice-rules";
import { formatDate } from "@/lib/invoice-email";

const money = (cents: number) => `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const methodLabel = (value: string | null) => PREFERRED_METHODS.find((m) => m.value === value)?.label ?? null;
const monthName = (ymd: string | null) =>
  ymd ? new Date(`${ymd.slice(0, 7)}-15T12:00:00`).toLocaleDateString("en-US", { month: "long", year: "numeric" }) : "";

function Row({ inv, monthly }: { inv: ReadyInvoice; monthly: boolean }) {
  const cleanings = inv.cleanings_count ?? 0;
  const facts = [
    inv.property,
    monthly
      ? `${cleanings} cleaning${cleanings === 1 ? "" : "s"} so far in ${monthName(inv.bundle_month)}`
      : inv.service_date ? `Cleaned ${formatDate(inv.service_date)}` : null,
    methodLabel(inv.preferred_method) ? `Pays by ${methodLabel(inv.preferred_method)}` : null,
    inv.preferred_delivery ? `Send by ${deliveryLabel(inv.preferred_delivery).toLowerCase()}` : null,
  ].filter(Boolean);
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 py-2.5">
      <div className="min-w-0">
        <Link to="/invoices/$invoiceId" params={{ invoiceId: inv.id }} className="text-sm font-medium hover:text-brand block truncate">
          {inv.client_name} <span className="text-muted-foreground font-normal">· {inv.number}</span>
        </Link>
        {facts.length > 0 && <p className="text-xs text-muted-foreground truncate">{facts.join(" · ")}</p>}
      </div>
      <div className="flex items-center gap-1 shrink-0">
        <span className="text-sm tabular-nums font-medium">{money(inv.total_cents)}</span>
        <InvoiceActionsMenu invoice={{
          id: inv.id, number: inv.number, status: "draft", total_cents: inv.total_cents, balance_cents: inv.total_cents,
          issue_date: inv.issue_date, bundle_month: inv.bundle_month, client_name: inv.client_name, preferred_method: inv.preferred_method,
        }} />
      </div>
    </li>
  );
}

function Section({ title, icon, hint, total, items, monthly }: {
  title: string; icon: React.ReactNode; hint: string; total: number; items: ReadyInvoice[]; monthly: boolean;
}) {
  const shown = items.slice(0, 8);
  return (
    <section className="bg-card rounded-xl ring-1 ring-black/5 p-4 sm:p-5">
      <div className="flex items-center justify-between gap-3 mb-1">
        <h2 className="text-sm font-medium flex items-center gap-2">{icon}{title}</h2>
        <span className="text-sm tabular-nums text-muted-foreground">{items.length} · {money(total)}</span>
      </div>
      <p className="text-xs text-muted-foreground">{hint}</p>
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground mt-3">Nothing here right now.</p>
      ) : (
        <ul className="mt-2 divide-y divide-border/60">
          {shown.map((inv) => <Row key={inv.id} inv={inv} monthly={monthly} />)}
        </ul>
      )}
      {items.length > shown.length && (
        <Link to="/invoices" search={{ view: "draft" }} className="mt-2 inline-block text-xs text-brand hover:underline">
          See all {items.length} on the Invoices page →
        </Link>
      )}
    </section>
  );
}

/** Dashboard: drafts waiting to be reviewed, and month-end invoices still collecting cleanings. */
export function ReadyToInvoice() {
  const fn = useServerFn(getReadyToInvoice);
  const { data } = useQuery({ queryKey: ["ready-to-invoice"], queryFn: () => fn(), retry: false });
  if (!data) return null;
  return (
    <>
      <Section
        title="Ready to invoice"
        icon={<FileCheck2 className="size-4 text-brand" />}
        hint="Finished cleanings with a draft invoice waiting for you to review. Nothing is sent until you choose to send it."
        total={data.ready_cents} items={data.ready} monthly={false}
      />
      <Section
        title="Monthly billing in progress"
        icon={<CalendarClock className="size-4 text-muted-foreground" />}
        hint="Month-end clients. Each cleaning is added to one invoice, which becomes ready when the month is over."
        total={data.monthly_cents} items={data.monthly} monthly
      />
    </>
  );
}
