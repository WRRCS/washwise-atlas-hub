import { useT, dateLocaleOpts } from "@/lib/i18n";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useMemo, useState } from "react";
import { addMonths, format, startOfMonth } from "date-fns";
import { CalendarIcon, ChevronLeft, ChevronRight, Eye, Pencil, Plus, Users } from "lucide-react";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { PageHeader } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  listTips,
  assignTip,
  addManualTip,
  canManageTips,
  updateTip,
  releaseTip,
  setTipStatus,
  correctTipAllocations,
  type TipRow,
  type TipStatus,
} from "@/lib/tips.functions";
import { listEmployees, listClients } from "@/lib/entities.functions";

function DatePick({
  value,
  onChange,
  id,
}: {
  value: string;
  onChange: (v: string) => void;
  id?: string;
}) {
  const [open, setOpen] = useState(false);
  const date = value ? new Date(value + "T12:00:00") : undefined;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          className={cn(
            "w-full justify-start text-left font-normal",
            !date && "text-muted-foreground",
          )}
        >
          <CalendarIcon className="size-4" />
          {date ? format(date, "MMM d, yyyy", dateLocaleOpts()) : <span>Pick a date</span>}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-auto p-0" align="start">
        <Calendar
          mode="single"
          selected={date}
          defaultMonth={date}
          onSelect={(d) => {
            if (d) {
              onChange(format(d, "yyyy-MM-dd"));
              setOpen(false);
            }
          }}
          initialFocus
          className="pointer-events-auto p-3"
        />
      </PopoverContent>
    </Popover>
  );
}

