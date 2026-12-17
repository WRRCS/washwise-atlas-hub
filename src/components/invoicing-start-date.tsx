import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Archive, Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import {
  getInvoicingStatus, previewInvoicingActivation, setInvoicingActivationDate, getHistoricalBackup, archiveHistoricalDrafts,
  type ActivationPreview,
} from "@/lib/invoicing-activation.functions";
import { amIOwner } from "@/lib/entities.functions";
import { invoicingState } from "@/lib/invoice-rules";
import { formatDate } from "@/lib/invoice-email";
import { downloadCsv } from "@/lib/csv";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const money = (cents: number) => `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function Figures({ p }: { p: ActivationPreview }) {
  const rows: [string, string][] = [
    ["Unsent draft invoices that the clean-up would archive", `${p.drafts.count} · ${money(p.drafts.cents)}`],
    ["Sent invoices flagged for your review (left exactly as they are)", `${p.sent.count} · ${money(p.sent.cents)} owed`],
    ["Paid invoices flagged for your review (left exactly as they are)", `${p.paid.count} · ${money(p.paid.cents)}`],
    ["Finished cleanings before this date with no invoice (none will be created)", String(p.uninvoiced_before)],
    ["Finished cleanings on or after this date with no invoice (a draft is created for each)", String(p.to_generate)],
    ["Invoices that stay in your totals", String(p.kept_active)],
  ];
  return (
    <div className="space-y-2">
      <dl className="rounded-lg bg-muted/50 divide-y divide-border/60 text-sm">
        {rows.map(([label, value]) => (
          <div key={label} className="grid grid-cols-[minmax(0,1fr)_auto] gap-3 px-4 py-2">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="font-medium tabular-nums whitespace-nowrap">{value}</dd>
          </div>
        ))}
      </dl>
      {p.mixed > 0 && (
        <p className="text-xs text-warning">
          {plural(p.mixed, "of these earlier invoices also covers", "of these earlier invoices also cover")} a cleaning on or after this date. The whole invoice is
          treated as historical, and those cleanings are not invoiced again.
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        All {p.payments} payment records and {p.tips} tip records are kept unchanged, along with every appointment, photo, timesheet, employee and client record.
      </p>
    </div>
  );
}

/** Business Settings: choose the official invoicing start date, review it, then run the one-time clean-up. */
export function InvoicingStartDate() {
  const qc = useQueryClient();
  const statusFn = useServerFn(getInvoicingStatus);
  const previewFn = useServerFn(previewInvoicingActivation);
  const setFn = useServerFn(setInvoicingActivationDate);
  const backupFn = useServerFn(getHistoricalBackup);
  const archiveFn = useServerFn(archiveHistoricalDrafts);
  const ownerFn = useServerFn(amIOwner);

  const { data: status, error } = useQuery({ queryKey: ["invoicing-status"], queryFn: () => statusFn(), retry: false });
  const { data: who } = useQuery({ queryKey: ["am-i-owner"], queryFn: () => ownerFn() });
  const isOwner = !!who?.isOwner;

  const [date, setDate] = useState("");
  useEffect(() => { if (status) setDate(status.active_date ?? ""); }, [status]);

  const [review, setReview] = useState<ActivationPreview | null>(null);
  const [reviewed, setReviewed] = useState(false);
  const [cleanupOpen, setCleanupOpen] = useState(false);
  const [downloaded, setDownloaded] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);

  const fail = (e: unknown, fallback: string) => toast.error(e instanceof Error ? e.message : fallback);
  const run = async (work: () => Promise<void>, fallback: string) => {
    setBusy(true);
    try { await work(); } catch (e) { fail(e, fallback); } finally { setBusy(false); }
  };

  if (error) return null; // cleaners and other viewers without invoice access see nothing here
  const state = invoicingState(status?.active_date, status?.today);
  const active = status?.active_date ?? null;
  const pill = !status ? "…" : state === "paused" ? "Not chosen" : state === "scheduled" ? `Starts ${formatDate(active!)}` : `Active since ${formatDate(active!)}`;

  return (
    <section className="bg-card rounded-xl ring-1 ring-black/5 p-5 space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-medium">Official invoicing start date</h2>
        <span className={`px-2 py-0.5 rounded-full text-[11px] font-medium whitespace-nowrap ${state === "active" ? "bg-success/15 text-success" : state === "scheduled" ? "bg-warning/15 text-warning" : "bg-muted text-muted-foreground"}`}>
          {pill}
        </span>
      </div>
      <p className="text-sm text-muted-foreground">
        The first cleaning date that WRRCS invoices for real. Cleanings before it are historical: their invoices are flagged, left out of balances,
        money owed, past due, revenue, reports and what clients see, and are never invoiced again.
      </p>
      <p className="text-sm text-muted-foreground">
        {state === "paused"
          ? "No date is chosen, so finishing a cleaning does not create an invoice. Scheduling and completing cleanings work as usual."
          : state === "scheduled"
            ? `Until ${formatDate(active!)}, finishing a cleaning does not create an invoice. From that date on, each finished cleaning gets its draft automatically.`
            : "Each finished cleaning on or after this date gets its draft invoice automatically."}
      </p>

      <div className="flex flex-wrap items-end gap-3 pt-1">
        <div className="space-y-1">
          <Label htmlFor="inv-start-date" className="text-xs">Start date</Label>
          <Input id="inv-start-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} className="w-48" disabled={!isOwner} />
        </div>
        <Button
          variant="outline"
          disabled={!isOwner || busy || !DATE.test(date)}
          onClick={() => run(async () => { setReviewed(false); setReview(await previewFn({ data: { date } })); }, "Could not load the review")}
        >
          Review this date
        </Button>
        {active && isOwner && (
          <button
            type="button"
            disabled={busy}
            className="text-sm text-muted-foreground hover:text-foreground underline underline-offset-4 disabled:opacity-50 pb-2"
            onClick={() => {
              if (!confirm("Clear the start date? Automatic invoices pause again and no invoice is treated as historical. Archived drafts stay archived.")) return;
              void run(async () => { await setFn({ data: { date: null } }); toast.success("Start date cleared"); await qc.invalidateQueries(); }, "Could not clear the date");
            }}
          >
            Clear date
          </button>
        )}
      </div>
      {!isOwner && who && <p className="text-xs text-muted-foreground">Only an owner can choose or change this date.</p>}

      {active && status && (
        <div className="border-t border-border/60 pt-3 space-y-2">
          <h3 className="text-sm font-medium">One-time clean-up of earlier draft invoices</h3>
          {status.cleanup_at && (
            <p className="text-sm text-muted-foreground">
              Run on {formatDate(status.cleanup_at.slice(0, 10))}: {plural(status.cleanup_count ?? 0, "draft", "drafts")} archived. They can be restored from the Archived tab on Invoices.
            </p>
          )}
          <p className="text-sm text-muted-foreground">
            {status.drafts.count > 0
              ? `${plural(status.drafts.count, "unsent draft", "unsent drafts")} from before ${formatDate(active)} (${money(status.drafts.cents)}) can be archived.`
              : "There are no earlier draft invoices waiting to be archived."}
            {" "}{status.sent.count + status.paid.count > 0 && `${plural(status.sent.count, "sent invoice", "sent invoices")} and ${plural(status.paid.count, "paid invoice", "paid invoices")} are flagged for review on the Invoices page.`}
          </p>
          {isOwner && status.drafts.count > 0 && (
            <Button variant="outline" disabled={busy} onClick={() => { setDownloaded(false); setConfirmed(false); setCleanupOpen(true); }}>
              <Archive className="size-4 mr-1.5" /> Review and archive…
            </Button>
          )}
        </div>
      )}

      <Dialog open={!!review} onOpenChange={(v) => !v && setReview(null)}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Start invoicing on {review?.date ? formatDate(review.date) : ""}?</DialogTitle>
            <DialogDescription>
              This flags earlier invoices as historical. It archives nothing, changes no invoice, payment or tip, and contacts nobody. You can change or clear the date later.
            </DialogDescription>
          </DialogHeader>
          {review && <Figures p={review} />}
          <label className="flex items-start gap-2 text-sm">
            <Checkbox checked={reviewed} onCheckedChange={(v) => setReviewed(v === true)} className="mt-0.5" />
            <span>I've reviewed these figures and want this to be the official start date.</span>
          </label>
          <DialogFooter>
            <Button variant="outline" onClick={() => setReview(null)} disabled={busy}>Cancel</Button>
            <Button
              disabled={busy || !reviewed || !review?.date}
              className="bg-brand text-brand-foreground hover:opacity-90"
              onClick={() => run(async () => {
                const r = await setFn({ data: { date: review!.date } });
                toast.success(`Start date saved. ${plural(r.flagged, "earlier invoice", "earlier invoices")} flagged${r.created ? `, ${plural(r.created, "draft", "drafts")} created` : ""}.`);
                setReview(null);
                await qc.invalidateQueries();
              }, "Could not save the start date")}
            >
              {busy ? "Saving…" : "Set start date"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={cleanupOpen} onOpenChange={(v) => !v && setCleanupOpen(false)}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Archive earlier draft invoices</DialogTitle>
            <DialogDescription>
              Archives only unsent, unpaid drafts for cleanings before {active ? formatDate(active) : ""}. They are kept on record and can be restored. Nothing goes to any client.
            </DialogDescription>
          </DialogHeader>
          {status && <Figures p={status} />}
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="outline" disabled={busy} onClick={() => run(async () => {
              const rows = await backupFn();
              if (!rows.length) { toast.error("There are no historical invoices to back up."); return; }
              downloadCsv(`wrrcs-historical-invoices-backup-before-${active}.csv`, rows);
              setDownloaded(true);
            }, "Could not create the backup")}>
              <Download className="size-4 mr-1.5" /> Download backup
            </Button>
            {downloaded && <span className="text-xs text-success">Backup saved to your downloads</span>}
          </div>
          <label className="flex items-start gap-2 text-sm">
            <Checkbox checked={confirmed} disabled={!downloaded} onCheckedChange={(v) => setConfirmed(v === true)} className="mt-0.5" />
            <span>I've saved the backup and want to archive these {status?.drafts.count ?? 0} drafts.</span>
          </label>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCleanupOpen(false)} disabled={busy}>Cancel</Button>
            <Button
              disabled={busy || !downloaded || !confirmed || !status?.drafts.count}
              className="bg-brand text-brand-foreground hover:opacity-90"
              onClick={() => run(async () => {
                const r = await archiveFn({ data: { expected_count: status!.drafts.count } });
                toast.success(`${plural(r.count, "draft", "drafts")} archived`);
                setCleanupOpen(false);
                await qc.invalidateQueries();
              }, "Could not archive")}
            >
              <Archive className="size-4 mr-1.5" /> {busy ? "Archiving…" : `Archive ${status?.drafts.count ?? 0} drafts`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
