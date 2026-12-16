CREATE OR REPLACE FUNCTION public.admin_set_tip_allocations(
  _payment_id uuid,
  _employee_ids uuid[],
  _amount_cents integer[],
  _admin_note text DEFAULT NULL
)
RETURNS integer
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO 'public'
AS $function$
DECLARE
  template record;
  expected bigint;
  allocated bigint;
  distinct_count integer;
  allocation record;
BEGIN
  IF NOT public.is_owner_or_manager() THEN
    RAISE EXCEPTION 'Only owners and managers can correct tip allocations';
  END IF;
  IF _payment_id IS NULL OR _employee_ids IS NULL OR _amount_cents IS NULL
     OR cardinality(_employee_ids) = 0 OR cardinality(_employee_ids) <> cardinality(_amount_cents) THEN
    RAISE EXCEPTION 'Choose matching employees and allocation amounts';
  END IF;
  SELECT count(DISTINCT employee_id) INTO distinct_count FROM unnest(_employee_ids) AS employee_id;
  IF distinct_count <> cardinality(_employee_ids) THEN
    RAISE EXCEPTION 'Each employee can appear only once';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(_amount_cents) AS amount WHERE amount IS NULL OR amount < 0)
     OR EXISTS (SELECT 1 FROM unnest(_employee_ids) AS employee_id WHERE employee_id IS NULL) THEN
    RAISE EXCEPTION 'Allocations need employees and nonnegative amounts';
  END IF;

  PERFORM t.id FROM public.tips t
   WHERE t.payment_id = _payment_id AND t.tenant_id = public.current_tenant_id()
   FOR UPDATE;
  SELECT t.tenant_id, t.invoice_id, t.job_id, t.client_id, t.property_name,
         t.payment_method, t.clean_date, t.received_date, t.source
    INTO template FROM public.tips t
   WHERE t.payment_id = _payment_id AND t.tenant_id = public.current_tenant_id()
   ORDER BY t.id LIMIT 1;
  IF template.tenant_id IS NULL THEN
    RAISE EXCEPTION 'Payment tip not found or not allowed';
  END IF;
  SELECT COALESCE(max(t.total_tip_cents), sum(t.amount_cents)) INTO expected
    FROM public.tips t WHERE t.payment_id = _payment_id;
  SELECT sum(amount) INTO allocated FROM unnest(_amount_cents) AS amount;
  IF allocated IS DISTINCT FROM expected THEN
    RAISE EXCEPTION 'Allocations must add up to the total tip received';
  END IF;

  DELETE FROM public.tips t WHERE t.payment_id = _payment_id AND t.tenant_id = template.tenant_id;
  FOR allocation IN
    SELECT employee_id, amount_cents FROM unnest(_employee_ids, _amount_cents) AS u(employee_id, amount_cents)
     WHERE amount_cents > 0
  LOOP
    INSERT INTO public.tips(
      tenant_id, payment_id, invoice_id, job_id, client_id, employee_id, amount_cents,
      total_tip_cents, eligible_employee_ids, property_name, payment_method, clean_date,
      received_date, source, note, employee_released, distribution_status, paid
    ) VALUES (
      template.tenant_id, _payment_id, template.invoice_id, template.job_id, template.client_id,
      allocation.employee_id, allocation.amount_cents, expected, _employee_ids, template.property_name,
      template.payment_method, template.clean_date, template.received_date, template.source,
      COALESCE(_admin_note, 'Customer-designated or administrator-corrected allocation; release review required'),
      false, 'pending_payroll', false
    );
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM public.tips WHERE payment_id = _payment_id) THEN
    RAISE EXCEPTION 'At least one allocation must be greater than zero';
  END IF;
  RETURN cardinality(_employee_ids);
END
$function$;

REVOKE EXECUTE ON FUNCTION public.admin_set_tip_allocations(uuid, uuid[], integer[], text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_tip_allocations(uuid, uuid[], integer[], text) TO authenticated, service_role;