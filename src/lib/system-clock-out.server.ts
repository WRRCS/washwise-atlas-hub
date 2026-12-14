import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { OUTLOOK_SENDER } from "./owner-email-events";
import { photoAlertClaimId } from "./photo-upload-alerts";
import { localDayBounds, localHour, SYSTEM_CLOCK_OUT_HOUR, systemClockOutEmail, systemClockOutReviewEmail } from "./system-clock-out";

type Row = { user_id: string; name: string | null; status: "clocked_out" | "needs_review"; reason?: string; ended_at?: string; entry_id: string; job_id?: string | null };

/** Nightly 6 PM (business time) check: closes forgotten clocks at the last Leaving time and emails the owner once per employee per day. */
export async function runSystemClockOut(db: SupabaseClient<Database>, now = new Date(), send?: (to: string, s: string, t: string) => Promise<unknown>) {
  const { data: tenants, error } = await db.from("tenants").select("id,timezone");
  if (error) throw new Error(error.message);
  const summary = { clockedOut: 0, review: 0, skippedTenants: 0 };
  for (const t of tenants ?? []) {
    const tz = t.timezone || "America/Los_Angeles";
    if (localHour(now, tz) !== SYSTEM_CLOCK_OUT_HOUR) { summary.skippedTenants++; continue; }
    const day = localDayBounds(now, tz);
    const { data: rows, error: rpcError } = await db.rpc("system_auto_clock_out", { _tenant: t.id, _day_start: day.start.toISOString(), _day_end: day.end.toISOString() });
    if (rpcError) throw new Error(rpcError.message);
    const list = (rows ?? []) as unknown as Row[];
    if (!list.length) continue;
    const { data: owners } = await db.from("user_roles").select("user_id").eq("tenant_id", t.id).eq("role", "owner");
    const { data: recipient } = await db.from("profiles").select("email").eq("tenant_id", t.id).eq("is_active", true).in("id", (owners ?? []).map((o) => o.user_id)).ilike("email", OUTLOOK_SENDER).limit(1).maybeSingle();
    for (const r of list) {
      if (r.status === "clocked_out") summary.clockedOut++; else summary.review++;
      if (!recipient?.email) continue;
      const claimId = await photoAlertClaimId(`system-clock-out:${t.id}:${r.user_id}:${day.key}`);
      const { error: claim } = await db.from("activity_log").insert({ id: claimId, tenant_id: t.id, actor_id: r.user_id, entity_type: "time_entry", entity_id: r.entry_id, action_type: "system:clock-out-auto-sending", description: JSON.stringify(r) });
      if (claim?.code === "23505") continue;
      if (claim) throw new Error(claim.message);
      let mail;
      if (r.status === "clocked_out") {
        const { data: job } = r.job_id ? await db.from("jobs").select("service_location_label,service_address").eq("id", r.job_id).maybeSingle() : { data: null };
        mail = systemClockOutEmail({ name: r.name || "Employee", leftAt: r.ended_at!, property: job?.service_location_label || job?.service_address || "last cleaning", tz });
      } else mail = systemClockOutReviewEmail({ name: r.name || "Employee", reason: r.reason || "" });
      let status = "failed"; let failure: string | null = null;
      try {
        if (send) await send(recipient.email, mail.subject, mail.text);
        else { const { sendOutlookAlert } = await import("./outlook-email.server"); await sendOutlookAlert(recipient.email, mail.subject, mail.text); }
        status = "accepted";
      } catch (e) { failure = e instanceof Error ? e.message : "send failed"; }
      await db.from("activity_log").update({ action_type: `system:clock-out-auto-${status}`, description: JSON.stringify({ ...r, error: failure }) }).eq("id", claimId);
    }
  }
  return summary;
}
