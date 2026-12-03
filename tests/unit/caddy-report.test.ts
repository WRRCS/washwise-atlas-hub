import { describe, it, expect } from "vitest";
import { caddyLowItems } from "../../src/lib/caddy-report";

describe("caddyLowItems", () => {
  it("lists only items marked 1/4 or OUT", () => {
    expect(caddyLowItems([
      { name: "Gloves", level_pct: 25 }, { name: "Windex", level_pct: 0 },
      { name: "Sponges", level_pct: 50 }, { name: "Rags", level_pct: 100 },
    ])).toEqual([{ name: "Windex", level: "OUT" }, { name: "Gloves", level: "1/4" }]);
  });
  it("returns nothing when all items are above 1/4", () => {
    expect(caddyLowItems([{ name: "Rags", level_pct: 75 }])).toEqual([]);
  });
});
