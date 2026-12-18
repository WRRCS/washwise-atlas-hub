import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { exitOutcome, isFictionalRecipient, isPracticeUser, practiceEmailFor } from "@/lib/practice";

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

describe("Practice Mode identity", () => {
  it("uses an address that can never receive mail, tied to the real administrator", () => {
    const email = practiceEmailFor("11111111-2222-3333-4444-555555555555");
    expect(email).toBe("practice-11111111-2222-3333-4444-555555555555@practice.invalid");
    expect(isFictionalRecipient(email)).toBe(true);
  });

  it("recognises a practice identity only from the system-set marker", () => {
    expect(isPracticeUser({ app_metadata: { practice: true } })).toBe(true);
    expect(isPracticeUser({ app_metadata: { practice: "true" } })).toBe(false);
    expect(isPracticeUser({ app_metadata: {} })).toBe(false);
    expect(isPracticeUser(null)).toBe(false);
  });

  it("returns to the real account only when a real session came back; otherwise signs out", () => {
    expect(exitOutcome({ hasReturnSession: true, restored: true, restoredIsPractice: false })).toBe("restored");
    expect(exitOutcome({ hasReturnSession: false, restored: false, restoredIsPractice: false })).toBe("signed_out");
    expect(exitOutcome({ hasReturnSession: true, restored: false, restoredIsPractice: false })).toBe("signed_out");
    expect(exitOutcome({ hasReturnSession: true, restored: true, restoredIsPractice: true })).toBe("signed_out");
  });
});

describe("Fictional practice contacts are never contacted", () => {
  it("treats .invalid emails and 555-01xx numbers as fictional", () => {
    expect(isFictionalRecipient("riley.vance@practice.invalid")).toBe(true);
    expect(isFictionalRecipient("(360) 555-0104")).toBe(true);
    expect(isFictionalRecipient("+13605550100")).toBe(true);
  });
  it("leaves real contacts alone", () => {
    expect(isFictionalRecipient("info@washrinserepeatcleaning.com")).toBe(false);
    expect(isFictionalRecipient("(360) 685-1260")).toBe(false);
    expect(isFictionalRecipient("+13605551234")).toBe(false);
    expect(isFictionalRecipient("")).toBe(false);
  });
});

describe("Practice Mode send and payment blocks stay wired in", () => {
  const helper = (file: string, marker: string) => expect(read(file)).toContain(marker);

  it("every low-level sender asks Practice Mode first", () => {
    helper("src/lib/sms.server.ts", "isPracticeRequest()");
    helper("src/lib/sms.server.ts", "savePracticePreview");
    helper("src/lib/outlook-email.server.ts", "isPracticeRequest()");
    helper("src/lib/push.server.ts", "isPracticeRequest()");
    helper("src/lib/stripe.server.ts", "isPracticeRequest()");
    helper("src/lib/email-templates/send-email.ts", "sendEmailOrPreview");
  });

  it("no server code emails through the managed sender except the Practice Mode gate", () => {
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(join(process.cwd(), dir), { withFileTypes: true })) {
        const p = `${dir}/${entry.name}`;
        if (entry.isDirectory()) { walk(p); continue; }
        if (!/\.tsx?$/.test(entry.name) || p === "src/lib/practice.server.ts") continue;
        if (/from ["']@lovable\.dev\/email-js["']\)|[^:]\s+sendLovableEmail\s*\}\s*=\s*await import\(["']@lovable\.dev\/email-js/.test(read(p))) offenders.push(p);
        if (/import\(["']@lovable\.dev\/email-js["']\)/.test(read(p))) offenders.push(p);
      }
    };
    walk("src/lib");
    walk("src/routes");
    expect(offenders).toEqual([]);
  });

  it("invitations, outside connections and phone alert registration are refused in Practice Mode", () => {
    const blocked: Array<[string, string[]]> = [
      ["src/lib/entities.functions.ts", ["inviteEmployee", "sendMagicLinkInvite", "impersonateEmployee"]],
      ["src/lib/turno.functions.ts", ["connectTurno", "rotateTurnoSecret", "updateTurnoTiming", "disconnectTurno"]],
      ["src/lib/integrations.functions.ts", ["setIntegrationConnected", "rotateGodaddyWebhookToken"]],
      ["src/lib/photo-sync.functions.ts", ["confirmTurnoPhotos"]],
      ["src/lib/push.functions.ts", ["savePushSubscription", "sendTestPush"]],
      ["src/lib/leads.functions.ts", ["sendTestLeadWebhook"]],
      ["src/lib/ai.functions.ts", ["sendAiMessage", "setAiEnabled"]],
    ];
    for (const [file, names] of blocked) {
      const src = read(file);
      for (const name of names) {
        const start = src.indexOf(`export const ${name} = createServerFn`);
        expect(start, `${name} exists`).toBeGreaterThan(-1);
        const next = src.indexOf("export const ", start + 10);
        const body = src.slice(start, next === -1 ? undefined : next);
        expect(body, `${name} is blocked in Practice Mode`).toContain("blockInPractice(");
      }
    }
  });

  it("the public card checkout refuses practice businesses before reaching the payment company", () => {
    const src = read("src/lib/invoice-checkout.functions.ts");
    const guard = src.indexOf("owner.is_practice !== false");
    expect(guard).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(src.indexOf("createStripeClient(data.environment"));
  });

  it("switching into Practice Mode keeps this phone's real alert registration", () => {
    const root = read("src/routes/__root.tsx");
    expect(root).toContain("if (!practiceHop) void import('@/lib/push-client')");
    const push = read("src/lib/push-client.ts");
    expect(push.match(/practiceModeActive\(\)/g)?.length).toBe(3);
  });
});
