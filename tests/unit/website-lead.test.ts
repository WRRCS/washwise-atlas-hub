import { describe, expect, it, vi } from "vitest";
import { normalizeWebsiteLead, LEAD_STATUS_META } from "../../src/lib/website-lead-contract";
import { handleWebsiteLead } from "../../src/lib/website-lead.server";
const tenant = "00000000-0000-0000-0000-000000000001";
const submission = { submission_id: "fictional-1", name: "Fictional Customer", email: "person@example.com", phone: "2025550180", message: "Long note\n".repeat(5000), city: "Fictional City", service: "Deep clean", frequency: "Monthly", property_size: "2400 square feet", requested_service_date: "2027-01-20", submitted_at: "2026-12-30T07:30:00Z" };
function store(enabled = true) {
 const chain: any = {}; for (const key of ["select", "eq"]) chain[key] = vi.fn(() => chain);
 chain.maybeSingle = vi.fn(async () => ({ data: { settings: { webhook_token: "fictional-private-token" }, is_connected: enabled } }));
 return { from: vi.fn(() => chain), rpc: vi.fn(async () => ({ data: { lead_id: "fictional-lead", is_new: true, send: false }, error: null })) };
}
function request(data: unknown = submission, token = "fictional-private-token") { return new Request(`https://example.com/api/public/hooks/lead/${tenant}?token=${token}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(data) }); }
describe("website estimate intake", () => {
 it("keeps complete fields and lengthy notes with stable retry identity", async () => {
  const db = store(); const r = await handleWebsiteLead(request(), tenant, db);
  expect(r.status).toBe(200); expect(db.rpc).toHaveBeenCalledWith("receive_website_lead_with_ack", { p_tenant: tenant, p_submission: submission.submission_id, p_data: submission });
  expect(db.from.mock.calls.map(([table]) => table)).toEqual(["integrations"]);
 });
 it("maps the website's original field names without losing submitted data", () => {
  const raw = { submission_id: "a", Name: "Fictional Name", Email: "fiction@example.com", Phone: "2025550180", City: "City", Service: "Cleaning", Frequency: "Weekly", Size: 1600, Date: "2027-01-01", Notes: submission.message, custom: "kept" };
  expect(normalizeWebsiteLead(raw)).toMatchObject({ ...raw, name: raw.Name, email: raw.Email, phone: raw.Phone, city: raw.City, service: raw.Service, frequency: raw.Frequency, property_size: 1600, requested_service_date: raw.Date, message: raw.Notes });
 });
 it("requires a submission identity, not just a person's contact details", async () => {
  const db=store(); const { submission_id, ...raw }=submission;
  expect((await handleWebsiteLead(request(raw),tenant,db)).status).toBe(400); expect(db.rpc).not.toHaveBeenCalled();
 });
 it("rejects invalid credentials before writes", async () => { const db=store(); expect((await handleWebsiteLead(request(submission,"wrong"),tenant,db)).status).toBe(401); expect(db.rpc).not.toHaveBeenCalled(); });
 it("does not activate a disabled integration", async () => { const db=store(false); expect((await handleWebsiteLead(request(),tenant,db)).status).toBe(403); expect(db.rpc).not.toHaveBeenCalled(); });
 it("rejects oversized submissions rather than truncating notes", async () => { const db=store(); expect((await handleWebsiteLead(request({ ...submission,message:"x".repeat(524288) }),tenant,db)).status).toBe(413); expect(db.rpc).not.toHaveBeenCalled(); });
 it("reports retryable storage failure without exposing private errors", async () => { const db=store(); db.rpc.mockResolvedValue({ data:null,error:{message:"private database detail"} } as any); const r=await handleWebsiteLead(request(),tenant,db); expect(r.status).toBe(503); expect(await r.text()).not.toContain("private"); });
 it("provides all requested pipeline labels without discarding legacy states", () => { expect(Object.values(LEAD_STATUS_META).map(v=>v.label)).toEqual(["New","Contacted","Estimate Scheduled","Estimate Sent","Follow-Up Needed","Converted to Customer","Declined","Archived"]); });
});
