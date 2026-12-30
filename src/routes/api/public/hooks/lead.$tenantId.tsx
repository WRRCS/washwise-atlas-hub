import { createFileRoute } from "@tanstack/react-router";

// Existing URL and per-business Website Integration token remain unchanged.
export const Route = createFileRoute("/api/public/hooks/lead/$tenantId")({
  server: { handlers: {
    POST: async ({ request, params }) => {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { handleWebsiteLead } = await import("@/lib/website-lead.server");
      return handleWebsiteLead(request, params.tenantId, supabaseAdmin);
    },
  } },
});
