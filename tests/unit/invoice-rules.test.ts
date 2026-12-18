import { describe, expect, it } from "vitest";
import {
  pacificDate, pacificMidnightIso, displayStatus, invoiceBalanceCents, paymentProblem, dollarsToCents,
  isMonthlyInProgress, defaultIssueDate, paymentMethodLabel,
} from "@/lib/invoice-rules";
import { dueDateFrom } from "@/lib/payment-terms";
import { calcCardSurcharge, totalsFromLineTotals } from "@/lib/invoice-totals";

const pay = (over: Partial<Parameters<typeof paymentProblem>[0]> = {}) =>
  paymentProblem({ balanceCents: 18000, amountCents: 18000, tipCents: 0, receivedDate: "2026-12-10", method: "check", today: "2026-12-15", ...over });

describe("Pacific dates", () => {
  it("a cleaning finished after 4 PM Pacific keeps that day's date", () => {
    expect(pacificDate("2026-12-16T01:30:00Z")).toBe("2026-12-15");
  });
  it("finds Pacific midnight in winter and summer", () => {
    expect(pacificMidnightIso("2026-12-15")).toBe("2026-12-15T08:00:00.000Z");
    expect(pacificMidnightIso("2026-07-01")).toBe("2026-07-01T07:00:00.000Z");
  });
});

describe("full payments only", () => {
  it("accepts the exact balance", () => {
    expect(pay()).toBeNull();
  });
  it("refuses a partial payment", () => {
    expect(pay({ amountCents: 10000 })).toMatch(/Partial payments are not accepted.*\$180\.00/);
  });
  it("refuses more than the balance and points to the Tip box", () => {
    expect(pay({ amountCents: 20000 })).toMatch(/Tip box/);
  });
  it("accepts a tip entered separately without changing the invoice amount", () => {
    expect(pay({ tipCents: 2000 })).toBeNull();
  });
  it("refuses a future date, a negative tip and a missing method", () => {
    expect(pay({ receivedDate: "2026-12-16" })).toMatch(/future/);
    expect(pay({ tipCents: -1 })).toMatch(/negative/);
    expect(pay({ method: "" })).toMatch(/method/);
  });
  it("accepts a payment dated earlier than today", () => {
    expect(pay({ receivedDate: "2026-11-30" })).toBeNull();
  });
  it("refuses a payment when nothing is owed", () => {
    expect(pay({ balanceCents: 0, amountCents: 0 })).toMatch(/no balance/);
  });
  it("reads typed dollar amounts", () => {
    expect(dollarsToCents("$1,180.50")).toBe(118050);
    expect(Number.isNaN(dollarsToCents(""))).toBe(true);
  });
});

describe("invoice status and balance", () => {
  it("a sent invoice is past due only after its due date in Pacific time", () => {
    expect(displayStatus({ status: "sent", due_date: "2026-12-15" }, "2026-12-15")).toBe("sent");
    expect(displayStatus({ status: "sent", due_date: "2026-12-14" }, "2026-12-15")).toBe("past_due");
  });
  it("archived drafts, paid and voided invoices are never past due", () => {
    expect(displayStatus({ status: "draft", due_date: "2026-01-01", archived_at: "2026-12-01T00:00:00Z" }, "2026-12-15")).toBe("archived");
    expect(displayStatus({ status: "draft", due_date: "2026-01-01" }, "2026-12-15")).toBe("draft");
    expect(displayStatus({ status: "paid", due_date: "2026-01-01" }, "2026-12-15")).toBe("paid");
    expect(displayStatus({ status: "void", due_date: "2026-01-01" }, "2026-12-15")).toBe("void");
  });
  it("paid and voided invoices owe nothing", () => {
    expect(invoiceBalanceCents({ status: "sent", total_cents: 18000, paid_cents: 0 })).toBe(18000);
    expect(invoiceBalanceCents({ status: "paid", total_cents: 18000, paid_cents: 18000 })).toBe(0);
    expect(invoiceBalanceCents({ status: "void", total_cents: 18000, paid_cents: 0 })).toBe(0);
  });
  it("names how a payment was made", () => {
    expect(paymentMethodLabel("check")).toBe("Check");
    expect(paymentMethodLabel(null, "card")).toBe("Card (paid online)");
  });
});

describe("due dates and month-end invoices", () => {
  it("works out due dates from the terms", () => {
    expect(dueDateFrom("2026-12-15", 0)).toBe("2026-12-15");
    expect(dueDateFrom("2026-12-15", 30)).toBe("2026-01-14".replace("2026", "2027"));
  });
  it("keeps this month's bundle in Monthly Billing in Progress until the month is over", () => {
    expect(isMonthlyInProgress({ bundle_month: "2026-12-01" }, "2026-12-15")).toBe(true);
    expect(isMonthlyInProgress({ bundle_month: "2026-11-01" }, "2026-12-01")).toBe(false);
    expect(isMonthlyInProgress({ bundle_month: null }, "2026-12-15")).toBe(false);
  });
  it("offers the month-end date for a finished month and today for everything else", () => {
    expect(defaultIssueDate({ bundle_month: "2026-11-01", issue_date: "2026-11-30" }, "2026-12-03")).toBe("2026-11-30");
    expect(defaultIssueDate({ bundle_month: null, issue_date: "2026-11-30" }, "2026-12-03")).toBe("2026-12-03");
  });
});

describe("card surcharge and copied totals", () => {
  it("is exactly 3% with no flat fee", () => {
    expect(calcCardSurcharge(20000)).toBe(600);
    expect(calcCardSurcharge(20000, 500)).toBe(600);
  });
  it("copies an invoice's amounts without a surcharge when it is switched off", () => {
    expect(totalsFromLineTotals([9000, 9000], 0, 0, false)).toMatchObject({ subtotal_cents: 18000, surcharge_cents: 0, total_cents: 18000 });
    expect(totalsFromLineTotals([9000, 9000], 1000, 0, true).total_cents).toBe(17540);
  });
});

import { cleaningsLabel, countsAsOutstanding } from "@/lib/invoice-rules";

describe("client outstanding balance", () => {
  it("counts only invoices that were sent and are still unpaid", () => {
    expect(countsAsOutstanding("sent")).toBe(true);
    expect(countsAsOutstanding("overdue")).toBe(true);
  });
  it("never counts unsent drafts, paid or voided invoices", () => {
    for (const s of ["draft", "paid", "void", "cancelled", null, undefined]) expect(countsAsOutstanding(s)).toBe(false);
  });
});

describe("cleanings wording", () => {
  it("says 1 cleaning and 2 cleanings", () => {
    expect(cleaningsLabel(1)).toBe("1 cleaning");
    expect(cleaningsLabel(2)).toBe("2 cleanings");
    expect(cleaningsLabel(0)).toBe("0 cleanings");
  });
});
