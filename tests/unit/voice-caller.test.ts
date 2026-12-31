import { describe, expect, it, vi } from "vitest";
import { saveCallerInfo } from "../../src/routes/api/public/twilio/voice.$tenantId.gather";

function fakeAdmin() {
  const clientRows: Record<string, unknown>[] = [];
  const leadRows: Record<string, unknown>[] = [];
  const callUpdates: Record<string, unknown>[] = [];
  const admin = {
    from: vi.fn((table: string) => {
      if (table === "clients" || table === "leads") {
        return {
          insert: (row: Record<string, unknown>) => {
            (table === "clients" ? clientRows : leadRows).push(row);
            return {
              select: () => ({
                maybeSingle: async () => ({ data: { id: table === "clients" ? "client-1" : "lead-1" }, error: null }),
              }),
            };
          },
        };
      }
      if (table === "voice_calls") {
        return {
          update: (row: Record<string, unknown>) => {
            callUpdates.push(row);
            return { eq: async () => ({ error: null }) };
          },
        };
      }
      throw new Error(`Unexpected table ${table}`);
    }),
  };
  return { admin, clientRows, leadRows, callUpdates };
}

describe("voice caller capture", () => {
  it("creates the client and lead without the removed client notes field, preserving all caller details", async () => {
    const { admin, clientRows, leadRows, callUpdates } = fakeAdmin();
    const result = await saveCallerInfo(admin as never, "tenant-1", "call-1", "+12025550100", {
      name: "Fictional Caller",
      phone: "+12025550101",
      email: "caller@example.com",
      address: "123 Fictional Street",
      service_interest: "Deep clean",
      notes: "Please call Friday",
    });

    expect(result).toEqual({ ok: true, lead_id: "lead-1", client_id: "client-1" });
    expect(clientRows).toEqual([{
      tenant_id: "tenant-1",
      first_name: "Fictional",
      last_name: "Caller",
      email: "caller@example.com",
      phone: "+12025550101",
      service_address: "123 Fictional Street",
    }]);
    expect(clientRows[0]).not.toHaveProperty("notes");
    expect(leadRows[0]).toMatchObject({
      tenant_id: "tenant-1",
      client_id: "client-1",
      source: "voice_ai",
      status: "new",
      service_interest: "Deep clean",
      notes: "Lead from voice AI\n\nInterested in: Deep clean\n\nNotes: Please call Friday",
    });
    expect(leadRows[0]?.["payload"]).toMatchObject({ from_number: "+12025550100", name: "Fictional Caller" });
    expect(callUpdates).toEqual([{ lead_id: "lead-1" }]);
  });
});
