import { describe, expect, it } from "vitest";
import { preferredStaffRole } from "../../src/lib/staff-roles";

describe("staff directory roles", () => {
  it("keeps an owner visible when they also have the platform administrator role", () => {
    expect(preferredStaffRole(["owner", "super_admin"])).toBe("owner");
    expect(preferredStaffRole(["super_admin", "owner"])).toBe("owner");
  });

  it("keeps a platform administrator who has no business role", () => {
    expect(preferredStaffRole(["super_admin"])).toBe("super_admin");
  });

  it("prefers a manager role over an employee role", () => {
    expect(preferredStaffRole(["employee", "manager"])).toBe("manager");
  });

  it("defaults a missing role to employee", () => {
    expect(preferredStaffRole([])).toBe("employee");
  });
});
