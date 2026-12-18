import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { addDays, addWeeks, format, startOfWeek } from "date-fns";
import { ArrowLeft, ChevronLeft, ChevronRight, Download } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { PageHeader } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  canManageTips,
  listTipPayroll,
  setTipsPaid,
  type TipRow,
  type TipStatus,
} from "@/lib/tips.functions";
import { downloadCsv } from "@/lib/csv";

export const Route = createFileRoute("/_authenticated/tips-payroll")({
  head: () => ({
    meta: [
      { title: "Weekly tip payroll — Wash Rinse Repeat" },
      {
        name: "description",
        content:
          "Weekly administrative tip allocations, totals, paid status and payroll reconciliation.",
      },
      { property: "og:title", content: "Weekly tip payroll — Wash Rinse Repeat" },
      {
        property: "og:description",
        content:
          "Weekly administrative tip allocations, totals, paid status and payroll reconciliation.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: TipPayrollPage,
});

const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;
const statusLabel = (status: TipStatus) =>
  status === "needs_review" ? "Needs Review" : status === "paid" ? "Paid" : "Pending Payroll";
const dateLabel = (value: string | null) =>
  value ? format(new Date(`${value}T12:00:00`), "MMM d, yyyy") : "—";

function TipPayrollPage() {
  const qc = useQueryClient();
  const [week, setWeek] = useState(() => startOfWeek(new Date(), { weekStartsOn: 1 }));
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [paidDate, setPaidDate] = useState(() => format(new Date(), "yyyy-MM-dd"));
  const weekStart = format(week, "yyyy-MM-dd");
  const permsFn = useServerFn(canManageTips);
  const listFn = useServerFn(listTipPayroll);
  const paidFn = useServerFn(setTipsPaid);
  const perms = useQuery({ queryKey: ["can-manage-tips"], queryFn: () => permsFn() });
  const isMgr = !!perms.data?.isManager;
  const query = useQuery({
    queryKey: ["tip-payroll", weekStart],
    queryFn: () => listFn({ data: { week_start: weekStart } }),
    enabled: isMgr,
  });
  const tips = useMemo(() => query.data ?? [], [query.data]);

  const groups = useMemo(() => {
    const map = new Map<string, { name: string; rows: TipRow[] }>();
    for (const tip of tips) {
      const key = tip.employee_id ?? "unassigned";
      const current = map.get(key) ?? {
        name: tip.employee_name ?? "Unassigned — review",
        rows: [],
      };
      current.rows.push(tip);
      map.set(key, current);
    }
    return [...map.entries()].sort(([, a], [, b]) => a.name.localeCompare(b.name));
  }, [tips]);

  const owed = (rows: TipRow[]) =>
    rows
      .filter((t) => t.distribution_status !== "paid")
      .reduce((sum, t) => sum + t.amount_cents, 0);
  const totalOwed = owed(tips);
  const allSelected = tips.length > 0 && tips.every((t) => selected.has(t.id));

  const changeWeek = (next: Date) => {
    setWeek(next);
    setSelected(new Set());
  };
  const toggle = (id: string, checked: boolean) => {
    setSelected((current) => {
      const next = new Set(current);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  };
  const toggleAll = (checked: boolean) =>
    setSelected(checked ? new Set(tips.map((t) => t.id)) : new Set());

  const paidMut = useMutation({
    mutationFn: (ids: string[]) => paidFn({ data: { ids, paid_out_date: paidDate } }),
    onSuccess: (result) => {
      qc.invalidateQueries({ queryKey: ["tip-payroll"] });
      qc.invalidateQueries({ queryKey: ["tips"] });
      setSelected(new Set());
      toast.success(`${result.count} ${result.count === 1 ? "tip" : "tips"} marked paid`);
    },
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : "Could not mark tips paid"),
  });

  const exportReport = () => {
    downloadCsv(
      `tip-payroll-${weekStart}.csv`,
      tips.map((t) => ({
        Employee: t.employee_name ?? "Unassigned — review",
        "Cleaning Date": t.clean_date ?? "",
        Property: t.property_name ?? "",
        Customer: t.client_name ?? "",
        Invoice: t.invoice_number ?? "",
        "Payment Received": t.received_date ?? "",
        "Payment Method": t.payment_method ?? "",
        "Total Tip": ((t.total_tip_cents ?? t.amount_cents) / 100).toFixed(2),
        "Employee Allocation": (t.amount_cents / 100).toFixed(2),
        "Payroll Period": t.payroll_period_start ?? weekStart,
        Status: statusLabel(t.distribution_status),
        "Date Paid": t.paid_out_date ?? "",
        "Administrative Notes": t.note ?? "",
      })),
    );
  };

  return (
    <>
      <PageHeader
        title="Weekly tip payroll"
        subtitle="Monday–Sunday allocations for payroll reconciliation. QuickBooks is never changed automatically."
        action={
          <Button asChild variant="outline">
            <Link to="/tips">
              <ArrowLeft className="size-4" /> Tip tracker
            </Link>
          </Button>
        }
      />
      <div className="mx-auto w-full max-w-7xl space-y-5 px-4 py-6 md:px-8">
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="icon"
            variant="outline"
            aria-label="Previous payroll week"
            onClick={() => changeWeek(addWeeks(week, -1))}
          >
            <ChevronLeft className="size-4" />
          </Button>
          <div className="min-w-56 text-center font-medium">
            {format(week, "MMM d, yyyy")} – {format(addDays(week, 6), "MMM d, yyyy")}
          </div>
          <Button
            size="icon"
            variant="outline"
            aria-label="Next payroll week"
            onClick={() => changeWeek(addWeeks(week, 1))}
          >
            <ChevronRight className="size-4" />
          </Button>
          <Button
            variant="outline"
            className="ml-auto"
            disabled={!tips.length}
            onClick={exportReport}
          >
            <Download className="size-4" /> Export CSV
          </Button>
        </div>

        {perms.isLoading || (isMgr && query.isLoading) ? (
          <p className="text-sm text-muted-foreground">Loading payroll tips…</p>
        ) : null}
        {perms.data && !isMgr ? (
          <p className="rounded-lg border border-border/60 p-4 text-sm">
            Only owners and people an owner has given financial access can view payroll tips.
          </p>
        ) : null}
        {query.error ? (
          <p className="text-sm text-destructive">
            {query.error instanceof Error ? query.error.message : "Could not load payroll tips"}
          </p>
        ) : null}

        {isMgr && !query.isLoading ? (
          <>
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="rounded-xl border border-border/60 p-4">
                <div className="text-sm text-muted-foreground">Total owed</div>
                <div className="text-2xl font-semibold">{money(totalOwed)}</div>
              </div>
              <div className="rounded-xl border border-border/60 p-4">
                <div className="text-sm text-muted-foreground">All allocations this week</div>
                <div className="text-2xl font-semibold">
                  {money(tips.reduce((sum, t) => sum + t.amount_cents, 0))}
                </div>
              </div>
              <div className="rounded-xl border border-border/60 p-4">
                <div className="text-sm text-muted-foreground">People</div>
                <div className="text-2xl font-semibold">{groups.length}</div>
              </div>
            </div>

            <div className="flex flex-wrap items-end gap-3 rounded-xl border border-border/60 p-4">
              <div>
                <Label htmlFor="tip-paid-date">Date paid</Label>
                <Input
                  id="tip-paid-date"
                  type="date"
                  value={paidDate}
                  onChange={(e) => setPaidDate(e.target.value)}
                />
              </div>
              <Button
                disabled={!selected.size || paidMut.isPending}
                onClick={() => paidMut.mutate([...selected])}
              >
                Mark selected paid ({selected.size})
              </Button>
              <label className="ml-auto flex items-center gap-2 text-sm">
                <Checkbox
                  aria-label="Select all payroll tips"
                  checked={allSelected}
                  onCheckedChange={(v) => toggleAll(!!v)}
                />{" "}
                Select all
              </label>
            </div>

            {!tips.length ? (
              <p className="rounded-xl border border-border/60 p-8 text-center text-sm text-muted-foreground">
                No tips in this payroll week.
              </p>
            ) : null}
            {groups.map(([key, group]) => (
              <section key={key} className="overflow-hidden rounded-xl border border-border/60">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 bg-muted/30 px-4 py-3">
                  <h2 className="font-semibold">{group.name}</h2>
                  <div className="text-sm">
                    Owed: <strong>{money(owed(group.rows))}</strong>
                  </div>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[880px] text-sm">
                    <thead className="border-b border-border/60 text-left text-xs text-muted-foreground">
                      <tr>
                        <th className="w-10 p-3"></th>
                        <th className="p-3">Cleaning</th>
                        <th className="p-3">Property</th>
                        <th className="p-3">Customer / invoice</th>
                        <th className="p-3">Received / method</th>
                        <th className="p-3 text-right">Allocation</th>
                        <th className="p-3">Status</th>
                        <th className="p-3">Date paid</th>
                        <th className="p-3"></th>
                      </tr>
                    </thead>
                    <tbody>
                      {group.rows.map((t) => (
                        <tr key={t.id} className="border-b border-border/40 last:border-0">
                          <td className="p-3">
                            <Checkbox
                              aria-label={`Select ${t.employee_name ?? "unassigned"} tip`}
                              checked={selected.has(t.id)}
                              onCheckedChange={(v) => toggle(t.id, !!v)}
                            />
                          </td>
                          <td className="p-3">{dateLabel(t.clean_date)}</td>
                          <td className="p-3">{t.property_name ?? "—"}</td>
                          <td className="p-3">
                            {t.client_name ?? "—"}
                            {t.invoice_number ? (
                              <div className="text-xs text-muted-foreground">
                                Invoice {t.invoice_number}
                              </div>
                            ) : null}
                          </td>
                          <td className="p-3">
                            {dateLabel(t.received_date)}
                            <div className="text-xs capitalize text-muted-foreground">
                              {t.payment_method ?? "—"}
                            </div>
                          </td>
                          <td className="p-3 text-right font-medium">
                            {money(t.amount_cents)}
                            <div className="text-xs font-normal text-muted-foreground">
                              of {money(t.total_tip_cents ?? t.amount_cents)}
                            </div>
                          </td>
                          <td className="p-3">{statusLabel(t.distribution_status)}</td>
                          <td className="p-3">{dateLabel(t.paid_out_date)}</td>
                          <td className="p-3 text-right">
                            {t.distribution_status !== "paid" ? (
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={paidMut.isPending}
                                onClick={() => paidMut.mutate([t.id])}
                              >
                                Mark paid
                              </Button>
                            ) : null}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            ))}
          </>
        ) : null}
      </div>
    </>
  );
}
