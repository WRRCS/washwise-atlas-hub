export type CaddyReportItem = { name: string; level_pct: number };
export type CaddyLowItem = { name: string; level: "1/4" | "OUT" };

export const CADDY_ALL_GOOD = "All Items Marked Above 1/4 and Nothing is OUT.";

/** Items an employee marked 1/4 (25%) or OUT (0%) — everything else is above 1/4. */
export function caddyLowItems(items: CaddyReportItem[]): CaddyLowItem[] {
  return items
    .filter((i) => i.level_pct <= 25)
    .map((i) => ({ name: i.name, level: i.level_pct <= 0 ? "OUT" : "1/4" }) as CaddyLowItem)
    .sort((a, b) => (a.level === b.level ? a.name.localeCompare(b.name) : a.level === "OUT" ? -1 : 1));
}
