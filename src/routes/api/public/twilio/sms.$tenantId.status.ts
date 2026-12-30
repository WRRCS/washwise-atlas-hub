import { createFileRoute } from "@tanstack/react-router";
import { verifyTwilioSignature } from "@/lib/twilio-signature.server";
import { z } from "zod";

// Twilio POSTs delivery status events here (queued, sent, delivered, failed,
// undelivered). Configure as the statusCallback URL when sending via
// sendViaTwilio (see src/lib/sms.server.ts).
export const Route = createFileRoute("/api/public/twilio/sms/$tenantId/status")({
  server: {
    handlers: {
      POST: async ({ request, params }) => {
        const tenantId = params.tenantId;
        if (!z.string().uuid().safeParse(tenantId).success) return new Response("Not found", { status: 404 });
        const { supabaseAdmin: admin } = await import("@/integrations/supabase/client.server");
        const { data: cfg, error: configError } = await admin.from("sms_incoming_config").select("*").eq("tenant_id", tenantId).maybeSingle();
        if (configError) return new Response("Configuration unavailable", { status: 503 });
        const token = cfg ? process.env[cfg.auth_token_secret_name] : undefined;
        const form = await request.formData();
        if (!token || !verifyTwilioSignature(request, form, token)) return new Response("Invalid signature", { status: 403 });
        if (form.get("AccountSid") !== cfg?.account_sid) return new Response("ok");
        const sid = String(form.get("MessageSid") ?? form.get("SmsSid") ?? "");
        const status = String(form.get("MessageStatus") ?? "");
        if (/^(SM|MM)[0-9a-fA-F]{32}$/.test(sid) && status && status.length < 100) {
          const { error } = await admin.from("sms_messages").update({ status }).eq("twilio_sid", sid).eq("tenant_id", tenantId).eq("direction", "outbound");
          if (error) return new Response("Status save unavailable", { status: 503 });
        }

        return new Response("ok");
      },
    },
  },
});
