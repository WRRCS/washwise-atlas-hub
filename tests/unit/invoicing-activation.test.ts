import { describe, expect, it } from "vitest";
import { invoicingState, isBillableServiceDate } from "@/lib/invoice-rules";

describe("official invoicing start date", () => {
  it("is paused until a date is chosen, so nothing is invoiced", () => {
    expect(invoicingState(null, "2026-12-17")).toBe("paused");
    expect(isBillableServiceDate("2026-12-17", null)).toBe(false);
  });

  it("is scheduled while the chosen date is still ahead and active from that day on", () => {
    expect(invoicingState("2027-01-01", "2026-12-31")).toBe("scheduled");
    expect(invoicingState("2027-01-01", "2027-01-01")).toBe("active");
    expect(invoicingState("2027-01-01", "2027-02-10")).toBe("active");
  });

  it("invoices only cleanings on or after the start date", () => {
    expect(isBillableServiceDate("2026-12-31", "2027-01-01")).toBe(false);
    expect(isBillableServiceDate("2027-01-01", "2027-01-01")).toBe(true);
    expect(isBillableServiceDate("2027-01-02", "2027-01-01")).toBe(true);
  });
});
