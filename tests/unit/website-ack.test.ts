import { describe, expect, it, vi } from "vitest";
import * as React from "react";
import { render } from "@react-email/render";
import { EmailAPIError } from "@lovable.dev/email-js";
import { handleWebsiteLead } from "../../src/lib/website-lead.server";
import { classifyAckError, deliverAck, type AckClaim } from "../../src/lib/website-ack.server";
import { ackDisplay } from "../../src/lib/website-lead-contract";
import { template } from "../../src/lib/email-templates/estimate-acknowledgment";

// Simulated delivery only: the email sender is a stand-in, so nothing is ever sent.
const tenant = "00000000-0000-0000-0000-000000000001";
const claim: AckClaim = { lead_id: "fictional-lead", to: "person@example.com", key: "estimate-ack-fictional-lead-0", reply_to: "office@example.com", from_name: "Fictional Co", data: { name: "Fictional Person" } };
function store(saved: Record<string, unknown>) {
  const chain: any = {}; for (const key of ["select", "eq"]) chain[key] = vi.fn(() => chain);
  chain.maybeSingle = vi.fn(async () => ({ data: { settings: { webhook_token: "fictional-private-token" }, is_connected: true } }));
  const rpc = vi.fn(async (name: string) => name === "receive_website_lead_with_ack" ? { data: saved, error: null } : { data: true, error: null });
  return { from: vi.fn(() => chain), rpc };
}
const request = () => new Request(`https://example.com/api/public/hooks/lead/${tenant}?token=fictional-private-token`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ submission_id: "fictional-1", name: "Fictional Person", email: "person@example.com" }) });
const finished = (db: ReturnType<typeof store>) => db.rpc.mock.calls.filter(([name]) => name === "finish_website_ack").map(([, args]) => args);

describe("website estimate acknowledgment", () => {
  it("sends once for a new lead with the business's reply address and records Sent", async () => {
    const db = store({ ...claim, is_new: true, send: true }); const send = vi.fn(async () => ({ sent: true as const }));
    expect((await handleWebsiteLead(request(), tenant, db, send)).status).toBe(200);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]?.[0]).toMatchObject({ to: "person@example.com", key: claim.key, reply_to: "office@example.com" });
    expect(finished(db)).toEqual([{ p_lead: "fictional-lead", p_status: "sent", p_error: null }]);
  });
  it("sends nothing for a repeated delivery, a switched-off business or a lead without an address", async () => {
    for (const saved of [{ lead_id: "x", is_new: false, send: false }, { lead_id: "x", is_new: true, send: false }]) {
      const db = store(saved); const send = vi.fn(async () => ({ sent: true as const }));
      expect((await handleWebsiteLead(request(), tenant, db, send)).status).toBe(200);
      expect(send).not.toHaveBeenCalled(); expect(finished(db)).toEqual([]);
    }
  });
  it("keeps the lead and answers success when the email is refused, marking it Failed", async () => {
    const db = store({ ...claim, is_new: true, send: true });
    const send = vi.fn(async () => { throw new EmailAPIError(400, "private provider detail", null, "invalid_request"); });
    const r = await handleWebsiteLead(request(), tenant, db, send);
    expect(r.status).toBe(200);
    expect(finished(db)[0]).toMatchObject({ p_status: "failed" });
    expect(JSON.stringify(finished(db))).not.toContain("private provider detail");
  });
  it("marks an unknown outcome Delivery Unconfirmed, never Sent", async () => {
    const db = store({ ...claim, is_new: true, send: true });
    const r = await handleWebsiteLead(request(), tenant, db, vi.fn(async () => { throw new TypeError("network dropped"); }));
    expect(r.status).toBe(200);
    expect(finished(db)[0]).toMatchObject({ p_status: "delivery_unconfirmed" });
    expect(classifyAckError(new EmailAPIError(503, "x", null)).status).toBe("delivery_unconfirmed");
    expect(classifyAckError(new EmailAPIError(429, "x", 60)).status).toBe("failed");
    expect(classifyAckError(new EmailAPIError(403, "x", null, "emails_disabled")).status).toBe("failed");
  });
  it("treats an unsubscribed address as Failed without trying another way", async () => {
    const db = store({}); const send = vi.fn(async () => ({ sent: false as const, reason: "recipient_suppressed" as const }));
    expect((await deliverAck(db, claim, send)).status).toBe("failed"); expect(send).toHaveBeenCalledTimes(1);
  });
  it("still answers success when the outcome cannot be recorded", async () => {
    const db = store({ ...claim, is_new: true, send: true });
    db.rpc.mockImplementation(async (name: string) => { if (name === "finish_website_ack") throw new Error("database away"); return { data: { ...claim, is_new: true, send: true }, error: null }; });
    expect((await handleWebsiteLead(request(), tenant, db, vi.fn(async () => ({ sent: true as const })))).status).toBe(200);
  });
  it("shows a send stuck in progress as Delivery Unconfirmed and offers retry only where safe", () => {
    const now = Date.parse("2026-12-30T09:00:00Z");
    expect(ackDisplay("pending", "2026-12-30T08:59:00Z", now)).toMatchObject({ label: "Pending", canRetry: false });
    expect(ackDisplay("pending", "2026-12-30T08:50:00Z", now)).toMatchObject({ label: "Delivery Unconfirmed", canRetry: true });
    expect(ackDisplay("failed", null, now)).toMatchObject({ label: "Failed", canRetry: true });
    for (const s of ["sent", "no_email", "disabled"]) expect(ackDisplay(s, null, now)?.canRetry).toBe(false);
    expect(ackDisplay("sent", null, now)?.help).toContain("not confirmed");
    expect(ackDisplay(null, null, now)).toBeNull();
  });
  it("uses the approved wording, omits blank fields, keeps notes intact and escapes customer text", async () => {
    const notes = "First line\n  indented <script>alert(1)</script> & \"quotes\"";
    const html = await render(React.createElement(template.component, {
      businessName: "Fictional Co", signOff: "A & B\nFictional Co Services", businessPhone: "(555) 555-0100", businessWebsite: "example.com",
      name: "Jordan <b>Sample</b>", email: "jordan@example.com", phone: "", city: null, service: "Deep clean", notes,
    }));
    const plain = await render(React.createElement(template.component, { businessName: "Fictional Co", name: "Jordan Sample", notes }), { plainText: true });
    expect(template.subject).toBe("We've Received Your Cleaning Estimate Request!");
    expect(html).not.toContain("<script>"); expect(html).not.toContain("<b>Sample</b>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain("pre-wrap");
    expect(html).toContain(">Cleaning service<"); for (const blank of [">Phone<", ">Location<", ">Frequency<", ">Preferred date<"]) expect(html).not.toContain(blank);
    expect(html).toContain("does not confirm a cleaning appointment");
    expect(html).not.toMatch(/unsubscribe/i);
    expect(plain).toContain("First line"); expect(plain).toContain("<script>alert(1)</script> & \"quotes\"");
    expect(plain).toContain("Hi Jordan,");
  });
});
