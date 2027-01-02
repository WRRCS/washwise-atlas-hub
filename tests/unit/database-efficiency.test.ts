import { afterEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { myShiftQuery } from "../../src/lib/shift-query";

vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    const builder = { middleware: () => builder, inputValidator: () => builder, handler: (handler: unknown) => handler };
    return builder;
  },
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
import { getUnreadCount } from "../../src/lib/sms.functions";

afterEach(() => vi.restoreAllMocks());

describe("database efficiency without changed access or update timing", () => {
  it("keeps one 15-second clock poller and shares fresh results with the jobs tab", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const fetchShift = vi.fn(async () => null);
    await client.fetchQuery(myShiftQuery(fetchShift));
    const clock = myShiftQuery(fetchShift);
    const tab = myShiftQuery(fetchShift, false);
    expect(clock.refetchInterval).toBe(15_000);
    expect(tab.refetchInterval).toBe(false);
    expect(clock.refetchIntervalInBackground).toBe(false);
    const observer = new QueryObserver(client, tab);
    const unsubscribe = observer.subscribe(() => undefined);
    expect(fetchShift).toHaveBeenCalledTimes(1);
    expect(observer.getCurrentResult().data).toBeNull();
    await client.invalidateQueries({ queryKey: ["my-shift"] });
    expect(fetchShift).toHaveBeenCalledTimes(2);
    unsubscribe(); client.clear();
  });

  it("checks management access once, counts only the caller's business and never loads sending configuration", async () => {
    const q: any = {};
    for (const method of ["select", "eq", "is"]) q[method] = vi.fn(() => q);
    q.maybeSingle = vi.fn(async () => ({ data: { tenant_id: "business-A" }, error: null }));
    q.then = (resolve: (value: unknown) => unknown) => Promise.resolve({ count: 7, error: null }).then(resolve);
    const supabase = { rpc: vi.fn(async () => ({ data: true })), from: vi.fn(() => q) };
    const handler = getUnreadCount as unknown as (input: unknown) => Promise<number>;
    expect(await handler({ context: { supabase, userId: "owner-A" } })).toBe(7);
    expect(supabase.rpc).toHaveBeenCalledExactlyOnceWith("is_owner_or_manager");
    expect(supabase.from.mock.calls.map(call => call[0])).toEqual(["profiles", "sms_messages"]);
    expect(q.eq).toHaveBeenCalledWith("id", "owner-A");
    expect(q.eq).toHaveBeenCalledWith("tenant_id", "business-A");
    expect(q.eq).toHaveBeenCalledWith("direction", "inbound");
    expect(q.is).toHaveBeenCalledWith("read_at", null);
  });

  it("still refuses employees before reading any business messages", async () => {
    const supabase = { rpc: vi.fn(async () => ({ data: false })), from: vi.fn() };
    const handler = getUnreadCount as unknown as (input: unknown) => Promise<number>;
    expect(await handler({ context: { supabase, userId: "cleaner" } })).toBe(0);
    expect(supabase.from).not.toHaveBeenCalled();
  });
});