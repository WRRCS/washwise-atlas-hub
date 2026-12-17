-- Official invoicing start date: paused until chosen, historical invoices flagged but never altered,
-- owner-only, no duplicate billing, one-time archive of historical drafts only.
-- Every fixture and every flag is created inside the block and rolled back.
DO $$
DECLARE
  tid uuid; own uuid; emp uuid; client uuid; svc uuid;
  job_old uuid := gen_random_uuid(); job_new uuid := gen_random_uuid();
  inv_h uuid := gen_random_uuid(); inv_s uuid := gen_random_uuid(); inv_n uuid := gen_random_uuid();
  r jsonb; n int; n2 int; msg text; passed boolean := false; pay_before int; tip_before int; q_before int; q_after int;
  today date := (now() AT TIME ZONE 'America/Los_Angeles')::date; d date := (now() AT TIME ZONE 'America/Los_Angeles')::date - 1;
  noon_old timestamptz := ((today - 3)::timestamp + interval '12 hours') AT TIME ZONE 'America/Los_Angeles';
  noon_new timestamptz := (today::timestamp + interval '9 hours') AT TIME ZONE 'America/Los_Angeles';
BEGIN
  SELECT ur.tenant_id, ur.user_id INTO tid, own FROM public.user_roles ur WHERE ur.role = 'owner' ORDER BY ur.user_id LIMIT 1;
  SELECT ur.user_id INTO emp FROM public.user_roles ur
   WHERE ur.tenant_id = tid AND ur.role = 'employee'
     AND NOT EXISTS (SELECT 1 FROM public.user_roles x WHERE x.user_id = ur.user_id AND x.role IN ('owner','manager','super_admin'))
   LIMIT 1;
  SELECT id INTO svc FROM public.service_types WHERE tenant_id = tid LIMIT 1;
  IF tid IS NULL OR own IS NULL OR emp IS NULL OR svc IS NULL THEN RAISE EXCEPTION 'Need an owner, an employee and a service for the rolled-back test'; END IF;
  IF (SELECT invoicing_activation_date FROM public.tenants WHERE id = tid) IS NOT NULL THEN
    RAISE NOTICE 'a start date is already chosen; this test expects none and was skipped'; RETURN;
  END IF;

  BEGIN
    PERFORM set_config('request.jwt.claim.sub', own::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', own, 'role', 'authenticated')::text, true);
    SELECT count(*) INTO pay_before FROM public.payments; SELECT count(*) INTO tip_before FROM public.tips;

    INSERT INTO public.clients(tenant_id, first_name, last_name) VALUES (tid, 'ZZ Activation Test', 'Rollback') RETURNING id INTO client;
    INSERT INTO public.jobs(id, tenant_id, client_id, service_type_id, scheduled_start, scheduled_end, status, price_cents, service_address) VALUES
      (job_old, tid, client, svc, noon_old, noon_old + interval '2 hours', 'scheduled', 12000, '1 Test Street'),
      (job_new, tid, client, svc, noon_new, noon_new + interval '2 hours', 'scheduled', 15000, '1 Test Street');

    -- No start date chosen: finishing a cleaning creates no invoice.
    UPDATE public.jobs SET status = 'completed' WHERE id = job_old;
    SELECT count(*) INTO n FROM public.invoice_line_items WHERE job_id = job_old;
    IF n <> 0 THEN RAISE EXCEPTION 'A cleaning was invoiced while no start date was chosen'; END IF;

    INSERT INTO public.invoices(id, tenant_id, client_id, number, status, subtotal_cents, total_cents, amount_cents, issue_date, due_date) VALUES
      (inv_h, tid, client, 'TEST-ACT-H', 'draft', 18000, 18000, 18000, today - 40, today - 26),
      (inv_s, tid, client, 'TEST-ACT-S', 'sent', 9000, 9000, 9000, today - 40, today - 26),
      (inv_n, tid, client, 'TEST-ACT-N', 'draft', 5000, 5000, 5000, today, today + 14);

    -- An employee can neither choose the date nor run the clean-up.
    PERFORM set_config('request.jwt.claim.sub', emp::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', emp, 'role', 'authenticated')::text, true);
    BEGIN PERFORM public.set_invoicing_activation_date(d); RAISE EXCEPTION 'employee chose the start date';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    BEGIN PERFORM public.archive_historical_drafts(0); RAISE EXCEPTION 'employee ran the clean-up';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    BEGIN PERFORM public.preview_invoicing_activation(d); RAISE EXCEPTION 'employee read the review figures';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    PERFORM set_config('request.jwt.claim.sub', own::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', own, 'role', 'authenticated')::text, true);

    -- The review reads only.
    r := public.preview_invoicing_activation(d);
    IF (SELECT count(*) FROM public.invoices WHERE tenant_id = tid AND is_historical) <> 0 THEN RAISE EXCEPTION 'The review flagged invoices'; END IF;
    IF (r->'drafts'->>'count')::int < 1 OR (r->'sent'->>'count')::int < 1 OR (r->>'uninvoiced_before')::int < 1 THEN
      RAISE EXCEPTION 'The review figures miss the fixtures: %', r; END IF;
    n2 := (r->'drafts'->>'count')::int;

    -- Choosing the date flags earlier invoices and changes nothing else.
    SELECT count(*) INTO q_before FROM public.notifications WHERE recipient_type = 'client';
    r := public.set_invoicing_activation_date(d);
    SELECT count(*) INTO n FROM public.invoices WHERE id IN (inv_h, inv_s) AND is_historical;
    IF n <> 2 THEN RAISE EXCEPTION 'Earlier invoices were not flagged historical'; END IF;
    SELECT count(*) INTO n FROM public.invoices WHERE id = inv_n AND NOT is_historical;
    IF n <> 1 THEN RAISE EXCEPTION 'An invoice on or after the start date was flagged historical'; END IF;
    SELECT count(*) INTO n FROM public.invoices WHERE id = inv_s AND status = 'sent' AND total_cents = 9000 AND balance_cents = 9000 AND archived_at IS NULL;
    IF n <> 1 THEN RAISE EXCEPTION 'A historical sent invoice was altered'; END IF;
    SELECT count(*) INTO n FROM public.invoices WHERE tenant_id = tid AND archived_at IS NOT NULL AND is_historical AND archived_at > now() - interval '1 minute';
    IF n <> 0 THEN RAISE EXCEPTION 'Choosing the date archived invoices'; END IF;
    SELECT count(*) INTO n FROM public.invoice_line_items WHERE job_id = job_old;
    IF n <> 0 THEN RAISE EXCEPTION 'A cleaning before the start date was invoiced'; END IF;

    -- Historical invoices are out of the overview and the balances report.
    r := public.invoice_overview(today - 30, today);
    SELECT count(*) INTO n FROM public.invoices WHERE tenant_id = tid AND status = 'draft' AND archived_at IS NULL AND NOT is_historical;
    IF (r->'draft'->>'count')::int <> n THEN RAISE EXCEPTION 'Overview counts % drafts, expected %', r->'draft'->>'count', n; END IF;
    SELECT count(*) INTO n FROM public.invoices WHERE tenant_id = tid AND status IN ('sent','overdue') AND archived_at IS NULL AND NOT is_historical;
    IF (r->'past_due'->>'count')::int + (r->'not_due'->>'count')::int <> n THEN RAISE EXCEPTION 'Overview still counts historical money owed'; END IF;
    SELECT COALESCE(sum(b.balance_cents), 0) INTO n FROM public.report_client_balances() b WHERE b.client_id = client;
    IF n <> 0 THEN RAISE EXCEPTION 'Balances report still shows % owed on historical invoices', n; END IF;

    -- A cleaning on or after the date gets its draft; an earlier one can never be added to a new invoice.
    UPDATE public.jobs SET status = 'completed' WHERE id = job_new;
    SELECT count(*) INTO n FROM public.invoice_line_items l JOIN public.invoices i ON i.id = l.invoice_id
     WHERE l.job_id = job_new AND i.status = 'draft' AND NOT i.is_historical;
    IF n <> 1 THEN RAISE EXCEPTION 'A cleaning on or after the start date got % invoice lines', n; END IF;
    BEGIN
      INSERT INTO public.invoice_line_items(invoice_id, tenant_id, job_id, description, quantity, unit_price_cents, line_total_cents)
      VALUES (inv_n, tid, job_old, 'Old cleaning', 1, 12000, 12000);
      RAISE EXCEPTION 'A cleaning before the start date was added to a new invoice';
    EXCEPTION WHEN raise_exception THEN GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT;
      IF msg NOT LIKE 'This cleaning is from before your invoicing start date%' THEN RAISE; END IF; END;
    SELECT count(*) INTO n FROM public.uninvoiced_completed_jobs() u WHERE u.job_id = job_old;
    IF n <> 0 THEN RAISE EXCEPTION 'A cleaning before the start date is listed as waiting for an invoice'; END IF;

    -- The clean-up needs the reviewed count and archives historical drafts only.
    BEGIN PERFORM public.archive_historical_drafts(n2 + 7); RAISE EXCEPTION 'clean-up ran with a stale count';
    EXCEPTION WHEN raise_exception THEN GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT;
      IF msg NOT LIKE 'The list of drafts changed%' THEN RAISE; END IF; END;
    r := public.archive_historical_drafts(n2);
    IF (r->>'count')::int <> n2 THEN RAISE EXCEPTION 'Clean-up archived %, reviewed %', r->>'count', n2; END IF;
    SELECT count(*) INTO n FROM public.invoices WHERE id = inv_h AND archived_at IS NOT NULL AND total_cents = 18000 AND status = 'draft';
    IF n <> 1 THEN RAISE EXCEPTION 'The historical draft was not archived intact'; END IF;
    SELECT count(*) INTO n FROM public.invoices WHERE (id IN (inv_s, inv_n) OR status <> 'draft' OR NOT is_historical) AND tenant_id = tid
       AND archived_at > now() - interval '1 minute';
    IF n <> 0 THEN RAISE EXCEPTION 'The clean-up archived % invoices it must not touch', n; END IF;

    SELECT count(*) INTO q_after FROM public.notifications WHERE recipient_type = 'client';
    IF q_after <> q_before THEN RAISE EXCEPTION 'A client message was queued (%).', q_after - q_before; END IF;
    SELECT count(*) INTO n FROM public.payments; SELECT count(*) INTO n2 FROM public.tips;
    IF n <> pay_before OR n2 <> tip_before THEN RAISE EXCEPTION 'Payment or tip records changed'; END IF;

    -- Clearing the date pauses again and un-flags everything.
    PERFORM public.set_invoicing_activation_date(NULL);
    IF (SELECT count(*) FROM public.invoices WHERE tenant_id = tid AND is_historical) <> 0 THEN RAISE EXCEPTION 'Clearing the date left invoices flagged'; END IF;

    RAISE EXCEPTION USING ERRCODE = 'ZX001', MESSAGE = 'passed; rolling back';
  EXCEPTION WHEN SQLSTATE 'ZX001' THEN passed := true;
  END;
  IF NOT passed THEN RAISE EXCEPTION 'invoicing activation test did not complete'; END IF;
  RAISE NOTICE 'invoicing activation checks passed; fixtures rolled back';
END $$;
