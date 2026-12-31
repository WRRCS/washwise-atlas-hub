import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const query = vi.hoisted(() => vi.fn());
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: Record<string, unknown>) => ({
    ...options,
    useSearch: () => ({ filter: "won", source: "all", page: 2 }),
  }),
  Link: () => null,
  useNavigate: () => vi.fn(),
}));
vi.mock("@tanstack/react-query", () => ({
  useQuery: query,
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    const builder = { middleware: () => builder, inputValidator: () => builder, handler: (handler: unknown) => handler };
    return builder;
  },
  useServerFn: (fn: unknown) => fn,
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@/hooks/use-business-tz", () => ({ useBusinessTz: () => "America/Los_Angeles" }));
vi.mock("@/components/app-shell", () => ({ PageHeader: () => null }));
vi.mock("@/components/log-lead-dialog", () => ({ LogLeadDialog: () => null }));

import { Route } from "../../src/routes/_authenticated/leads.index";

describe("Leads Needs a Reply badge", () => {
  it("shows the complete count even when the selected page has no visible leads", () => {
    query.mockImplementation((options: { queryKey: string[] }) => ({
      data: options.queryKey[1] === "needs-reply-count" ? 73 : [],
      isLoading: false,
    }));
    const Page = Route.component;
    const html = renderToStaticMarkup(React.createElement(Page));

    expect(html).toContain(">73</span>");
    expect(query).toHaveBeenCalledWith(expect.objectContaining({ queryKey: ["leads", "needs-reply-count"] }));
  });
});
