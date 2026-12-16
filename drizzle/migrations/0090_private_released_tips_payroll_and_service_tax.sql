ALTER TABLE public.tips
  ADD COLUMN employee_released boolean NOT NULL DEFAULT true,
  ADD COLUMN released_at timestamptz,
  ADD COLUMN released_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN distribution_status text NOT NULL DEFAULT 'pending_payroll',
  ADD COLUMN property_name text,
  ADD COLUMN payment_method text,
  ADD COLUMN total_tip_cents integer,
  ADD COLUMN eligible_employee_ids uuid[] NOT NULL DEFAULT '{}',
  ADD COLUMN payroll_period_start date;

ALTER TABLE public.service_types
  ADD COLUMN is_taxable boolean NOT NULL DEFAULT false;

UPDATE public.tips
SET employee_released = CASE WHEN source = 'manual' THEN true ELSE false END,
    distribution_status = CASE WHEN paid THEN 'paid' ELSE 'pending_payroll' END,
    total_tip_cents = amount_cents,
    payment_method = CASE WHEN source = 'manual' THEN 'cash' ELSE payment_method END,
    payroll_period_start = received_date - (EXTRACT(ISODOW FROM received_date)::integer - 1);

UPDATE public.tips t
SET property_name = COALESCE(cp.label, j.service_location_label),
    clean_date = COALESCE(t.clean_date, (j.scheduled_start AT TIME ZONE 'America/Los_Angeles')::date),
    client_id = COALESCE(t.client_id, j.client_id)
FROM public.jobs j
LEFT JOIN public.client_properties cp ON cp.id = j.property_id
WHERE t.job_id = j.id;

UPDATE public.tips t
SET payment_method = p.provider::text
FROM public.payments p
WHERE t.payment_id = p.id;

ALTER TABLE public.tips
  ADD CONSTRAINT tips_distribution_status_check
    CHECK (distribution_status IN ('needs_review', 'pending_payroll', 'paid')),
  ADD CONSTRAINT tips_total_tip_cents_check
    CHECK (total_tip_cents IS NULL OR total_tip_cents >= 0);

CREATE INDEX tips_released_by_idx ON public.tips(released_by);
CREATE INDEX tips_payroll_period_idx ON public.tips(tenant_id, payroll_period_start, employee_id);
CREATE UNIQUE INDEX tips_payment_employee_unique
  ON public.tips(payment_id, COALESCE(employee_id, '00000000-0000-0000-0000-000000000000'::uuid))
  WHERE payment_id IS NOT NULL;

DROP POLICY "employees view own tips" ON public.tips;
CREATE POLICY "employees view own released tips"
ON public.tips FOR SELECT TO authenticated
USING (
  tenant_id = current_tenant_id()
  AND employee_id = (select auth.uid())
  AND employee_released
);

CREATE OR REPLACE FUNCTION public.tg_tip_status_consistency()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
BEGIN
  NEW.payroll_period_start := NEW.received_date - (EXTRACT(ISODOW FROM NEW.received_date)::integer - 1);
  IF TG_OP = 'INSERT' THEN
    IF NEW.paid AND NEW.distribution_status <> 'paid' THEN
      NEW.distribution_status := 'paid';
    ELSIF NEW.distribution_status = 'paid' THEN
      NEW.paid := true;
    END IF;
  ELSE
    IF NEW.distribution_status IS DISTINCT FROM OLD.distribution_status THEN
      NEW.paid := NEW.distribution_status = 'paid';
      IF NOT NEW.paid THEN NEW.paid_out_date := NULL; END IF;
    ELSIF NEW.paid IS DISTINCT FROM OLD.paid THEN
      NEW.distribution_status := CASE WHEN NEW.paid THEN 'paid' ELSE 'pending_payroll' END;
      IF NOT NEW.paid THEN NEW.paid_out_date := NULL; END IF;
    END IF;
  END IF;
  IF NEW.paid AND NEW.paid_out_date IS NULL THEN
    NEW.paid_out_date := (now() AT TIME ZONE 'America/Los_Angeles')::date;
  END IF;
  RETURN NEW;
END
$function$;

CREATE TRIGGER tips_status_consistency
BEFORE INSERT OR UPDATE ON public.tips
FOR EACH ROW EXECUTE FUNCTION public.tg_tip_status_consistency();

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
  has_manager boolean := false;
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
  SELECT COALESCE(array_agg(e.id ORDER BY e.id), '{}'),
         COALESCE(bool_or(EXISTS (
           SELECT 1 FROM public.user_roles ur WHERE ur.user_id = r.id AND ur.role = 'manager'
         )), false)
    INTO eligible, has_manager
    FROM recorded r
    LEFT JOIN eligible_workers e ON e.id = r.id;

  n := COALESCE(array_length(eligible, 1), 0);
  IF inv.job_id IS NULL OR n = 0 OR has_manager THEN
    INSERT INTO public.tips(
      tenant_id, payment_id, invoice_id, job_id, client_id, employee_id, amount_cents,
      total_tip_cents, eligible_employee_ids, property_name, payment_method,
      clean_date, received_date, employee_released, distribution_status, note
    ) VALUES (
      inv.tenant_id, NEW.id, inv.id, inv.job_id, inv.client_id, NULL, extra,
      extra, eligible, inv.property_name, NEW.provider::text,
      CASE WHEN inv.scheduled_start IS NULL THEN NULL ELSE (inv.scheduled_start AT TIME ZONE 'America/Los_Angeles')::date END,
      received, false, 'needs_review',
      CASE
        WHEN has_manager THEN 'Manager work needs allocation review'
        WHEN eligible IS NOT NULL AND array_length(eligible, 1) > 0 THEN 'Only owners have recorded work — review allocation'
        ELSE 'No recorded cleaner work — review allocation'
      END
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