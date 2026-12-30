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
