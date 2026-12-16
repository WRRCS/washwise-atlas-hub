-- Invoicing phase 1: Mark as Sent, full payments only, held tips, archive/restore, employee refusal.
-- Every fixture is created inside the block and rolled back; no real invoice, payment or number is kept.
DO $$
DECLARE
  tid uuid; own uuid; emp uuid; client uuid;
  inv1 uuid := gen_random_uuid(); inv2 uuid := gen_random_uuid(); inv3 uuid := gen_random_uuid();
  req uuid := gen_random_uuid();
  r jsonb; n int; st text; msg text; d date; passed boolean := false;
  queued_before int; queued_after int;
  today date := (now() AT TIME ZONE 'America/Los_Angeles')::date;
BEGIN
  SELECT ur.tenant_id, ur.user_id INTO tid, own FROM public.user_roles ur WHERE ur.role = 'owner' ORDER BY ur.user_id LIMIT 1;
  SELECT ur.user_id INTO emp FROM public.user_roles ur
   WHERE ur.tenant_id = tid AND ur.role = 'employee'
     AND NOT EXISTS (SELECT 1 FROM public.user_roles x WHERE x.user_id = ur.user_id AND x.role IN ('owner','manager','super_admin'))
   LIMIT 1;
  IF tid IS NULL OR own IS NULL OR emp IS NULL THEN RAISE EXCEPTION 'Need an owner and an employee for the rolled-back test'; END IF;

  BEGIN
    INSERT INTO public.clients(tenant_id, first_name, last_name) VALUES (tid, 'ZZ Invoice Test', 'Rollback') RETURNING id INTO client;
    INSERT INTO public.invoices(id, tenant_id, client_id, number, status, subtotal_cents, total_cents, amount_cents, issue_date) VALUES
      (inv1, tid, client, 'TEST-INV-1', 'draft', 18000, 18000, 18000, today - 40),
      (inv2, tid, client, 'TEST-INV-2', 'draft', 9000, 9000, 9000, today - 40),
      (inv3, tid, client, 'TEST-INV-3', 'draft', 5000, 5000, 5000, today);
    SELECT count(*) INTO queued_before FROM public.notifications;

    -- An employee can do none of it.
    PERFORM set_config('request.jwt.claim.sub', emp::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', emp, 'role', 'authenticated')::text, true);
    BEGIN PERFORM public.mark_invoice_sent(inv1); RAISE EXCEPTION 'employee marked an invoice as sent';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    BEGIN PERFORM public.record_invoice_payment(inv1, 18000, 'check', today); RAISE EXCEPTION 'employee recorded a payment';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    BEGIN PERFORM public.archive_draft_invoices(today); RAISE EXCEPTION 'employee archived drafts';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;

    PERFORM set_config('request.jwt.claim.sub', own::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', own, 'role', 'authenticated')::text, true);

    -- Mark as Sent: outstanding, dated as chosen, recorded, and nobody is contacted.
    r := public.mark_invoice_sent(inv1, today - 10, 7);
    SELECT status::text, due_date INTO st, d FROM public.invoices WHERE id = inv1;
    IF st <> 'sent' OR d <> today - 3 THEN RAISE EXCEPTION 'Mark as Sent gave status % due %', st, d; END IF;
    SELECT count(*) INTO n FROM public.invoices WHERE id = inv1 AND sent_method = 'marked' AND sent_by = own AND sent_at IS NOT NULL AND balance_cents = 18000;
    IF n <> 1 THEN RAISE EXCEPTION 'Mark as Sent did not record who/when/how or the balance'; END IF;
    SELECT count(*) INTO queued_after FROM public.notifications;
    IF queued_after <> queued_before THEN RAISE EXCEPTION 'Mark as Sent queued % message(s)', queued_after - queued_before; END IF;
    BEGIN PERFORM public.mark_invoice_sent(inv1); RAISE EXCEPTION 'a sent invoice was marked sent twice';
    EXCEPTION WHEN raise_exception THEN GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT;
      IF msg NOT LIKE 'Only a draft%' THEN RAISE; END IF; END;

    -- Partial and over payments are refused and record nothing.
    BEGIN PERFORM public.record_invoice_payment(inv1, 10000, 'check', today); RAISE EXCEPTION 'partial payment accepted';
    EXCEPTION WHEN raise_exception THEN GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT;
      IF msg NOT LIKE 'Partial payments are not accepted%' THEN RAISE; END IF; END;
    BEGIN PERFORM public.record_invoice_payment(inv1, 20000, 'check', today); RAISE EXCEPTION 'overpayment accepted';
    EXCEPTION WHEN raise_exception THEN GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT;
      IF msg NOT LIKE 'The payment is more than the balance%' THEN RAISE; END IF; END;
    BEGIN PERFORM public.record_invoice_payment(inv1, 18000, 'check', today + 1); RAISE EXCEPTION 'future-dated payment accepted';
    EXCEPTION WHEN raise_exception THEN GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT;
      IF msg NOT LIKE '%future%' THEN RAISE; END IF; END;
    SELECT count(*) INTO n FROM public.payments WHERE invoice_id = inv1;
    IF n <> 0 THEN RAISE EXCEPTION 'A refused payment left % record(s)', n; END IF;

    -- Full payment with a separate tip, dated two days ago.
    r := public.record_invoice_payment(inv1, 18000, 'check', today - 2, '1042', 'Dropped off', 2000, req);
    SELECT status::text INTO st FROM public.invoices WHERE id = inv1;
    IF st <> 'paid' THEN RAISE EXCEPTION 'Full payment left the invoice %', st; END IF;
    SELECT count(*) INTO n FROM public.invoices WHERE id = inv1 AND paid_cents = 18000 AND balance_cents = 0 AND total_cents = 18000;
    IF n <> 1 THEN RAISE EXCEPTION 'Paid invoice figures are wrong (the tip must not change the invoice)'; END IF;
    SELECT count(*) INTO n FROM public.payments
     WHERE invoice_id = inv1 AND amount_cents = 18000 AND tip_cents = 2000 AND method = 'check' AND reference = '1042'
       AND received_date = today - 2 AND recorded_by = own AND needs_review = false;
    IF n <> 1 THEN RAISE EXCEPTION 'Payment details were not saved as entered'; END IF;
    SELECT count(*) INTO n FROM public.tips
     WHERE invoice_id = inv1 AND amount_cents = 2000 AND employee_id IS NULL AND distribution_status = 'needs_review' AND employee_released = false;
    IF n <> 1 THEN RAISE EXCEPTION 'The tip should be one held Needs Review record, found %', n; END IF;
    SELECT count(*) INTO n FROM public.tips WHERE invoice_id = inv1;
    IF n <> 1 THEN RAISE EXCEPTION 'The tip was split or duplicated (% rows)', n; END IF;

    -- Pressing Save twice, or paying again, records nothing more.
    r := public.record_invoice_payment(inv1, 18000, 'check', today - 2, '1042', NULL, 2000, req);
    IF NOT COALESCE((r->>'duplicate')::boolean, false) THEN RAISE EXCEPTION 'Repeated save was not recognised'; END IF;
    BEGIN PERFORM public.record_invoice_payment(inv1, 18000, 'cash', today); RAISE EXCEPTION 'second payment accepted on a paid invoice';
    EXCEPTION WHEN raise_exception THEN GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT;
      IF msg NOT LIKE 'This invoice is already paid%' THEN RAISE; END IF; END;
    SELECT count(*) INTO n FROM public.payments WHERE invoice_id = inv1;
    IF n <> 1 THEN RAISE EXCEPTION 'Expected one payment, found %', n; END IF;

    -- A draft can be paid directly (e.g. cash on the day).
    r := public.record_invoice_payment(inv3, 5000, 'cash', today);
    SELECT status::text INTO st FROM public.invoices WHERE id = inv3;
    IF st <> 'paid' THEN RAISE EXCEPTION 'Paying a draft left it %', st; END IF;

    -- Archiving old drafts never touches sent or paid invoices, and can be undone.
    PERFORM public.archive_draft_invoices(today - 30);
    SELECT count(*) INTO n FROM public.invoices WHERE id = inv2 AND archived_at IS NOT NULL AND status = 'draft';
    IF n <> 1 THEN RAISE EXCEPTION 'The old draft was not archived'; END IF;
    SELECT count(*) INTO n FROM public.invoices WHERE id IN (inv1, inv3) AND archived_at IS NOT NULL;
    IF n <> 0 THEN RAISE EXCEPTION 'A paid invoice was archived'; END IF;
    BEGIN PERFORM public.mark_invoice_sent(inv2); RAISE EXCEPTION 'an archived draft was marked sent';
    EXCEPTION WHEN raise_exception THEN GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT;
      IF msg NOT LIKE 'This draft is archived%' THEN RAISE; END IF; END;
    n := public.restore_archived_invoices(ARRAY[inv2]);
    IF n <> 1 THEN RAISE EXCEPTION 'Restore returned %', n; END IF;
    SELECT count(*) INTO n FROM public.invoices WHERE id = inv2 AND archived_at IS NULL AND total_cents = 9000;
    IF n <> 1 THEN RAISE EXCEPTION 'The restored draft is not intact'; END IF;

    SELECT count(*) INTO queued_after FROM public.notifications;
    IF queued_after <> queued_before THEN RAISE EXCEPTION 'The run queued % message(s) to someone', queued_after - queued_before; END IF;

    RAISE EXCEPTION USING ERRCODE = 'ZX001', MESSAGE = 'passed; rolling back';
  EXCEPTION WHEN SQLSTATE 'ZX001' THEN passed := true;
  END;
  IF NOT passed THEN RAISE EXCEPTION 'invoicing phase 1 test did not complete'; END IF;
  RAISE NOTICE 'invoicing phase 1 checks passed; fixtures rolled back';
END $$;
