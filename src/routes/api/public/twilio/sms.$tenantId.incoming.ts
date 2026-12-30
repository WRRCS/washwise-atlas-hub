import { createFileRoute } from "@tanstack/react-router";
import { handleIncomingSms, incomingSmsStore } from "@/lib/sms-incoming.server";

export const Route = createFileRoute("/api/public/twilio/sms/$tenantId/incoming")({
  server: { handlers: { POST: async ({ request, params }) => {
    try { return await handleIncomingSms(request, params.tenantId, await incomingSmsStore(), process.env); }
    catch { return new Response("Unable to load messaging configuration", { status: 503 }); }
  } } },
});
