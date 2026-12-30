import { z } from "zod";

const text = z.string().nullable().optional();
export const websiteLeadSchema = z.object({
  submission_id: z.string().trim().min(1).max(200),
  name: z.string().min(1).max(200),
  email: z.union([z.string().email(), z.literal("")]).nullable().optional(),
  phone: text, city: text, service: text, frequency: text,
  property_size: z.union([z.string(), z.number()]).nullable().optional(),
  requested_service_date: text, message: text,
  submitted_at: z.string().datetime({ offset: true }).optional(),
}).passthrough();

/** Reject oversized requests explicitly; never silently shorten customer notes. */
export function normalizeWebsiteLead(raw: Record<string, unknown>) {
  return websiteLeadSchema.parse({
    ...raw,
    name: raw.name ?? raw.full_name ?? raw.Name,
    email: raw.email ?? raw.Email,
    phone: raw.phone ?? raw.Phone,
    city: raw.city ?? raw.City,
    service: raw.service ?? raw.service_type ?? raw.Service,
    frequency: raw.frequency ?? raw.Frequency,
    property_size: raw.property_size ?? raw.size ?? raw.Size,
    requested_service_date: raw.requested_service_date ?? raw.date ?? raw.Date,
    message: raw.message ?? raw.notes ?? raw.Notes,
  });
}

export type AckStatus = "pending" | "sent" | "failed" | "delivery_unconfirmed" | "no_email" | "disabled";
/** A send still marked in progress after this long has an unknown outcome. */
export const ACK_STALE_MS = 5 * 60 * 1000;
const ACK_META: Record<AckStatus, { label: string; className: string; help: string }> = {
  pending: { label: "Pending", className: "bg-muted text-foreground", help: "The acknowledgment is being sent." },
  sent: { label: "Sent", className: "bg-success/15 text-success", help: "Accepted by the email service. Arrival in the customer's inbox is not confirmed." },
  failed: { label: "Failed", className: "bg-destructive/15 text-destructive", help: "The acknowledgment was not sent. The lead itself is saved." },
  delivery_unconfirmed: { label: "Delivery Unconfirmed", className: "bg-warning/15 text-warning", help: "It is not known whether the email service accepted the acknowledgment. Sending again will not create a second copy if the first one went out." },
  no_email: { label: "No Email", className: "bg-muted text-muted-foreground", help: "No valid email address was submitted, so no acknowledgment was sent." },
  disabled: { label: "Disabled", className: "bg-muted text-muted-foreground", help: "Acknowledgments were switched off when this request arrived, so none was sent." },
};
/** What to show for a lead's acknowledgment; null for leads that never get one (hand-entered, earlier or imported). */
export function ackDisplay(status: string | null | undefined, claimedAt: string | null | undefined, now = Date.now()) {
  if (!status || !(status in ACK_META)) return null;
  const stale = status === "pending" && (!claimedAt || now - new Date(claimedAt).getTime() > ACK_STALE_MS);
  const shown: AckStatus = stale ? "delivery_unconfirmed" : (status as AckStatus);
  return { status: shown, ...ACK_META[shown], canRetry: shown === "failed" || shown === "delivery_unconfirmed" };
}

export const LEAD_STATUS_META = {
  new: { label: "New", className: "bg-brand/15 text-brand" },
  contacted: { label: "Contacted", className: "bg-warning/15 text-warning" },
  qualified: { label: "Estimate Scheduled", className: "bg-muted text-foreground" },
  estimate_sent: { label: "Estimate Sent", className: "bg-muted text-foreground" },
  follow_up_needed: { label: "Follow-Up Needed", className: "bg-warning/15 text-warning" },
  won: { label: "Converted to Customer", className: "bg-success/15 text-success" },
  lost: { label: "Declined", className: "bg-muted text-muted-foreground" },
  archived: { label: "Archived", className: "bg-muted text-muted-foreground" },
} as const;
