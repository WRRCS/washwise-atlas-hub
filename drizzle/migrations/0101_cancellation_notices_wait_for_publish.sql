CREATE TABLE public.schedule_cancel_notices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  job_id uuid NOT NULL,
  client_id uuid,
  scheduled_start timestamptz NOT NULL,
  scheduled_end timestamptz NOT NULL,
  cleaners jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz
);

CREATE INDEX schedule_cancel_notices_job_id_idx ON public.schedule_cancel_notices (job_id);
CREATE INDEX schedule_cancel_notices_pending_idx ON public.schedule_cancel_notices (tenant_id, scheduled_start) WHERE processed_at IS NULL;

GRANT SELECT ON public.schedule_cancel_notices TO authenticated;
GRANT ALL ON public.schedule_cancel_notices TO service_role;

ALTER TABLE public.schedule_cancel_notices ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Managers read cancellation notices" ON public.schedule_cancel_notices
  FOR SELECT TO authenticated
  USING (tenant_id = public.current_tenant_id() AND public.is_owner_or_manager());