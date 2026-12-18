// Server-only: Practice Mode safety net. A practice sign-in carries a system-set
// marker in its token; every outbound helper asks here before contacting anyone,
// so nothing done in Practice Mode can email, text, alert, charge or call an
// outside service. Emails and texts are kept as previews instead.
import { getRequest } from "@tanstack/react-start/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isFictionalRecipient, practiceEmailFor } from "@/lib/practice";

type Admin = SupabaseClient<any, any, any>;

export const PRACTICE_TEXT_NUMBER = "+13605550100";
export const PRACTICE_BLOCK_MESSAGE = "Practice Mode: this is switched off so nothing real is sent, charged or connected.";

function tokenClaims(): { sub?: string; app_metadata?: { practice?: unknown } } | null {
  try {
    const auth = getRequest()?.headers.get("authorization") ?? "";
    const part = auth.startsWith("Bearer ") ? auth.slice(7).split(".")[1] : undefined;
    if (!part) return null;
    const b64 = part.replace(/-/g, "+").replace(/_/g, "/");
    const bin = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
}

/** True when the signed-in caller of this request is a practice identity. */
export function isPracticeRequest(): boolean {
  return tokenClaims()?.app_metadata?.practice === true;
}

/** Refuse an action that would reach outside the app while in Practice Mode. */
export function blockInPractice(what?: string): void {
  if (isPracticeRequest()) throw new Error(what ? `Practice Mode: ${what}` : PRACTICE_BLOCK_MESSAGE);
}

/** Fictional practice addresses and numbers are never contacted, whoever asks. */
export function refuseFictionalRecipient(to: string | string[]): void {
  const list = Array.isArray(to) ? to : [to];
  if (list.some((r) => isFictionalRecipient(r))) {
    throw new Error("That is a fictional practice contact, so nothing was sent.");
  }
}

/** Keep a would-be email or text as a preview inside the caller's practice business. */
export async function savePracticePreview(p: { channel: "email" | "text"; to: string | string[]; subject?: string | null; body: string; label?: string | null }): Promise<void> {
  const userId = tokenClaims()?.sub;
  if (!userId || !isPracticeRequest()) return;
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const db = supabaseAdmin as Admin;
  const { data: prof } = await db.from("profiles").select("tenant_id").eq("id", userId).maybeSingle();
  if (!prof?.tenant_id) return;
  // The database refuses this row unless the business really is a practice business.
  const { error } = await db.from("practice_outbox").insert({
    tenant_id: prof.tenant_id,
    channel: p.channel,
    recipient: (Array.isArray(p.to) ? p.to.join(", ") : p.to).slice(0, 500),
    subject: p.subject?.slice(0, 500) ?? null,
    body: p.body.slice(0, 20000),
    label: p.label ?? null,
    created_by: userId,
  });
  if (error) console.error("[practice] preview not saved", error.message);
}

/** Drop-in for the managed email sender: real mail outside Practice Mode, a preview inside it. */
export async function sendEmailOrPreview(payload: any, options?: any): Promise<any> {
  if (isPracticeRequest()) {
    const body = typeof payload?.text === "string" && payload.text.trim()
      ? payload.text
      : String(payload?.html ?? "").replace(/<style[\s\S]*?<\/style>/gi, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    await savePracticePreview({ channel: "email", to: payload?.to, subject: payload?.subject, body, label: payload?.label });
    return { sent: true, practice: true };
  }
  refuseFictionalRecipient(payload?.to ?? "");
  const { sendLovableEmail } = await import("@lovable.dev/email-js");
  return sendLovableEmail(payload, options);
}

async function findUserIdByEmail(admin: Admin, email: string): Promise<string | null> {
  for (let page = 1; page <= 20; page += 1) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw new Error("Could not open Practice Mode right now. Please try again.");
    const users = data?.users ?? [];
    const match = users.find((u) => (u.email ?? "").toLowerCase() === email);
    if (match) return match.id;
    if (users.length < 200) return null;
  }
  return null;
}

/**
 * Makes sure this real owner/manager has their hidden practice identity (created once,
 * no password, undeliverable address) and returns a single-use sign-in code for it.
 * The caller must already have confirmed the person may switch.
 */
export async function practiceSignInCode(admin: Admin, real: { id: string; tenantId: string; fullName: string | null }): Promise<string> {
  const fail = (where: string, detail?: unknown): never => {
    console.error(`[practice] ${where}`, detail ?? "");
    throw new Error("Could not open Practice Mode right now. Please try again.");
  };
  const email = practiceEmailFor(real.id);
  const { data: tenantId, error: tErr } = await admin.rpc("ensure_practice_tenant", { _real: real.tenantId });
  if (tErr || !tenantId) fail("ensure_practice_tenant", tErr?.message);

  const { data: link } = await admin.from("practice_identities").select("practice_user_id").eq("real_user_id", real.id).maybeSingle();
  let practiceId: string | null = (link as any)?.practice_user_id ?? null;
  if (practiceId) {
    const { data: existing } = await admin.auth.admin.getUserById(practiceId);
    if (!existing?.user) practiceId = null;
  }
  if (!practiceId) {
    // Sign-in is invitation-only at the database; the practice address is allowed for the practice business only.
    const { error: allowErr } = await admin.from("allowed_signins")
      .upsert({ email, tenant_id: tenantId, invited_by: real.id }, { onConflict: "email" });
    if (allowErr) fail("allowed_signins", allowErr.message);
    const { data: created, error } = await admin.auth.admin.createUser({
      email,
      email_confirm: true,
      user_metadata: { full_name: real.fullName ?? "Practice administrator" },
      app_metadata: { practice: true },
    });
    practiceId = created?.user?.id ?? null;
    if (!practiceId) {
      if (error && /already been registered|email_exists/i.test(error.message)) practiceId = await findUserIdByEmail(admin, email);
      if (!practiceId) fail("createUser", error?.message);
    }
  }
  // The marker every server check relies on must be on the account before any sign-in.
  const { data: checked, error: markErr } = await admin.auth.admin.updateUserById(practiceId!, { app_metadata: { practice: true } });
  if (markErr || checked?.user?.app_metadata?.["practice"] !== true) fail("mark", markErr?.message);

  const { error: linkErr } = await admin.rpc("link_practice_identity", { _real: real.id, _practice: practiceId });
  if (linkErr) fail("link_practice_identity", linkErr.message);

  const { data: magic, error: magicErr } = await admin.auth.admin.generateLink({ type: "magiclink", email });
  const hashed = magic?.properties?.hashed_token;
  if (magicErr || !hashed) fail("generateLink", magicErr?.message);
  return hashed as string;
}
