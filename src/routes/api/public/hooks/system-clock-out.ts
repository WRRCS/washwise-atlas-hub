import { createFileRoute } from "@tanstack/react-router";
import { authenticateCronRequest } from "@/integrations/supabase/cron-auth";

// Cron endpoint: at 6 PM business time, clocks out employees still clocked in at their
// last Leaving time and emails the owner. Called hourly-at-two-times by the managed scheduler.
export const Route = createFileRoute("/api/public/hooks/system-clock-out")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const denied = await authenticateCronRequest(request);
        if (denied) return denied;
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { runSystemClockOut } = await import("@/lib/system-clock-out.server");
        try {
          return Response.json({ ok: true, ...(await runSystemClockOut(supabaseAdmin)) });
        } catch (err) {
          return Response.json({ ok: false, error: err instanceof Error ? err.message : "failed" }, { status: 500 });
        }
      },
    },
  },
});
