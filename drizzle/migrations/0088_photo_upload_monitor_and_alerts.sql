ALTER TABLE public.photo_sync_status
  ADD COLUMN IF NOT EXISTS pending_bytes bigint,
  ADD COLUMN IF NOT EXISTS retry_attempts integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_success_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_attempt_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_error text,
  ADD COLUMN IF NOT EXISTS compression_enabled boolean,
  ADD COLUMN IF NOT EXISTS compression_reason text,
  ADD COLUMN IF NOT EXISTS progress_at timestamptz;
COMMENT ON COLUMN public.photo_sync_status.progress_at IS 'Server time the outstanding photo count last went down for this phone and appointment; used to notice a backlog that is not moving.';

CREATE TABLE public.photo_sync_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  employee_id uuid NOT NULL REFERENCES public.profiles(id),
  kind text NOT NULL CHECK (kind IN ('stalled_backlog','repeated_failures','compression_off','office_review')),
  photo_count integer NOT NULL DEFAULT 0,
  opened_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz
);
CREATE UNIQUE INDEX photo_sync_alerts_open_idx ON public.photo_sync_alerts(employee_id, kind) WHERE resolved_at IS NULL;
CREATE INDEX photo_sync_alerts_tenant_idx ON public.photo_sync_alerts(tenant_id, opened_at DESC);
CREATE INDEX photo_sync_alerts_employee_idx ON public.photo_sync_alerts(employee_id, kind, opened_at DESC);
GRANT SELECT ON public.photo_sync_alerts TO authenticated;
GRANT ALL ON public.photo_sync_alerts TO service_role;
ALTER TABLE public.photo_sync_alerts ENABLE ROW LEVEL SECURITY;
CREATE POLICY photo_sync_alerts_read ON public.photo_sync_alerts FOR SELECT TO authenticated
  USING (tenant_id = (select public.current_tenant_id()) AND ((select public.is_owner_or_manager()) OR (select public.is_super_admin())));

CREATE FUNCTION public.sync_photo_upload_alerts() RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n integer;
BEGIN
  -- Close alerts once the cleaner has nothing outstanding (or shrinking is back on).
  UPDATE public.photo_sync_alerts a SET resolved_at = now()
  WHERE a.resolved_at IS NULL AND CASE WHEN a.kind = 'compression_off'
    THEN NOT EXISTS (SELECT 1 FROM public.photo_sync_status s WHERE s.employee_id = a.employee_id AND s.compression_enabled IS FALSE)
    ELSE NOT EXISTS (SELECT 1 FROM public.photo_sync_status s WHERE s.employee_id = a.employee_id AND (cardinality(s.pending_ids) > 0 OR cardinality(s.failed_ids) > 0))
  END;

  WITH per AS (
    SELECT s.tenant_id, s.employee_id,
      sum(cardinality(s.pending_ids) + cardinality(s.failed_ids))::int AS outstanding,
      sum(cardinality(s.failed_ids))::int AS failed,
      sum(cardinality(s.review_ids))::int AS review,
      coalesce(max(s.retry_attempts) FILTER (WHERE cardinality(s.failed_ids) > 0), 0) AS attempts,
      max(coalesce(s.progress_at, s.observed_at)) FILTER (WHERE cardinality(s.pending_ids) + cardinality(s.failed_ids) > 0) AS progress_at,
      coalesce(bool_or(s.compression_enabled IS FALSE), false) AS compression_off
    FROM public.photo_sync_status s
    JOIN public.profiles p ON p.id = s.employee_id AND p.tenant_id = s.tenant_id
    GROUP BY s.tenant_id, s.employee_id
  ), due AS (
    SELECT per.tenant_id, per.employee_id, k.kind, k.n
    FROM per CROSS JOIN LATERAL (VALUES
      ('stalled_backlog', per.outstanding > 25 AND per.progress_at <= now() - interval '15 minutes', per.outstanding),
      ('repeated_failures', per.failed >= 3 AND per.attempts >= 3, per.failed),
      ('compression_off', per.compression_off, 0),
      ('office_review', per.review > 0, per.review)
    ) AS k(kind, active, n)
    WHERE k.active
      -- The same problem is announced once; it is not repeated while open or within 12 hours.
      AND NOT EXISTS (SELECT 1 FROM public.photo_sync_alerts x WHERE x.employee_id = per.employee_id AND x.kind = k.kind AND (x.resolved_at IS NULL OR x.opened_at > now() - interval '12 hours'))
  ), opened AS (
    INSERT INTO public.photo_sync_alerts(tenant_id, employee_id, kind, photo_count)
    SELECT tenant_id, employee_id, kind, n FROM due
    ON CONFLICT (employee_id, kind) WHERE resolved_at IS NULL DO NOTHING
    RETURNING id, tenant_id, employee_id, kind, photo_count
  ), recipients AS (
    SELECT DISTINCT r.tenant_id, r.user_id FROM public.user_roles r
    JOIN public.profiles p ON p.id = r.user_id AND p.tenant_id = r.tenant_id
    WHERE r.role IN ('owner','manager') AND p.is_active
  )
  INSERT INTO public.notifications(id, tenant_id, recipient_type, recipient_id, channel, template_name, payload, scheduled_for, status)
  SELECT md5('photo-alert:' || o.id::text || ':' || r.user_id::text)::uuid, o.tenant_id, 'owner', r.user_id, 'push', 'photo_upload_attention',
    jsonb_build_object('alert_id', o.id, 'employee_id', o.employee_id, 'kind', o.kind, 'photo_count', o.photo_count), now(), 'pending'
  FROM opened o JOIN recipients r ON r.tenant_id = o.tenant_id
  ON CONFLICT (id) DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;
REVOKE EXECUTE ON FUNCTION public.sync_photo_upload_alerts() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sync_photo_upload_alerts() TO service_role;