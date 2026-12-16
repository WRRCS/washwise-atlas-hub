CREATE OR REPLACE FUNCTION public.tg_record_tip_from_payment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  inv record;
  paid bigint;
  already bigint;
  extra bigint;
  n int;
  share int;
  remainder int;
  emp record;
  i int := 0;
  eligible uuid[];
  received date;
BEGIN
  IF NEW.status <> 'succeeded' OR NEW.invoice_id IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND OLD.status = 'succeeded' THEN RETURN NEW; END IF;

  SELECT i.id, i.tenant_id, i.client_id, i.job_id,
         COALESCE(i.total_cents, i.amount_cents, 0) AS total,
         j.scheduled_start,
         COALESCE(cp.label, j.service_location_label) AS property_name
    INTO inv
    FROM public.invoices i
    LEFT JOIN public.jobs j ON j.id = i.job_id
    LEFT JOIN public.client_properties cp ON cp.id = j.property_id
   WHERE i.id = NEW.invoice_id;
  IF inv.id IS NULL THEN RETURN NEW; END IF;

  SELECT COALESCE(sum(amount_cents),0) INTO paid
    FROM public.payments WHERE invoice_id = inv.id AND status = 'succeeded';
  SELECT COALESCE(sum(amount_cents),0) INTO already
    FROM public.tips WHERE invoice_id = inv.id AND source = 'overpayment';
  extra := paid - inv.total - already;
  IF extra <= 0 THEN RETURN NEW; END IF;

  received := (COALESCE(NEW.processed_at, NEW.created_at) AT TIME ZONE 'America/Los_Angeles')::date;

  WITH recorded AS (
    SELECT v.employee_id AS id FROM public.job_visits v
     WHERE v.job_id = inv.job_id AND (v.arrived_at IS NOT NULL OR v.left_at IS NOT NULL)
    UNION
    SELECT te.user_id FROM public.time_entries te
     WHERE te.job_id = inv.job_id AND te.started_at IS NOT NULL
    UNION
    SELECT wc.user_id FROM public.work_clock_entries wc
     WHERE wc.job_id = inv.job_id AND wc.kind = 'work' AND wc.activity_type = 'work' AND wc.started_at IS NOT NULL
  ), eligible_workers AS (
    SELECT r.id FROM recorded r
     WHERE NOT EXISTS (
       SELECT 1 FROM public.user_roles ur
        WHERE ur.user_id = r.id AND ur.role IN ('owner', 'manager', 'super_admin')
     )
  )
  SELECT COALESCE(array_agg(e.id ORDER BY e.id), '{}')
    INTO eligible
    FROM recorded r
    LEFT JOIN eligible_workers e ON e.id = r.id;

  n := COALESCE(array_length(eligible, 1), 0);
  IF inv.job_id IS NULL OR n = 0 THEN
    INSERT INTO public.tips(
      tenant_id, payment_id, invoice_id, job_id, client_id, employee_id, amount_cents,
      total_tip_cents, eligible_employee_ids, property_name, payment_method,
      clean_date, received_date, employee_released, distribution_status, note
    ) VALUES (
      inv.tenant_id, NEW.id, inv.id, inv.job_id, inv.client_id, NULL, extra,
      extra, eligible, inv.property_name, NEW.provider::text,
      CASE WHEN inv.scheduled_start IS NULL THEN NULL ELSE (inv.scheduled_start AT TIME ZONE 'America/Los_Angeles')::date END,
      received, false, 'needs_review', 'No eligible employee with recorded work — review allocation'
    );
    RETURN NEW;
  END IF;

  share := extra / n;
  remainder := extra - share * n;
  FOR emp IN SELECT unnest(eligible) AS employee_id LOOP
    i := i + 1;
    INSERT INTO public.tips(
      tenant_id, payment_id, invoice_id, job_id, client_id, employee_id, amount_cents,
      total_tip_cents, eligible_employee_ids, property_name, payment_method,
      clean_date, received_date, employee_released, distribution_status
    ) VALUES (
      inv.tenant_id, NEW.id, inv.id, inv.job_id, inv.client_id, emp.employee_id,
      share + CASE WHEN i <= remainder THEN 1 ELSE 0 END,
      extra, eligible, inv.property_name, NEW.provider::text,
      CASE WHEN inv.scheduled_start IS NULL THEN NULL ELSE (inv.scheduled_start AT TIME ZONE 'America/Los_Angeles')::date END,
      received, false, 'pending_payroll'
    );
  END LOOP;
  RETURN NEW;
END
$function$;

REVOKE EXECUTE ON FUNCTION public.tg_record_tip_from_payment() FROM public, anon, authenticated;