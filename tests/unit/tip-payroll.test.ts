import { describe, expect, it } from "vitest";
import { payrollWeekEnd, payrollWeekStart } from "@/lib/tip-payroll";

describe("tip payroll weeks", () => {
  it("uses Monday as the first day", () => {
    expect(payrollWeekStart("2026-12-14")).toBe("2026-12-14");
    expect(payrollWeekEnd("2026-12-14")).toBe("2026-12-20");
  });

  it("puts Sunday at the end of that same week", () => {
    expect(payrollWeekStart("2026-12-20")).toBe("2026-12-14");
  });

  it("handles month and year boundaries", () => {
    expect(payrollWeekStart("2027-01-01")).toBe("2026-12-28");
    expect(payrollWeekEnd("2026-12-28")).toBe("2027-01-03");
  });

  it("rejects impossible dates instead of rolling them into another week", () => {
    expect(() => payrollWeekStart("2026-02-30")).toThrow("Invalid payroll date");
  });
});
