// Practice Mode rules shared by the browser and the server (no secrets, no I/O).

/** The hidden practice identity of a real administrator: an address that can never receive mail. */
export function practiceEmailFor(realUserId: string): string {
  return `practice-${realUserId}@practice.invalid`;
}

/** Whether a signed-in account is a practice identity (the marker is set by the system only). */
export function isPracticeUser(user: { app_metadata?: Record<string, unknown> | null } | null | undefined): boolean {
  return user?.app_metadata?.["practice"] === true;
}

/**
 * Fictional contacts used by practice data: ".invalid" email addresses and the reserved
 * 555-01xx phone range. These are never contacted, in or out of Practice Mode.
 */
export function isFictionalRecipient(to: string | null | undefined): boolean {
  const v = (to ?? "").trim().toLowerCase();
  if (!v) return false;
  if (v.includes("@")) return /\.invalid$/.test(v);
  const digits = v.replace(/\D/g, "");
  const national = digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
  return national.length === 10 && /^\d{3}55501\d{2}$/.test(national);
}

export type PracticeStatus = { is_practice: boolean; can_switch: boolean; real_ok: boolean; business_name: string | null };

export type PracticePreview = { id: string; channel: "email" | "text"; recipient: string; subject: string | null; body: string; created_at: string };

/** What happens when someone leaves Practice Mode. */
export function exitOutcome(input: { hasReturnSession: boolean; restored: boolean; restoredIsPractice: boolean }): "restored" | "signed_out" {
  return input.hasReturnSession && input.restored && !input.restoredIsPractice ? "restored" : "signed_out";
}