export const Route = createFileRoute("/_authenticated/tips")({
  head: () => ({
    meta: [
      { title: "Tip tracker — Wash Rinse Repeat" },
      {
        name: "description",
        content: "Administrative payment-tip review, employee release and payroll tracking.",
      },
      { property: "og:title", content: "Tip tracker — Wash Rinse Repeat" },
      {
        property: "og:description",
        content: "Administrative payment-tip review, employee release and payroll tracking.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: TipsPage,
});

const money = (c: number) => `$${(c / 100).toFixed(2)}`;
const statusLabel = (status: TipStatus) =>
  status === "needs_review" ? "Needs Review" : status === "paid" ? "Paid" : "Pending Payroll";
const shortDate = (value: string | null) =>
  value ? format(new Date(`${value}T12:00:00`), "MMM d, yyyy", dateLocaleOpts()) : "—";

function TipsPage() {
  const qc = useQueryClient();
  const [month, setMonth] = useState(() => startOfMonth(new Date()));
  const tr = useT();
  const from = format(month, "yyyy-MM-dd");
  const to = format(addMonths(month, 1), "yyyy-MM-dd");
  const tipsFn = useServerFn(listTips);
  const permsFn = useServerFn(canManageTips);
  const empFn = useServerFn(listEmployees);
  const assignFn = useServerFn(assignTip);
  const addFn = useServerFn(addManualTip);
  const clientsFn = useServerFn(listClients);
  const releaseFn = useServerFn(releaseTip);
  const statusFn = useServerFn(setTipStatus);
  const updFn = useServerFn(updateTip);
  const correctFn = useServerFn(correctTipAllocations);

  const { data: perms } = useQuery({ queryKey: ["can-manage-tips"], queryFn: () => permsFn() });
  const isMgr = !!perms?.isManager;
  const {
    data: tips = [],
    isLoading,
    error,
  } = useQuery({ queryKey: ["tips", from], queryFn: () => tipsFn({ data: { from, to } }) });
  const { data: employees = [] } = useQuery({
    queryKey: ["employees"],
    queryFn: () => empFn(),
    enabled: isMgr,
  });
  const { data: clients = [] } = useQuery({
    queryKey: ["clients-for-tips"],
    queryFn: () => clientsFn(),
    enabled: isMgr,
  });
  const employeeOptions = employees as Array<{
    id: string;
    full_name: string | null;
    role: string;
  }>;
  const clientOptions = clients as Array<{
    id: string;
    first_name: string | null;
    last_name: string | null;
  }>;

  const totals = useMemo(() => {
    const m = new Map<string, { name: string; cents: number; count: number }>();
    for (const t of tips) {
      const key = t.employee_id ?? "unassigned";
      const current = m.get(key) ?? { name: t.employee_name ?? "Unassigned", cents: 0, count: 0 };
      current.cents += t.amount_cents;
      current.count += 1;
      m.set(key, current);
    }
    return [...m.values()].sort((a, b) => b.cents - a.cents);
  }, [tips]);
  const grand = tips.reduce((sum, t) => sum + t.amount_cents, 0);
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["tips"] });
    qc.invalidateQueries({ queryKey: ["tip-payroll"] });
  };

  const assignMut = useMutation({
    mutationFn: (v: { id: string; employee_id: string }) => assignFn({ data: v }),
    onSuccess: () => {
      refresh();
      toast.success("Tip assigned; release it separately when ready");
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not assign"),
  });
  const releaseMut = useMutation({
    mutationFn: (id: string) => releaseFn({ data: { id } }),
    onSuccess: () => {
      refresh();
      toast.success("Released to this cleaner’s My Tips; no notification sent");
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not release tip"),
  });
  const statusMut = useMutation({
    mutationFn: (v: { id: string; status: TipStatus }) =>
      statusFn({
        data: {
          id: v.id,
          status: v.status,
          paid_out_date: v.status === "paid" ? format(new Date(), "yyyy-MM-dd") : null,
        },
      }),
    onSuccess: refresh,
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not update status"),
  });

  const [addOpen, setAddOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const [clientId, setClientId] = useState("");
  const [propertyName, setPropertyName] = useState("");
  const [cleanDate, setCleanDate] = useState("");
  const [receivedDate, setReceivedDate] = useState(() => format(new Date(), "yyyy-MM-dd"));
  const addMut = useMutation({
    mutationFn: () =>
      addFn({
        data: {
          amount_cents: Math.round(parseFloat(amount) * 100),
          employee_ids: picked,
          note: note || undefined,
          client_id: clientId || undefined,
          property_name: propertyName || undefined,
          clean_date: cleanDate || undefined,
          received_date: receivedDate || undefined,
        },
      }),
    onSuccess: () => {
      refresh();
      setAddOpen(false);
      setAmount("");
      setPicked([]);
      setNote("");
      setClientId("");
      setPropertyName("");
      setCleanDate("");
      setReceivedDate(format(new Date(), "yyyy-MM-dd"));
      toast.success("Cash tip recorded");
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not save"),
  });

  type DistributionState = {
    payment_id: string;
    total_cents: number;
    note: string;
    rows: Array<{ employee_id: string; amount: string }>;
  };
  const [distribution, setDistribution] = useState<DistributionState | null>(null);
  const openDistribution = (tip: TipRow) => {
    if (!tip.payment_id) return;
    const rows = tips
      .filter((t) => t.payment_id === tip.payment_id)
      .map((t) => ({
        employee_id: t.employee_id ?? "",
        amount: (t.amount_cents / 100).toFixed(2),
      }));
    setDistribution({
      payment_id: tip.payment_id,
      total_cents:
        tip.total_tip_cents ??
        rows.reduce((sum, row) => sum + Math.round(parseFloat(row.amount) * 100), 0),
      note: "",
      rows,
    });
  };
  const correctMut = useMutation({
    mutationFn: () =>
      correctFn({
        data: {
          payment_id: distribution!.payment_id,
          employee_ids: distribution!.rows.map((row) => row.employee_id),
          amount_cents: distribution!.rows.map((row) => Math.round(parseFloat(row.amount) * 100)),
          note: distribution!.note || undefined,
        },
      }),
    onSuccess: () => {
      refresh();
      setDistribution(null);
      toast.success("Distribution corrected; release each allocation when ready");
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not correct distribution"),
  });

  type EditState = {
    id: string;
    amount: string;
    employee_id: string;
    client_id: string;
    property_name: string;
    clean_date: string;
    received_date: string;
    note: string;
    status: TipStatus;
    paid_out_date: string;
    eligible_employee_ids: string[];
  };
  const [edit, setEdit] = useState<EditState | null>(null);
  const openEdit = (t: TipRow) =>
    setEdit({
      id: t.id,
      amount: (t.amount_cents / 100).toFixed(2),
      employee_id: t.employee_id ?? "",
      client_id: t.client_id ?? "",
      property_name: t.property_name ?? "",
      clean_date: t.clean_date ?? "",
      received_date: t.received_date ?? format(new Date(t.created_at), "yyyy-MM-dd"),
      note: t.note ?? "",
      status: t.distribution_status,
      paid_out_date: t.paid_out_date ?? "",
      eligible_employee_ids: t.eligible_employee_ids,
    });
  const editMut = useMutation({
    mutationFn: () =>
      updFn({
        data: {
          id: edit!.id,
          amount_cents: Math.round(parseFloat(edit!.amount) * 100),
          employee_id: edit!.employee_id || null,
          client_id: edit!.client_id || null,
          property_name: edit!.property_name || null,
          clean_date: edit!.clean_date || null,
          received_date: edit!.received_date || undefined,
          note: edit!.note || null,
          distribution_status: edit!.status,
          paid_out_date:
            edit!.status === "paid"
              ? edit!.paid_out_date || format(new Date(), "yyyy-MM-dd")
              : null,
        },
      }),
    onSuccess: () => {
      refresh();
      setEdit(null);
      toast.success("Tip updated");
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not save"),
  });

  const distributionAllocated =
    distribution?.rows.reduce(
      (sum, row) =>
        sum +
        (Number.isFinite(parseFloat(row.amount)) ? Math.round(parseFloat(row.amount) * 100) : 0),
      0,
    ) ?? 0;
  const distributionValid =
    !!distribution &&
    distribution.rows.length > 0 &&
    distribution.rows.every(
      (row) =>
        row.employee_id && Number.isFinite(parseFloat(row.amount)) && parseFloat(row.amount) >= 0,
    ) &&
    new Set(distribution.rows.map((row) => row.employee_id)).size === distribution.rows.length &&
    distributionAllocated === distribution.total_cents &&
    distributionAllocated > 0;

  return (
    <>
      <PageHeader
        title={tr(isMgr ? "Tip tracker" : "My tips")}
        subtitle={tr(
          isMgr
            ? "Review payment tips privately, release allocations to cleaners, and track weekly payroll."
            : "Only tips released by the office appear here.",
        )}
      />
      <div className="mx-auto w-full max-w-7xl space-y-6 px-4 py-6 md:px-8">
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="icon"
            variant="outline"
            onClick={() => setMonth(addMonths(month, -1))}
            aria-label={tr("Previous month")}
          >
            <ChevronLeft className="size-4" />
          </Button>
          <div className="min-w-32 text-center font-medium">
            {format(month, "LLLL yyyy", dateLocaleOpts())}
          </div>
          <Button
            size="icon"
            variant="outline"
            onClick={() => setMonth(addMonths(month, 1))}
            aria-label={tr("Next month")}
          >
            <ChevronRight className="size-4" />
          </Button>
          <div className="ml-auto text-sm">
            {tr("Total:")} <span className="font-semibold">{money(grand)}</span>
          </div>
          {isMgr ? (
            <>
              <Button asChild variant="outline">
                <Link to="/tips-payroll">Weekly payroll</Link>
              </Button>
              <Button
                size="sm"
                className="bg-brand text-brand-foreground hover:opacity-90"
                onClick={() => setAddOpen(true)}
              >
                <Plus className="size-4" /> Add cash tip
              </Button>
            </>
          ) : null}
        </div>

        {totals.length > 0 ? (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {totals.map((t) => (
              <div key={t.name} className="rounded-xl border border-border/60 p-4">
                <div className="text-sm text-muted-foreground">{t.name}</div>
                <div className="text-2xl font-semibold">{money(t.cents)}</div>
                <div className="text-xs text-muted-foreground">
                  {t.count} {tr(t.count === 1 ? "tip" : "tips")}
                </div>
              </div>
            ))}
          </div>
        ) : null}

        <div className="overflow-x-auto rounded-xl border border-border/60">
          <table className={cn("w-full text-sm", isMgr && "min-w-[960px] text-[13px] [&_th]:px-2 [&_td]:px-2 [&_th]:whitespace-nowrap")}>
            <thead className="border-b border-border/60 text-left text-muted-foreground">
              <tr>
                <th className="p-3">{tr("Received")}</th>
                <th className="p-3">{tr("Date of clean")}</th>
                <th className="p-3">{tr("Cleaner")}</th>
                <th className="p-3">{tr("Client")}</th>
                {isMgr ? (
                  <>
                    <th className="p-3">Property</th>
                    <th className="p-3">From / method</th>
                    <th className="p-3 text-right">Total tip</th>
                  </>
                ) : (
                  <th className="p-3">{tr("From")}</th>
                )}
                <th className="p-3 text-right">{tr("Amount")}</th>
                <th className="p-3">{tr("Status")}</th>
                <th className="p-3">{tr("Date paid out")}</th>
                {isMgr ? (
                  <>
                    <th className="p-3">Employee view</th>
                    <th className="p-3 w-10"></th>
                  </>
                ) : null}
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr>
                  <td className="p-3" colSpan={12}>
                    {tr("Loading…")}
                  </td>
                </tr>
              ) : null}
              {error ? (
                <tr>
                  <td className="p-3 text-destructive" colSpan={12}>
                    {(error as Error).message}
                  </td>
                </tr>
              ) : null}
              {!isLoading && !error && tips.length === 0 ? (
                <tr>
                  <td className="p-3 text-muted-foreground" colSpan={12}>
                    {tr("No tips this month.")}
                  </td>
                </tr>
              ) : null}
              {tips.map((t) => (
                <tr key={t.id} className="border-b border-border/40 last:border-0">
                  <td className="p-3">{shortDate(t.received_date)}</td>
                  <td className="p-3">{shortDate(t.clean_date)}</td>
                  <td className="p-3">
                    {t.employee_id ? (
                      t.employee_name
                    ) : isMgr ? (
                      <select
                        aria-label="Assign unassigned tip"
                        className="rounded-md border bg-background px-2 py-1"
                        value=""
                        onChange={(e) =>
                          e.target.value &&
                          assignMut.mutate({ id: t.id, employee_id: e.target.value })
                        }
                      >
                        <option value="">Assign to…</option>
                        {employeeOptions
                          .filter((e) => e.role === "employee")
                          .map((e) => (
                            <option key={e.id} value={e.id}>
                              {e.full_name}
                            </option>
                          ))}
                      </select>
                    ) : (
                      tr("Unassigned")
                    )}
                  </td>
                  <td className="p-3">{t.client_name ?? "—"}</td>
                  {isMgr ? (
                    <>
                      <td className="p-3">{t.property_name ?? "—"}</td>
                      <td className="p-3 text-muted-foreground">
                        {t.source === "manual"
                          ? tr("Cash")
                          : `${tr("Invoice")} ${t.invoice_number ?? ""}`}
                        <div className="text-xs capitalize">{t.payment_method ?? ""}</div>
                      </td>
                      <td className="p-3 text-right">
                        {money(t.total_tip_cents ?? t.amount_cents)}
                      </td>
                    </>
                  ) : (
                    <td className="p-3 text-muted-foreground">
                      {t.source === "manual"
                        ? tr("Cash")
                        : `${tr("Invoice")} ${t.invoice_number ?? ""}`}
                    </td>
                  )}
                  <td className="p-3 text-right font-medium">{money(t.amount_cents)}</td>
                  <td className="p-3">
                    {isMgr ? (
                      <select
                        aria-label={`Status for ${t.employee_name ?? "unassigned"} tip`}
                        className="rounded-md border bg-background px-2 py-1"
                        value={t.distribution_status}
                        disabled={statusMut.isPending}
                        onChange={(e) =>
                          statusMut.mutate({ id: t.id, status: e.target.value as TipStatus })
                        }
                      >
                        <option value="needs_review">Needs Review</option>
                        <option value="pending_payroll">Pending Payroll</option>
                        <option value="paid">Paid</option>
                      </select>
                    ) : (
                      tr(statusLabel(t.distribution_status))
                    )}
                  </td>
                  <td className="p-3">{shortDate(t.paid_out_date)}</td>
                  {isMgr ? (
                    <>
                      <td className="p-3">
                        {t.source === "manual" ? (
                          <span className="text-xs text-muted-foreground">Visible (cash)</span>
                        ) : t.employee_released ? (
                          <span className="text-xs font-medium">Released</span>
                        ) : (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={!t.employee_id || releaseMut.isPending}
                            title={
                              !t.employee_id
                                ? "Assign a cleaner first"
                                : "Show this allocation in the cleaner’s My Tips"
                            }
                            onClick={() => releaseMut.mutate(t.id)}
                          >
                            <Eye className="size-3.5" /> Release
                          </Button>
                        )}
                      </td>
                      <td className="p-3">
                        <div className="flex">
                          {t.payment_id ? (
                            <Button
                              size="icon"
                              variant="ghost"
                              aria-label="Edit whole distribution"
                              onClick={() => openDistribution(t)}
                            >
                              <Users className="size-4" />
                            </Button>
                          ) : null}
                          <Button
                            size="icon"
                            variant="ghost"
                            aria-label="Edit tip"
                            onClick={() => openEdit(t)}
                          >
                            <Pencil className="size-4" />
                          </Button>
                        </div>
                      </td>
                    </>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add cash tip</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-1">
              <Label htmlFor="tip-amt">Total tip ($)</Label>
              <Input
                id="tip-amt"
                type="number"
                min="0"
                step="0.01"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="tip-received">Date tip came in</Label>
              <DatePick id="tip-received" value={receivedDate} onChange={setReceivedDate} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label htmlFor="tip-client">Client</Label>
                <select
                  id="tip-client"
                  className="h-9 w-full rounded-md border bg-background px-2 text-sm"
                  value={clientId}
                  onChange={(e) => setClientId(e.target.value)}
                >
                  <option value="">Choose client…</option>
                  {clientOptions.map((c) => (
                    <option key={c.id} value={c.id}>
                      {`${c.first_name ?? ""} ${c.last_name ?? ""}`.trim()}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="tip-date">Date of clean</Label>
                <Input
                  id="tip-date"
                  type="date"
                  value={cleanDate}
                  onChange={(e) => setCleanDate(e.target.value)}
                />
              </div>
            </div>
            <div className="space-y-1">
              <Label htmlFor="tip-property">Property</Label>
              <Input
                id="tip-property"
                value={propertyName}
                onChange={(e) => setPropertyName(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label>Split evenly between employees</Label>
              <div className="max-h-48 space-y-1 overflow-y-auto">
                {employeeOptions
                  .filter((e) => e.role === "employee")
                  .map((e) => (
                    <label key={e.id} className="flex cursor-pointer items-center gap-2 text-sm">
                      <Checkbox
                        checked={picked.includes(e.id)}
                        onCheckedChange={(v) =>
                          setPicked((p) => (v ? [...p, e.id] : p.filter((x) => x !== e.id)))
                        }
                      />
                      {e.full_name}
                    </label>
                  ))}
              </div>
            </div>
            <div className="space-y-1">
              <Label htmlFor="tip-note">Administrative note (optional)</Label>
              <Input id="tip-note" value={note} onChange={(e) => setNote(e.target.value)} />
            </div>
            <p className="text-xs text-muted-foreground">
              Hand-entered cash tips keep their existing behavior and appear in the selected
              cleaners’ My Tips immediately.
            </p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAddOpen(false)}>
              Cancel
            </Button>
            <Button
              className="bg-brand text-brand-foreground hover:opacity-90"
              disabled={!(parseFloat(amount) > 0) || !picked.length || addMut.isPending}
              onClick={() => addMut.mutate()}
            >
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!distribution} onOpenChange={(open) => !open && setDistribution(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit whole tip distribution</DialogTitle>
          </DialogHeader>
          {distribution ? (
            <div className="space-y-4">
              <p className="text-sm text-muted-foreground">
                Use this for allocation corrections or a customer-designated tip. The full amount is{" "}
                {money(distribution.total_cents)}. Every corrected allocation becomes private again
                until released.
              </p>
              {distribution.rows.map((row, index) => (
                <div
                  key={index}
                  className="grid grid-cols-[minmax(0,1fr)_110px_auto] items-end gap-2"
                >
                  <div className="space-y-1">
                    <Label htmlFor={`distribution-employee-${index}`}>Employee</Label>
                    <select
                      id={`distribution-employee-${index}`}
                      className="h-9 w-full rounded-md border bg-background px-2 text-sm"
                      value={row.employee_id}
                      onChange={(e) =>
                        setDistribution({
                          ...distribution,
                          rows: distribution.rows.map((r, i) =>
                            i === index ? { ...r, employee_id: e.target.value } : r,
                          ),
                        })
                      }
                    >
                      <option value="">Choose…</option>
                      {employeeOptions
                        .filter((e) => e.role === "employee")
                        .map((e) => (
                          <option key={e.id} value={e.id}>
                            {e.full_name}
                          </option>
                        ))}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor={`distribution-amount-${index}`}>Amount ($)</Label>
                    <Input
                      id={`distribution-amount-${index}`}
                      type="number"
                      min="0"
                      step="0.01"
                      value={row.amount}
                      onChange={(e) =>
                        setDistribution({
                          ...distribution,
                          rows: distribution.rows.map((r, i) =>
                            i === index ? { ...r, amount: e.target.value } : r,
                          ),
                        })
                      }
                    />
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={distribution.rows.length === 1}
                    onClick={() =>
                      setDistribution({
                        ...distribution,
                        rows: distribution.rows.filter((_, i) => i !== index),
                      })
                    }
                  >
                    Remove
                  </Button>
                </div>
              ))}
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={
                  employeeOptions.filter((e) => e.role === "employee").length <=
                  distribution.rows.length
                }
                onClick={() => {
                  const unused = employeeOptions.find(
                    (e) =>
                      e.role === "employee" &&
                      !distribution.rows.some((row) => row.employee_id === e.id),
                  );
                  if (unused)
                    setDistribution({
                      ...distribution,
                      rows: [...distribution.rows, { employee_id: unused.id, amount: "0.00" }],
                    });
                }}
              >
                <Plus className="size-4" /> Add employee
              </Button>
              <div
                className={cn(
                  "text-sm",
                  distributionValid ? "text-muted-foreground" : "text-destructive",
                )}
              >
                Allocated: {money(distributionAllocated)} of {money(distribution.total_cents)}. Each
                employee can appear once.
              </div>
              <div className="space-y-1">
                <Label htmlFor="distribution-note">Administrative note</Label>
                <Input
                  id="distribution-note"
                  value={distribution.note}
                  onChange={(e) => setDistribution({ ...distribution, note: e.target.value })}
                  placeholder="Customer designated this tip…"
                />
              </div>
            </div>
          ) : null}
          <DialogFooter>
            <Button variant="outline" onClick={() => setDistribution(null)}>
              Cancel
            </Button>
            <Button
              disabled={!distributionValid || correctMut.isPending}
              onClick={() => correctMut.mutate()}
            >
              Save distribution
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!edit} onOpenChange={(o) => !o && setEdit(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit tip allocation</DialogTitle>
          </DialogHeader>
          {edit ? (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label htmlFor="e-amt">Employee allocation ($)</Label>
                  <Input
                    id="e-amt"
                    type="number"
                    min="0"
                    step="0.01"
                    value={edit.amount}
                    onChange={(e) => setEdit({ ...edit, amount: e.target.value })}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="e-emp">Employee</Label>
                  <select
                    id="e-emp"
                    className="h-9 w-full rounded-md border bg-background px-2 text-sm"
                    value={edit.employee_id}
                    onChange={(e) => setEdit({ ...edit, employee_id: e.target.value })}
                  >
                    <option value="">Unassigned</option>
                    {employeeOptions
                      .filter((e) => e.role === "employee")
                      .map((e) => (
                        <option key={e.id} value={e.id}>
                          {e.full_name}
                        </option>
                      ))}
                  </select>
                </div>
              </div>
              <div className="text-xs text-muted-foreground">
                Eligible recorded employees:{" "}
                {edit.eligible_employee_ids.length
                  ? edit.eligible_employee_ids
                      .map(
                        (id) =>
                          employeeOptions.find((e) => e.id === id)?.full_name ?? "Unknown employee",
                      )
                      .join(", ")
                  : "None — review allocation"}
              </div>
              <div className="space-y-1">
                <Label htmlFor="e-received">Date tip came in</Label>
                <DatePick
                  id="e-received"
                  value={edit.received_date}
                  onChange={(v) => setEdit({ ...edit, received_date: v })}
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label htmlFor="e-client">Client</Label>
                  <select
                    id="e-client"
                    className="h-9 w-full rounded-md border bg-background px-2 text-sm"
                    value={edit.client_id}
                    onChange={(e) => setEdit({ ...edit, client_id: e.target.value })}
                  >
                    <option value="">None</option>
                    {clientOptions.map((c) => (
                      <option key={c.id} value={c.id}>
                        {`${c.first_name ?? ""} ${c.last_name ?? ""}`.trim()}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="e-date">Date of clean</Label>
                  <Input
                    id="e-date"
                    type="date"
                    value={edit.clean_date}
                    onChange={(e) => setEdit({ ...edit, clean_date: e.target.value })}
                  />
                </div>
              </div>
              <div className="space-y-1">
                <Label htmlFor="e-property">Property</Label>
                <Input
                  id="e-property"
                  value={edit.property_name}
                  onChange={(e) => setEdit({ ...edit, property_name: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="e-note">Administrative notes</Label>
                <Input
                  id="e-note"
                  value={edit.note}
                  onChange={(e) => setEdit({ ...edit, note: e.target.value })}
                />
              </div>
              <div className="grid grid-cols-2 items-end gap-3">
                <div className="space-y-1">
                  <Label htmlFor="e-status">Distribution status</Label>
                  <select
                    id="e-status"
                    className="h-9 w-full rounded-md border bg-background px-2 text-sm"
                    value={edit.status}
                    onChange={(e) => setEdit({ ...edit, status: e.target.value as TipStatus })}
                  >
                    <option value="needs_review">Needs Review</option>
                    <option value="pending_payroll">Pending Payroll</option>
                    <option value="paid">Paid</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="e-paid-date">Date paid out</Label>
                  <Input
                    id="e-paid-date"
                    type="date"
                    disabled={edit.status !== "paid"}
                    value={edit.paid_out_date}
                    onChange={(e) => setEdit({ ...edit, paid_out_date: e.target.value })}
                  />
                </div>
              </div>
            </div>
          ) : null}
          <DialogFooter>
            <Button variant="outline" onClick={() => setEdit(null)}>
              Cancel
            </Button>
            <Button
              className="bg-brand text-brand-foreground hover:opacity-90"
              disabled={!edit || !(parseFloat(edit.amount) > 0) || editMut.isPending}
              onClick={() => editMut.mutate()}
            >
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
