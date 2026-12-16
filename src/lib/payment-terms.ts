/** Standard payment terms offered on invoices. `days: 0` = due upon receipt. */
export const PAYMENT_TERMS = [
  { days: 0, label: "Due upon receipt" },
  { days: 7, label: "Net 7" },
  { days: 15, label: "Net 15" },
  { days: 30, label: "Net 30" },
  { days: 45, label: "Net 45" },
  { days: 60, label: "Net 60" },
] as const;

/** `null` terms mean a hand-picked due date. Terms saved earlier (such as Net 14) keep their own label. */
export function termsLabel(days: number | null | undefined): string {
  if (days == null) return "Custom due date";
  const match = PAYMENT_TERMS.find((t) => t.days === days);
  return match ? match.label : `Net ${days}`;
}

/** The terms list plus the value already saved, when it isn't one of the standard choices. */
export function termsOptions(current?: number | null): { days: number; label: string }[] {
  const list: { days: number; label: string }[] = PAYMENT_TERMS.map((t) => ({ days: t.days, label: t.label }));
  if (current != null && !list.some((t) => t.days === current)) {
    list.push({ days: current, label: termsLabel(current) });
    list.sort((a, b) => a.days - b.days);
  }
  return list;
}

/** Add `days` to an ISO date (YYYY-MM-DD) and return an ISO date. */
export function dueDateFrom(issueDate: string, days: number): string {
  const d = new Date(`${issueDate.slice(0, 10)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
