import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    const builder = { middleware: () => builder, inputValidator: () => builder, handler: (handler: unknown) => handler };
    return builder;
  },
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));

import { countNeedsReplyLeads, listLeads } from "../../src/lib/leads.functions";

function query(result: { data?: unknown[]; count?: number }) {
  const q: any = {};
  for (const method of ["select", "order", "range", "or", "eq", "gte"]) q[method] = vi.fn(() => q);
  q.then = (resolve: (value: unknown) => unknown) => Promise.resolve({ data: result.data ?? [], count: result.count ?? 0, error: null }).then(resolve);
  return q;
}

afterEach(() => vi.useRealTimers());

describe("Leads Needs a Reply count", () => {
  it("counts every waiting lead without list filters or pagination, using the list's reply rule", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-31T12:00:00Z"));
    const listQuery = query({ data: [] });
    const countQuery = query({ count: 73 });
    const supabase = { from: vi.fn().mockImplementationOnce(() => listQuery).mockImplementationOnce(() => countQuery) };

    const listHandler = listLeads as unknown as (input: unknown) => Promise<unknown>;
    await listHandler({ data: { offset: 50, needs_reply: true }, context: { supabase, userId: "owner" } });
    const countHandler = countNeedsReplyLeads as unknown as (input: unknown) => Promise<number>;
    const count = await countHandler({ context: { supabase, userId: "owner" } });

    expect(count).toBe(73);
    expect(countQuery.select).toHaveBeenCalledWith("id", { count: "exact", head: true });
    expect(countQuery.or).toHaveBeenCalledTimes(1);
    expect(countQuery.or.mock.calls[0]?.[0]).toBe(listQuery.or.mock.calls[0]?.[0]);
    expect(countQuery.or.mock.calls[0]?.[0]).toContain("last_contacted_at.lt.2026-12-28T12:00:00.000Z");
    expect(countQuery.range).not.toHaveBeenCalled();
    expect(countQuery.eq).not.toHaveBeenCalled();
    expect(countQuery.gte).not.toHaveBeenCalled();
  });
});
