import { createFileRoute, Link } from "@tanstack/react-router";
import { useQueries, useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { addDays, format, startOfWeek } from "date-fns";
import { AlertTriangle, ChevronLeft, ChevronRight, Download, Printer } from "lucide-react";
import { useMemo } from "react";
import { PageHeader } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import { downloadCsv } from "@/lib/csv";
import { myCapabilities } from "@/lib/entities.functions";
import { dollars } from "@/lib/pay-calc";
import { visiblePayRates } from "@/lib/pay-rates.functions";
import { buildPayrollWeek, clockText, exactHoursText, hundredthsText, payrollWeekTotals, type WeekEmployee } from "@/lib/payroll-week";
import { zonedToUTCISO } from "@/lib/tz";
import { listDailyTimesheet } from "@/lib/visits.functions";

export const Route = createFileRoute("/_authenticated/payroll-summary")({
  head: () => ({
    meta: [
      { title: "QuickBooks Payroll Summary — Wash Rinse Repeat" },
      { name: "description", content: "Weekly decimal hours and expected gross wages to enter into QuickBooks Online Payroll, with items to review first." },
      { property: "og:title", content: "QuickBooks Payroll Summary — Wash Rinse Repeat" },
      { property: "og:description", content: "Weekly decimal hours and expected gross wages to enter into QuickBooks Online Payroll, with items to review first." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  // Optional: the Monday (yyyy-MM-dd) of the pay week to show.
  validateSearch: (search: Record<string, unknown>): { week?: string } => {
    const week = search["week"];
    return typeof week === "string" && /^\d{4}-\d{2}-\d{2}$/.test(week) ? { week } : {};
  },
  component: PayrollSummaryPage,
});

const signed = (cents: number) => `${cents < 0 ? "−" : "+"}${dollars(Math.abs(cents))}`;
const secs = (us: number) => `${Math.round(us / 1_000_000)} sec`;

function PayrollSummaryPage() {
  const { week } = Route.useSearch();
  const navigate = Route.useNavigate();
  const start = useMemo(() => {
    const [y, m, d] = (week ?? "").split("-").map(Number);
    return startOfWeek(y && m && d ? new Date(y, m - 1, d) : new Date(), { weekStartsOn: 1 });
  }, [week]);
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  const go = (d: Date) => navigate({ to: ".", search: { week: format(startOfWeek(d, { weekStartsOn: 1 }), "yyyy-MM-dd") } });

  const capsFn = useServerFn(myCapabilities);
  const caps = useQuery({ queryKey: ["my-capabilities"], queryFn: () => capsFn() });
  const isMgr = !!caps.data?.canPayroll;
  const dayFn = useServerFn(listDailyTimesheet);
  const ratesFn = useServerFn(visiblePayRates);
  const rates = useQuery({ queryKey: ["visible-pay-rates"], queryFn: () => ratesFn(), staleTime: 5 * 60_000, enabled: isMgr });
  // Same per-day data (and cache) as the Timesheet, so both screens always agree.
  const results = useQueries({
    queries: days.map((d) => {
      const from = zonedToUTCISO(format(d, "yyyy-MM-dd"), "00:00", "America/Los_Angeles");
      const to = zonedToUTCISO(format(addDays(d, 1), "yyyy-MM-dd"), "00:00", "America/Los_Angeles");
      return { queryKey: ["timesheet", "day", from], queryFn: () => dayFn({ data: { from, to } }), enabled: isMgr };
    }),
  });
  const loading = caps.isLoading || rates.isLoading || results.some((r) => r.isLoading);
  const failed = results.some((r) => r.isError) || rates.isError;
  const stamp = results.map((r) => r.dataUpdatedAt).join(",");
  const list = useMemo(() => (loading || failed ? [] : buildPayrollWeek(results.map((r) => r.data), rates.data ?? null)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [stamp, rates.data, loading, failed]);
  const totals = payrollWeekTotals(list);
  const weekEnd = addDays(start, 6);
  const weekEndsAt = Date.parse(zonedToUTCISO(format(addDays(start, 7), "yyyy-MM-dd"), "00:00", "America/Los_Angeles"));
  const unfinished = weekEndsAt > Date.now();
  const range = `${format(start, "EEE, MMM d")} – ${format(weekEnd, "EEE, MMM d, yyyy")}`;
  const flagged = list.filter((e) => e.flags.length > 0);

  const download = () => {
    const money = (c: number | null) => (c == null ? "" : (c / 100).toFixed(2));
    const row = (e: WeekEmployee) => ({
      "Employee": e.name,
      "Pay Week Start": format(start, "yyyy-MM-dd"),
      "Pay Week End": format(weekEnd, "yyyy-MM-dd"),
      "Hourly Rate": money(e.rateCents),
      "Scheduled Hours": (e.scheduledMin / 60).toFixed(2),
      "Cleaning Time": clockText(e.cleaningUs),
      "Paid Drive Time": clockText(e.driveUs),
      "Other Paid Time": clockText(e.otherUs),
      "Unpaid Lunch (not paid)": clockText(e.lunchUs),
      "Exact Paid Time": clockText(e.entry.exactUs),
      "Exact Paid Hours": exactHoursText(e.entry.exactUs),
      "Regular Hours for QuickBooks": hundredthsText(e.entry.regularHundredths),
      "Overtime Hours for QuickBooks": hundredthsText(e.entry.overtimeHundredths),
      "Total Hours for QuickBooks": hundredthsText(e.entry.totalHundredths),
      "Rounding Added (seconds)": Math.round(e.entry.adjustmentUs / 1_000_000),
      "Expected QuickBooks Gross": money(e.entry.expectedCents),
      "Exact Wages": money(e.entry.exactCents),
      "Difference": money(e.entry.differenceCents),
      "Items To Review": e.flags.map((f) => `${f.dayIndex != null ? `${format(days[f.dayIndex] ?? start, "EEE")}: ` : ""}${f.text}`).join(" | "),
    });
    downloadCsv(`quickbooks-payroll-summary-${format(start, "yyyy-MM-dd")}.csv`, [
      ...list.map(row),
      {
        ...row({ id: "all", name: "ALL EMPLOYEES", rateCents: null, lines: [], timeCards: totals.timeCards, scheduledMin: totals.scheduledMin, cleaningUs: totals.cleaningUs, driveUs: totals.driveUs, otherUs: totals.otherUs, lunchUs: totals.lunchUs, flags: [],
          entry: { exactUs: totals.exactUs, regularUs: 0, overtimeUs: 0, regularHundredths: totals.regularHundredths, overtimeHundredths: totals.overtimeHundredths, totalHundredths: totals.totalHundredths, adjustmentUs: totals.adjustmentUs, expectedCents: totals.expectedCents, exactCents: totals.exactCents, differenceCents: totals.differenceCents } }),
        "Items To Review": `${totals.flags} item(s)`,
      },
    ]);
  };

  if (caps.data && !isMgr) {
    return (
      <>
        <PageHeader title="QuickBooks Payroll Summary" />
        <p className="max-w-3xl mx-auto w-full px-4 md:px-8 py-10 text-sm text-muted-foreground">Only owners and people an owner has given wage access can view the payroll summary. Your own hours and pay are on your <Link to="/timesheet" className="underline">Timesheet</Link>.</p>
      </>
    );
  }

  const th = "px-3 py-2 font-medium text-right whitespace-nowrap";
  const td = "px-3 py-2 text-right whitespace-nowrap";
  return (
    <>
      <div className="print:hidden">
        <PageHeader
          title="QuickBooks Payroll Summary"
          subtitle={`${range} · Pacific time`}
          action={
            <span className="flex gap-2">
              <Button variant="outline" size="sm" onClick={() => window.print()} disabled={!list.length}><Printer className="size-4 mr-1.5" />Print</Button>
              <Button variant="outline" size="sm" onClick={download} disabled={!list.length}><Download className="size-4 mr-1.5" />Download</Button>
            </span>
          }
        />
      </div>
      <div className="print-sheet max-w-7xl mx-auto w-full px-4 md:px-8 py-6 space-y-4">
        <div className="hidden print:block">
          <h1 className="text-xl font-semibold">QuickBooks Payroll Summary</h1>
          <p className="text-sm">Wash Rinse Repeat Cleaning Services · Pay week {range} · Pacific time</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <Button variant="outline" size="sm" onClick={() => go(addDays(start, -7))}><ChevronLeft className="size-4 mr-1" />Prev week</Button>
          <Button variant="outline" size="sm" onClick={() => go(new Date())}>This week</Button>
          <Button variant="outline" size="sm" onClick={() => go(addDays(start, 7))}>Next week<ChevronRight className="size-4 ml-1" /></Button>
          <span className="text-sm font-medium ml-2">{range}</span>
          <Button variant="link" size="sm" className="ml-auto" asChild><Link to="/timesheet" search={{ day: format(start, "yyyy-MM-dd") }}>Open Timesheet</Link></Button>
        </div>

        {unfinished && !loading && (
          <p className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-sm">
            <AlertTriangle className="size-4 mt-0.5 shrink-0" />
            This pay week runs through {format(weekEnd, "EEEE, MMM d")}. These figures will change as more time is recorded — enter them in QuickBooks after the week is finished and reviewed.
          </p>
        )}
        {failed && <p className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm">The time records could not be loaded, so no payroll figures are shown. Please reload the page.</p>}

        {!loading && !failed && list.length > 0 && (
          <div className="grid gap-3 sm:grid-cols-3">
            <Stat label="Total hours to enter in QuickBooks" value={hundredthsText(totals.totalHundredths)} note={`${clockText(totals.exactUs)} exact time worked`} />
            <Stat label="Expected QuickBooks gross wages" value={totals.priced ? dollars(totals.expectedCents) : "—"} note={totals.priced ? `${dollars(totals.exactCents)} on exact time · ${signed(totals.differenceCents)} from rounding up` : "No hourly rates set"} />
            <Stat label="Items to review before payroll" value={String(totals.flags)} note={totals.flags ? `${flagged.length} employee${flagged.length === 1 ? "" : "s"} — listed below` : "Nothing flagged"} />
          </div>
        )}

        <div className="rounded-xl border border-border/60 bg-card overflow-x-auto print:overflow-visible print:border-0">
          <table className="w-full text-sm tabular-nums min-w-[1180px] print:min-w-0 print:text-[10px]">
            <thead className="text-xs text-muted-foreground border-b border-border/60">
              <tr>
                <th className="px-3 py-2 font-medium text-left">Employee</th>
                <th className={th}>Hourly rate</th>
                <th className={th}>Scheduled hrs</th>
                <th className={th}>Cleaning</th>
                <th className={th}>Paid drive</th>
                <th className={th}>Other paid</th>
                <th className={th}>Unpaid lunch</th>
                <th className={th}>Exact paid time</th>
                <th className={th}>Regular hrs</th>
                <th className={th}>Overtime hrs</th>
                <th className={`${th} text-foreground`}>Enter in QuickBooks</th>
                <th className={`${th} text-foreground`}>Expected gross</th>
                <th className={th}>Exact wages</th>
                <th className={th}>Difference</th>
                <th className={th}>Review</th>
              </tr>
            </thead>
            <tbody>
              {loading && <tr><td colSpan={15} className="px-3 py-8 text-center text-muted-foreground">Loading…</td></tr>}
              {!loading && !failed && list.length === 0 && <tr><td colSpan={15} className="px-3 py-8 text-center text-muted-foreground">No time recorded this week.</td></tr>}
              {list.map((e) => (
                <tr key={e.id} className="border-b border-border/40 align-top">
                  <td className="px-3 py-2 font-medium whitespace-nowrap">{e.name}</td>
                  <td className={td}>{e.rateCents ? dollars(e.rateCents) : <span className="text-muted-foreground">Not set</span>}</td>
                  <td className={`${td} text-muted-foreground`}>{(e.scheduledMin / 60).toFixed(2)}</td>
                  <td className={td}>{clockText(e.cleaningUs)}</td>
                  <td className={td}>{clockText(e.driveUs)}</td>
                  <td className={td}>{clockText(e.otherUs)}</td>
                  <td className={`${td} text-muted-foreground`}>{clockText(e.lunchUs)}</td>
                  <td className={td}>{clockText(e.entry.exactUs)}<div className="text-xs text-muted-foreground">{exactHoursText(e.entry.exactUs)} hrs</div></td>
                  <td className={td}>{hundredthsText(e.entry.regularHundredths)}</td>
                  <td className={td}>{hundredthsText(e.entry.overtimeHundredths)}</td>
                  <td className={`${td} font-semibold`}>{hundredthsText(e.entry.totalHundredths)}<div className="text-xs font-normal text-muted-foreground">+{secs(e.entry.adjustmentUs)} rounding</div></td>
                  <td className={`${td} font-semibold`}>{e.entry.expectedCents != null ? dollars(e.entry.expectedCents) : "—"}</td>
                  <td className={td}>{e.entry.exactCents != null ? dollars(e.entry.exactCents) : "—"}</td>
                  <td className={td}>{e.entry.differenceCents != null ? signed(e.entry.differenceCents) : "—"}</td>
                  <td className={td}>{e.flags.length ? <span className="inline-block rounded-full bg-warning/20 px-2 py-0.5 text-xs font-semibold">{e.flags.length} to review</span> : <span className="text-muted-foreground">None</span>}</td>
                </tr>
              ))}
            </tbody>
            {list.length > 0 && (
              <tfoot className="border-t-2 border-border font-semibold">
                <tr>
                  <td className="px-3 py-2">All employees</td>
                  <td className={td} />
                  <td className={td}>{(totals.scheduledMin / 60).toFixed(2)}</td>
                  <td className={td}>{clockText(totals.cleaningUs)}</td>
                  <td className={td}>{clockText(totals.driveUs)}</td>
                  <td className={td}>{clockText(totals.otherUs)}</td>
                  <td className={td}>{clockText(totals.lunchUs)}</td>
                  <td className={td}>{clockText(totals.exactUs)}</td>
                  <td className={td}>{hundredthsText(totals.regularHundredths)}</td>
                  <td className={td}>{hundredthsText(totals.overtimeHundredths)}</td>
                  <td className={td}>{hundredthsText(totals.totalHundredths)}</td>
                  <td className={td}>{totals.priced ? dollars(totals.expectedCents) : "—"}</td>
                  <td className={td}>{totals.priced ? dollars(totals.exactCents) : "—"}</td>
                  <td className={td}>{totals.priced ? signed(totals.differenceCents) : "—"}</td>
                  <td className={td}>{totals.flags}</td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>

        {flagged.length > 0 && (
          <section className="rounded-xl border border-border/60 bg-card print:border-0">
            <div className="px-4 py-3 border-b border-border/60">
              <h2 className="font-semibold text-sm">Review before processing payroll</h2>
              <p className="text-xs text-muted-foreground">Nothing here was changed or corrected automatically. Open the day to check it and, if needed, correct it on the Timesheet; this summary updates as soon as you do.</p>
            </div>
            <div className="divide-y divide-border/40">
              {flagged.map((e) => (
                <div key={e.id} className="px-4 py-3">
                  <h3 className="text-sm font-semibold">{e.name}</h3>
                  <ul className="mt-1 space-y-1 text-sm">
                    {e.flags.map((f, i) => {
                      const d = f.dayIndex != null ? days[f.dayIndex] : undefined;
                      return (
                        <li key={i} className="flex flex-wrap items-baseline gap-x-2">
                          {d && <span className="w-24 shrink-0 text-muted-foreground">{format(d, "EEE, MMM d")}</span>}
                          <span className="min-w-0 flex-1">{f.text}</span>
                          {d && <Link to="/timesheet" search={{ day: format(d, "yyyy-MM-dd") }} className="text-brand underline text-xs print:hidden">Review day</Link>}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
            </div>
          </section>
        )}

        <section className="text-xs text-muted-foreground space-y-1">
          <p><strong>How these figures are calculated.</strong> Cleaning, paid drive and other paid time are added from the saved clock records at full precision, with every moment counted once. Unpaid lunch is only what was recorded as lunch; no lunch is deducted automatically.</p>
          <p>Overtime is any exact time over 40 hours in the Monday–Sunday week. Regular and overtime hours are then each rounded up once to the next hundredth of an hour (an exact hundredth is left unchanged). Expected gross = the QuickBooks hours × the hourly rate, with overtime at 1.5×, so the hours you type in produce the gross shown. "Difference" is how much rounding up adds over the exact wage. Tips are not included.</p>
          <p>Scheduled hours are shown for comparison only and never affect pay. Clock-in and clock-out records are never changed by this page.</p>
        </section>
      </div>
    </>
  );
}

function Stat({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="rounded-xl border border-border/60 bg-card px-4 py-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-2xl font-semibold tabular-nums">{value}</p>
      <p className="text-xs text-muted-foreground">{note}</p>
    </div>
  );
}
