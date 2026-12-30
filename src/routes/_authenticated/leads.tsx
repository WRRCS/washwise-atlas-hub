import { createFileRoute, Outlet } from "@tanstack/react-router";

export const Route = createFileRoute("/_authenticated/leads")({
  validateSearch: (s: Record<string, unknown>): { filter?: string; source?: string; days?: number; page?: number } => ({
    ...(typeof s["filter"] === "string" ? { filter: s["filter"] } : {}),
    ...(typeof s["source"] === "string" ? { source: s["source"] } : {}),
    ...(typeof s["days"] === "number" ? { days: s["days"] } : {}),
    ...(typeof s["page"] === "number" ? { page: s["page"] } : {}),
  }),
  component: Outlet,
});
