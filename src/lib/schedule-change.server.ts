// Server-only: after a publish, email and text each affected team member "SCHEDULE CHANGE".
// Synchronous, at most once per person per publish (activity_log claim keyed by the publish
// moment), like the cancellation texts. Team only — never clients.
import {
  SCHEDULE_URL, changeLineLabel, scheduleChangeRecipients, scheduleChangeText,
  type PublishNotify, type PublishedJob, type ScheduleChangeOutcome,
} from "@/lib/schedule-change";

/** The draft cleanings a publish of this window is about to make visible (read as the caller). */
export async function draftJobIds(supabase: any, from: string, to: string): Promise<string[]> {
  const { data } = await supabase.from("jobs").select("id").is("published_at", null).gte("scheduled_start", from).lt("scheduled_start", to);
  return (data ?? []).map((j: { id: string }) => j.id);
}

export async function announceScheduleChange(opts: {
  tenantId: string; actorId: string; notify: PublishNotify; jobIds: string[];
}): Promise<ScheduleChangeOutcome> {
  const out: ScheduleChangeOutcome = { texted: [], emailed: [], missed: [] };
  if (opts.notify === "none" || !opts.jobIds.length) return out;
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const db = supabaseAdmin as any;

  // Only cleanings this publish really made visible count.
  const { data: jobs } = await db.from("jobs")
    .select("id, status, scheduled_start, scheduled_end, service_location_label, assigned_to, published_at")
    .eq("tenant_id", opts.tenantId).in("id", opts.jobIds).not("published_at", "is", null);
  if (!jobs?.length) return out;
  const [{ data: links }, { data: team }, { data: tenant }, { data: cfg }] = await Promise.all([
    db.from("job_employees").select("job_id, employee_id, scheduled_start, scheduled_end").in("job_id", jobs.map((j: any) => j.id)),
    db.from("profiles").select("id, full_name, phone, email, language").eq("tenant_id", opts.tenantId).eq("is_active", true),
    db.from("tenants").select("timezone").eq("id", opts.tenantId).maybeSingle(),
    db.from("voice_agent_config").select("twilio_phone_number").eq("tenant_id", opts.tenantId).maybeSingle(),
  ]);
  const tz = tenant?.timezone || "America/Los_Angeles";
  const published: PublishedJob[] = jobs.map((j: any) => {
    const cleaners = (links ?? []).filter((l: any) => l.job_id === j.id)
      .map((l: any) => ({ employee_id: l.employee_id, scheduled_start: l.scheduled_start, scheduled_end: l.scheduled_end }));
    if (j.assigned_to && !cleaners.some((c: any) => c.employee_id === j.assigned_to)) cleaners.push({ employee_id: j.assigned_to, scheduled_start: null, scheduled_end: null });
    return { id: j.id, status: j.status, scheduled_start: j.scheduled_start, scheduled_end: j.scheduled_end, place: j.service_location_label, cleaners };
  });
  const recipients = scheduleChangeRecipients({
    notify: opts.notify, jobs: published, activeTeamIds: (team ?? []).map((p: any) => p.id), actorId: opts.actorId,
  });
  if (!recipients.length) return out;

  const { twilioConfigured, sendViaTwilio, businessTextNumber } = await import("@/lib/sms.server");
  const { normalizePhoneE164 } = await import("@/lib/phone");
  const { photoAlertClaimId } = await import("@/lib/photo-upload-alerts");
  const { sendTemplateEmail } = await import("@/lib/email-templates/send-email");
  const from = normalizePhoneE164(await businessTextNumber(cfg?.twilio_phone_number ?? null).catch(() => null));
  const canText = twilioConfigured() && !!from;
  const publishMoment = jobs.map((j: any) => j.published_at as string).sort().at(-1);

  await Promise.all(recipients.map(async (r) => {
    const p = (team ?? []).find((x: any) => x.id === r.employeeId);
    if (!p) return;
    const name = (p.full_name ?? "Team member").split(" ")[0];
    const claimId = await photoAlertClaimId(`schedule-change:${r.employeeId}:${publishMoment}`);
    const { error: claim } = await db.from("activity_log").insert({
      id: claimId, tenant_id: opts.tenantId, actor_id: opts.actorId, entity_type: "profile", entity_id: r.employeeId,
      action_type: "system:schedule-change-sending", description: JSON.stringify({ employee_id: r.employeeId, cleanings: r.lines.length }),
    });
    if (claim?.code === "23505") return; // already told about this publish
    if (claim) { out.missed.push({ name, reason: "could not record" }); return; }

    const detail: Record<string, unknown> = { employee_id: r.employeeId, cleanings: r.lines.length };
    const to = normalizePhoneE164(p.phone ?? null);
    if (!to) { out.missed.push({ name, reason: "no phone number" }); detail["text"] = "no phone number"; }
    else if (!canText) { out.missed.push({ name, reason: "texting not set up" }); detail["text"] = "texting not set up"; }
    else {
      try {
        detail["text"] = await sendViaTwilio({ to, from: from!, body: scheduleChangeText({ lines: r.lines, tz, language: p.language }) });
        out.texted.push(name);
      } catch (e) {
        detail["text"] = `failed: ${e instanceof Error ? e.message : "unknown"}`;
        out.missed.push({ name, reason: "text failed" });
      }
    }
    if (!p.email) { out.missed.push({ name, reason: "no email address" }); detail["email"] = "no email address"; }
    else {
      try {
        const res = await sendTemplateEmail("schedule-change", p.email, {
          idempotencyKey: `schedule-change-${claimId}`,
          templateData: {
            firstName: name, language: p.language === "uk" ? "uk" : "en", url: SCHEDULE_URL,
            lines: r.lines.map((l) => changeLineLabel(l, tz, p.language)),
          },
        });
        if (res.sent) { out.emailed.push(name); detail["email"] = "sent"; }
        else { out.missed.push({ name, reason: "email unsubscribed or blocked" }); detail["email"] = res.reason; }
      } catch (e) {
        detail["email"] = `failed: ${e instanceof Error ? e.message : "unknown"}`;
        out.missed.push({ name, reason: "email failed" });
      }
    }
    await db.from("activity_log").update({ action_type: "system:schedule-change-sent", description: JSON.stringify(detail) }).eq("id", claimId);
  }));
  return out;
}
