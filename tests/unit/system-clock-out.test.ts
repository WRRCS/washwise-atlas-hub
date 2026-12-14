import { describe, expect, it } from "vitest";
import { localDayBounds, localHour, systemClockOutEmail } from "../../src/lib/system-clock-out";
const tz = "America/Los_Angeles";
describe("system clock-out", () => {
  it("runs at 6 PM Pacific in winter and summer", () => {
    expect(localHour(new Date("2026-12-15T02:00:00Z"), tz)).toBe(18);
    expect(localHour(new Date("2026-07-15T01:00:00Z"), tz)).toBe(18);
  });
  it("covers the whole Pacific calendar day", () => {
    const b = localDayBounds(new Date("2026-12-15T02:00:00Z"), tz);
    expect(b.key).toBe("2026-12-14");
    expect(b.start.toISOString()).toBe("2026-12-14T08:00:00.000Z");
    expect(b.end.toISOString()).toBe("2026-12-15T08:00:00.000Z");
  });
  it("uses the requested subject with first name", () => {
    expect(systemClockOutEmail({ name: "Ashley Slesk", leftAt: "2026-12-14T23:30:00Z", property: "Chuckanut", tz }).subject).toBe("System Clock Out-Ashley");
  });
});
