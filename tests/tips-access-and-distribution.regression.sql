-- Payment-tip rule: held for manual administrator review and distribution; private until released. All fixtures and role changes roll back.
DO $$
DECLARE
  tid uuid;
  people uuid[];
  emp1 uuid; emp2 uuid; own uuid; mgr uuid;
  svc uuid; client uuid;
  job1 uuid := gen_random_uuid(); job2 uuid := gen_random_uuid(); job3 uuid := gen_random_uuid();
  inv1 uuid := gen_random_uuid(); inv2 uuid := gen_random_uuid(); inv3 uuid := gen_random_uuid();
  pay1 uuid := gen_random_uuid(); pay2 uuid := gen_random_uuid(); pay3 uuid := gen_random_uuid();
  allocation uuid; manual uuid := gen_random_uuid();
  seen int; cents int; passed boolean := false;
BEGIN
  SELECT tenant_id INTO tid FROM public.user_roles WHERE role = 'owner' LIMIT 1;
  SELECT id INTO svc FROM public.service_types WHERE tenant_id = tid LIMIT 1;
  SELECT ARRAY(SELECT id FROM public.profiles WHERE tenant_id = tid ORDER BY id LIMIT 4) INTO people;
  IF tid IS NULL OR svc IS NULL OR array_length(people, 1) < 4 THEN
    RAISE EXCEPTION 'Need one tenant, one service and four profiles for the rolled-back test';
  END IF;
  emp1 := people[1]; emp2 := people[2]; own := people[3]; mgr := people[4];

  BEGIN
    DELETE FROM public.user_roles WHERE user_id = ANY(people);
    INSERT INTO public.user_roles(user_id, tenant_id, role) VALUES
      (emp1, tid, 'employee'), (emp2, tid, 'employee'), (own, tid, 'owner'), (mgr, tid, 'manager');

    INSERT INTO public.clients(tenant_id, first_name, last_name) VALUES (tid, 'Tip Test', 'Rollback') RETURNING id INTO client;
    INSERT INTO public.jobs(id, tenant_id, client_id, service_type_id, scheduled_start, scheduled_end, service_address, service_location_label) VALUES
      (job1, tid, client, svc, '2026-12-10 18:00+00', '2026-12-10 20:00+00', '100 Test St', 'Test property'),
      (job2, tid, client, svc, '2026-12-11 18:00+00', '2026-12-11 20:00+00', '100 Test St', 'Test property'),
      (job3, tid, client, svc, '2026-12-12 18:00+00', '2026-12-12 20:00+00', '100 Test St', 'Test property');

    -- Two employees plus an owner and manager have recorded work on job1.
    INSERT INTO public.job_visits(tenant_id, job_id, employee_id, arrived_at, left_at) VALUES
      (tid, job1, emp1, '2026-12-10 18:00+00', '2026-12-10 20:00+00'),
      (tid, job1, emp2, '2026-12-10 18:00+00', '2026-12-10 20:00+00'),
      (tid, job1, own, '2026-12-10 18:00+00', '2026-12-10 20:00+00'),
      (tid, job1, mgr, '2026-12-10 18:00+00', '2026-12-10 20:00+00');
    -- job3 has only owner/manager work; job2 deliberately has none.
    INSERT INTO public.job_visits(tenant_id, job_id, employee_id, arrived_at, left_at) VALUES
      (tid, job3, own, '2026-12-12 18:00+00', '2026-12-12 20:00+00'),
      (tid, job3, mgr, '2026-12-12 18:00+00', '2026-12-12 20:00+00');

    INSERT INTO public.invoices(id, tenant_id, client_id, job_id, number, total_cents, amount_cents) VALUES
      (inv1, tid, client, job1, 'TEST-TIP-1', 10000, 10000),
      (inv2, tid, client, job2, 'TEST-TIP-2', 10000, 10000),
      (inv3, tid, client, job3, 'TEST-TIP-3', 10000, 10000);
    INSERT INTO public.payments(id, tenant_id, invoice_id, provider, amount_cents, net_to_business_cents, status, processed_at) VALUES
      (pay1, tid, inv1, 'manual', 14000, 14000, 'succeeded', '2026-12-15 20:00+00'),
      (pay2, tid, inv2, 'manual', 15000, 15000, 'succeeded', '2026-12-15 20:00+00'),
      (pay3, tid, inv3, 'manual', 16000, 16000, 'succeeded', '2026-12-15 20:00+00');

    -- Current rule: nothing is split automatically. The $40 paid above the invoice is held as ONE
    -- unassigned Needs Review tip for an administrator to assign by hand.
    SELECT count(*) INTO seen FROM public.tips WHERE payment_id = pay1;
    IF seen <> 1 THEN RAISE EXCEPTION 'A payment tip should be held as one record, got %', seen; END IF;
    SELECT count(*) INTO seen FROM public.tips
     WHERE payment_id = pay1 AND employee_id IS NULL AND amount_cents = 4000 AND total_tip_cents = 4000
       AND distribution_status = 'needs_review' AND NOT employee_released AND NOT COALESCE(paid, false);
    IF seen <> 1 THEN RAISE EXCEPTION 'The held tip should be $40, unassigned, Needs Review, unreleased and unpaid'; END IF;
    SELECT count(*) INTO seen FROM public.tips WHERE payment_id = pay1 AND employee_id IS NOT NULL;
    IF seen <> 0 THEN RAISE EXCEPTION 'A tip was assigned to someone automatically'; END IF;
    -- The suggestion list for the administrator names the two employees only, never the owner or manager.
    SELECT count(*) INTO seen FROM public.tips
     WHERE payment_id = pay1 AND eligible_employee_ids @> ARRAY[emp1, emp2]
       AND NOT eligible_employee_ids && ARRAY[own, mgr] AND cardinality(eligible_employee_ids) = 2;
    IF seen <> 1 THEN RAISE EXCEPTION 'Eligible list should hold the two employees and exclude owner and manager'; END IF;

    SELECT count(*) INTO seen FROM public.tips WHERE payment_id = pay2 AND employee_id IS NULL AND distribution_status = 'needs_review';
    IF seen <> 1 THEN RAISE EXCEPTION 'No recorded work should create one unassigned Needs Review tip'; END IF;
    SELECT count(*) INTO seen FROM public.tips WHERE payment_id = pay3 AND employee_id IS NULL AND distribution_status = 'needs_review';
    IF seen <> 1 THEN RAISE EXCEPTION 'Owner/manager-only work should create one unassigned Needs Review tip'; END IF;

    UPDATE public.payments SET status = 'succeeded' WHERE id = pay1;
    SELECT count(*) INTO seen FROM public.tips WHERE payment_id = pay1;
    IF seen <> 1 THEN RAISE EXCEPTION 'Repeated successful payment update duplicated tips'; END IF;

    -- While held, no cleaner can see it.
    PERFORM set_config('request.jwt.claim.sub', emp1::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', emp1, 'role', 'authenticated')::text, true);
    PERFORM set_config('role', 'authenticated', true);
    SELECT count(*) INTO seen FROM public.tips WHERE payment_id IN (pay1, pay2, pay3);
    PERFORM set_config('role', 'postgres', true);
    IF seen <> 0 THEN RAISE EXCEPTION 'A cleaner saw % held tips', seen; END IF;

    -- A manager can designate the whole $40 to one employee; correction makes it private again.
    PERFORM set_config('request.jwt.claim.sub', mgr::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', mgr, 'role', 'authenticated')::text, true);
    PERFORM set_config('role', 'authenticated', true);
    SELECT public.admin_set_tip_allocations(pay1, ARRAY[emp1], ARRAY[4000], 'Customer designated employee one') INTO seen;
    PERFORM set_config('role', 'postgres', true);
    SELECT count(*) INTO seen FROM public.tips WHERE payment_id = pay1;
    IF seen <> 1 THEN RAISE EXCEPTION 'Customer designation should leave one allocation, got %', seen; END IF;
    SELECT id INTO allocation FROM public.tips WHERE payment_id = pay1 AND employee_id = emp1 AND amount_cents = 4000 AND NOT employee_released;
    IF allocation IS NULL THEN RAISE EXCEPTION 'Corrected $40 allocation was not private for release review'; END IF;

    INSERT INTO public.tips(id, tenant_id, employee_id, amount_cents, source, payment_method, employee_released)
    VALUES (manual, tid, emp2, 500, 'manual', 'cash', true);

    PERFORM set_config('request.jwt.claim.sub', emp1::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', emp1, 'role', 'authenticated')::text, true);
    PERFORM set_config('role', 'authenticated', true);
    SELECT count(*) INTO seen FROM public.tips WHERE payment_id = pay1;
    PERFORM set_config('role', 'postgres', true);
    IF seen <> 0 THEN RAISE EXCEPTION 'Employee one saw % payment allocations before release', seen; END IF;

    PERFORM set_config('request.jwt.claim.sub', emp2::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', emp2, 'role', 'authenticated')::text, true);
    PERFORM set_config('role', 'authenticated', true);
    SELECT count(*) INTO seen FROM public.tips WHERE payment_id = pay1;
    PERFORM set_config('role', 'postgres', true);
    IF seen <> 0 THEN RAISE EXCEPTION 'Employee two saw % payment allocations before release', seen; END IF;

    PERFORM set_config('request.jwt.claim.sub', emp2::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', emp2, 'role', 'authenticated')::text, true);
    PERFORM set_config('role', 'authenticated', true);
    SELECT count(*) INTO seen FROM public.tips WHERE id = manual;
    PERFORM set_config('role', 'postgres', true);
    IF seen <> 1 THEN RAISE EXCEPTION 'Existing manual cash tip visibility changed'; END IF;

    PERFORM set_config('request.jwt.claim.sub', mgr::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', mgr, 'role', 'authenticated')::text, true);
    PERFORM set_config('role', 'authenticated', true);
    UPDATE public.tips SET employee_released = true, released_by = mgr, released_at = now() WHERE id = allocation;
    PERFORM set_config('role', 'postgres', true);

    PERFORM set_config('request.jwt.claim.sub', emp1::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', emp1, 'role', 'authenticated')::text, true);
    PERFORM set_config('role', 'authenticated', true);
    SELECT count(*) INTO seen FROM public.tips WHERE id = allocation;
    PERFORM set_config('role', 'postgres', true);
    IF seen <> 1 THEN RAISE EXCEPTION 'Released allocation was not visible to its employee'; END IF;

    PERFORM set_config('request.jwt.claim.sub', emp2::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', emp2, 'role', 'authenticated')::text, true);
    PERFORM set_config('role', 'authenticated', true);
    SELECT count(*) INTO seen FROM public.tips WHERE payment_id = pay1;
    PERFORM set_config('role', 'postgres', true);
    IF seen <> 0 THEN RAISE EXCEPTION 'Another employee allocation became visible without its own release'; END IF;

    RAISE EXCEPTION USING ERRCODE = 'ZX001', MESSAGE = 'passed; rolling back';
  EXCEPTION WHEN SQLSTATE 'ZX001' THEN passed := true;
  END;
  IF NOT passed THEN RAISE EXCEPTION 'tip access/distribution test did not complete'; END IF;
  RAISE NOTICE 'tip held-for-review, manual assignment, privacy, release and duplicate checks passed; fixtures rolled back';
END $$;
