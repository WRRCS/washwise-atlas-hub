import { describe, expect, it } from "vitest";
import { canClockOutForDay } from "@/lib/employee-clock-state";

describe("canClockOutForDay", () => {
  it("keeps clock out available during paid drive time after Leaving", () => {
    expect(canClockOutForDay({ kind: "other" })).toBe(true);
  });

  it("keeps clock out available during unscheduled paid work", () => {
    expect(canClockOutForDay({ kind: "work" })).toBe(true);
  });

  it("does not offer clock out when the employee is already clocked out", () => {
    expect(canClockOutForDay(null)).toBe(false);
  });

  it("requires an explicit lunch end before clocking out", () => {
    expect(canClockOutForDay({ kind: "lunch" })).toBe(false);
  });
});
