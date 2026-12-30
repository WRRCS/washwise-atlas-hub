// Server-only: sends one website estimate acknowledgment and records what is actually known about it.
// The database decides who may be emailed (new website lead, the business's own switch on, valid address,
// never Practice Mode) and hands out each send identity; this file never chooses a recipient itself.
import { EmailAPIError } from "@lovable.dev/email-js";

export type AckClaim = {
  lead_id: string; to: string; key: string;
  reply_to?: string | null; from_name?: string | null; data: Record<string, unknown>;
};
export type AckSendResult = { sent: true } | { sent: false; reason: "recipient_suppressed" };
export type AckSender = (claim: AckClaim) => Promise<AckSendResult>;
export type AckOutcome = { status: "sent" | "failed" | "delivery_unconfirmed"; reason: string | null };

const realSender: AckSender = async (claim) => {
  const { sendTemplateEmail } = await import("@/lib/email-templates/send-email");
  return sendTemplateEmail("estimate-acknowledgment", claim.to, {
    templateData: claim.data,
    idempotencyKey: claim.key,
    ...(claim.reply_to ? { replyTo: claim.reply_to } : {}),
    ...(claim.from_name ? { fromName: claim.from_name } : {}),
  });
};

/** "Failed" only when the message certainly did not leave; anything uncertain stays unconfirmed so a retry reuses the same identity. */
export function classifyAckError(error: unknown): AckOutcome {
  if (error instanceof EmailAPIError) {
    if (error.code === "domain_not_verified" || error.code === "emails_disabled") return { status: "failed", reason: "Email sending is not currently available for this business." };
    if (error.status === 429) return { status: "failed", reason: "The email service's hourly sending allowance was reached. Try again later." };
    if (error.status >= 400 && error.status < 500) return { status: "failed", reason: "The email service refused this message." };
  } else if (error instanceof Error && /fictional practice contact|is not configured|Template '.*' not found/.test(error.message)) {
    return { status: "failed", reason: "This message could not be prepared, so nothing was sent." };
  }
  return { status: "delivery_unconfirmed", reason: "The email service did not confirm whether it accepted this message." };
}

/** Sends a claimed acknowledgment once and saves the outcome. Never throws: the lead is already saved. */
export async function deliverAck(admin: any, claim: AckClaim, send: AckSender = realSender): Promise<AckOutcome> {
  let outcome: AckOutcome;
  try {
    const result = await send(claim);
    outcome = result.sent
      ? { status: "sent", reason: null }
      : { status: "failed", reason: "This address has unsubscribed from, or previously rejected, emails from this business." };
  } catch (error) {
    outcome = classifyAckError(error);
  }
  try {
    const { error } = await admin.rpc("finish_website_ack", { p_lead: claim.lead_id, p_status: outcome.status, p_error: outcome.reason });
    if (error) console.error("[website-ack] outcome not recorded");
  } catch {
    console.error("[website-ack] outcome not recorded");
  }
  return outcome;
}
