import { describe, expect, it, vi } from "vitest";
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    let validate = (input: unknown) => input;
    const builder = {
      middleware: () => builder,
      inputValidator: (fn: typeof validate) => { validate = fn; return builder; },
      handler: (fn: (args: any) => unknown) => async (args: any) => fn({ ...args, data: validate(args.data) }),
    };
    return builder;
  },
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
const sendEmail = vi.hoisted(() => vi.fn(async () => ({ sent: true })));
vi.mock("../../src/lib/email-templates/send-email", () => ({ sendTemplateEmail: sendEmail }));
import { saveCaddyItem, stockCaddyFromTemplate, setCaddyQty, setCaddyLevel, deleteCaddyItem, saveCaddyTemplateItem, deleteCaddyTemplateItem, sendCaddyUpdate } from "../../src/lib/caddy.functions";
const me = "f680024b-32fc-40ac-9a2d-2bdbb25d1bcd";
const other = "10000000-0000-4000-8000-000000000002";
const id = "10000000-0000-4000-8000-000000000003";
const call = (fn: unknown, data: unknown, context: unknown) => (fn as (args: unknown) => Promise<any>)({ data, context });
function fixture(manager = false, employeeId = me, missing = false) {
  const update = vi.fn(); const insert = vi.fn(); const remove = vi.fn();
  const eq = vi.fn();
  const query: any = {
    select: () => query, eq: (...args: unknown[]) => { eq(...args); return query; },
    update: (data: unknown) => { update(data); return query; },
    insert: (data: unknown) => { insert(data); return query; },
    delete: () => { remove(); return query; },
    single: async () => ({ data: missing ? null : { id, employee_id: employeeId }, error: missing ? { message: "No row" } : null }),
    maybeSingle: async () => ({ data: { tenant_id: "tenant", full_name: "Isolated cleaner" } }),
    then: (resolve: (r: unknown) => unknown) => Promise.resolve({ data: [{ name: "Fixture soap", level_pct: 25 }], error: null }).then(resolve),
  };
  const from = vi.fn(() => query);
  return { context: { userId: me, supabase: { from, rpc: async () => ({ data: manager }) } }, update, insert, remove, from, eq };
}
describe("caddy server permissions", () => {
  it.each([
    ["add or rename supplies", saveCaddyItem, { employee_id: me, name: "Fixture", qty: 1 }],
    ["stock standard", stockCaddyFromTemplate, { employee_id: me }],
    ["change assigned quantity", setCaddyQty, { id, qty: 4 }],
    ["remove supplies", deleteCaddyItem, { id }],
    ["edit standard inventory", saveCaddyTemplateItem, { name: "Fixture", default_qty: 1 }],
    ["remove standard inventory", deleteCaddyTemplateItem, { id }],
  ])("employees cannot %s even for their own caddy", async (_label, fn, data) => {
    const f = fixture();
    await expect(call(fn, data, f.context)).rejects.toThrow(/owners and managers|Not allowed/);
    expect(f.from).not.toHaveBeenCalled();
  });
  it.each([100, 75, 50, 25, 0])("employees can set their own existing supply to %s", async (level_pct) => {
    const f = fixture();
    await expect(call(setCaddyLevel, { id, level_pct }, f.context)).resolves.toEqual({ ok: true });
    expect(f.update).toHaveBeenCalledWith({ level_pct });
  });
  it("employees cannot update another person's caddy", async () => {
    const f = fixture(false, other);
    await expect(call(setCaddyLevel, { id, level_pct: 25 }, f.context)).rejects.toThrow("own caddy");
    expect(f.update).not.toHaveBeenCalled();
  });
  it("missing or inaccessible rows do not report success", async () => {
    const f = fixture(false, me, true);
    await expect(call(setCaddyLevel, { id, level_pct: 25 }, f.context)).rejects.toThrow("not found");
    expect(f.update).not.toHaveBeenCalled();
  });
  it.each([42, -1, 101])("rejects unsupported remaining level %s", async (level_pct) => {
    const f = fixture();
    await expect(call(setCaddyLevel, { id, level_pct }, f.context)).rejects.toThrow();
    expect(f.from).not.toHaveBeenCalled();
  });
  it("rejects extra item-edit fields on the quantity-only action", async () => {
    const f = fixture();
    await expect(call(setCaddyLevel, { id, level_pct: 25, name: "Renamed" }, f.context)).rejects.toThrow();
    expect(f.update).not.toHaveBeenCalled();
  });
  it("administrators can customize caddies and update another person's quantities", async () => {
    const f = fixture(true, other);
    await call(saveCaddyItem, { id, employee_id: other, name: "Fixture updated", qty: 3, notes: "Fixture notes" }, f.context);
    await call(setCaddyQty, { id, qty: 4 }, f.context);
    await call(setCaddyLevel, { id, level_pct: 50 }, f.context);
    await call(deleteCaddyItem, { id }, f.context);
    expect(f.update).toHaveBeenCalledWith(expect.objectContaining({ name: "Fixture updated", notes: "Fixture notes", qty: 3 }));
    expect(f.eq).toHaveBeenCalledWith("employee_id", other);
    expect(f.update).toHaveBeenCalledWith({ qty: 4 });
    expect(f.update).toHaveBeenCalledWith({ level_pct: 50 });
    expect(f.remove).toHaveBeenCalledOnce();
  });
  it("submit retains the employee's own supply report without a real notification", async () => {
    sendEmail.mockClear();
    const f = fixture();
    await expect(call(sendCaddyUpdate, undefined, f.context)).resolves.toEqual({ sent: true, lowCount: 1 });
    expect(f.eq).toHaveBeenCalledWith("employee_id", me);
    expect(sendEmail).toHaveBeenCalledWith("caddy-update", "info@washrinserepeatcleaning.com", expect.objectContaining({ templateData: expect.objectContaining({ lowItems: [{ name: "Fixture soap", level: "1/4" }] }) }));
  });
});
