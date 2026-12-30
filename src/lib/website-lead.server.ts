import { z } from "zod";
import { normalizeWebsiteLead } from "./website-lead-contract";
import { deliverAck, type AckSender } from "./website-ack.server";

export async function handleWebsiteLead(request: Request, tenantId: string, admin: any, send?: AckSender): Promise<Response> {
  if (!z.string().uuid().safeParse(tenantId).success) return new Response("Not found", { status: 404 });
  const token = new URL(request.url).searchParams.get("token") ?? "";
  const { data: integ, error } = await admin.from("integrations").select("settings, is_connected")
    .eq("tenant_id", tenantId).eq("provider", "godaddy").maybeSingle();
  if (error) return new Response("Please retry", { status: 503 });
  const expected = integ?.settings?.webhook_token;
  if (!expected || !token || token !== expected) return new Response("Invalid token", { status: 401 });
  if (!integ.is_connected) return new Response("Integration not enabled", { status: 403 });
  // Bound the stream before parsing; customer notes inside the accepted request remain complete.
  const reader = request.body?.getReader();
  if (!reader) return new Response("Invalid submission", { status: 400 });
  const chunks: Uint8Array[] = []; let size = 0;
  for (;;) {
    const part = await reader.read(); if (part.done) break;
    size += part.value.byteLength;
    if (size > 512 * 1024) { await reader.cancel(); return new Response("Submission exceeds 512 KB", { status: 413 }); }
    chunks.push(part.value);
  }
  const bytes = new Uint8Array(size); let offset = 0;
  for (const part of chunks) { bytes.set(part, offset); offset += part.length; }
  let payload;
  try {
    const ct = request.headers.get("content-type") ?? "";
    const body = new TextDecoder().decode(bytes);
    const raw = ct.includes("application/json") ? JSON.parse(body) : Object.fromEntries(new URLSearchParams(body));
    payload = normalizeWebsiteLead(raw);
  } catch { return new Response("Invalid submission: name and stable submission_id are required", { status: 400 }); }
  const { data: lead, error: saved } = await admin.rpc("receive_website_lead_with_ack", {
    p_tenant: tenantId, p_submission: payload.submission_id, p_data: payload,
  });
  if (saved) return new Response("Could not save submission; please retry", { status: 503 });
  // Outlook delivery belongs to the website; no customers are created here. The database marks an acknowledgment as due
  // only for the request that created a new lead while this business's switch is on, so repeats never email twice.
  // The lead is already saved: an email problem is recorded on the lead and never turns this into a retry.
  if (lead?.send === true) await deliverAck(admin, lead, send);
  return Response.json({ ok: true });
}
