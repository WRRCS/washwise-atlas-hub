import { describe, expect, it } from "vitest";
import { ownerGrantedAccess } from "@/lib/finance-access";

// Leslie, Dec 18 2026: financial information belongs to owners and specifically authorized
// administrators; managers never receive it automatically; cleaners never receive it.
describe("financial and payroll access", () => {
  it("always allows an owner", () => {
    expect(ownerGrantedAccess({ isOwner: true, isManager: false, granted: false })).toBe(true);
  });
  it("refuses a manager the owner has not authorized", () => {
    expect(ownerGrantedAccess({ isOwner: false, isManager: true, granted: false })).toBe(false);
  });
  it("allows a manager only after the owner grants it", () => {
    expect(ownerGrantedAccess({ isOwner: false, isManager: true, granted: true })).toBe(true);
  });
  it("refuses a cleaner even if a switch was left on for them", () => {
    expect(ownerGrantedAccess({ isOwner: false, isManager: false, granted: true })).toBe(false);
  });
});
