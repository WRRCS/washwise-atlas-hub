-- Access-control regression for financial information (Leslie, Dec 18 2026).
-- Run through the privileged database test connection.
-- Expect: a cleaner and a manager the owner has NOT authorized read no payments, invoices,
-- invoice lines or other people's tips and are refused by the money reports; the owner and
-- a manager WITH the owner's grant read everything. A cleaner whose switch was left on
-- still gets nothing. Temporary role and permission rows roll back.
DO $$
DECLARE
  passed boolean := false; step text; r record; seen int; ok boolean; refused boolean; wages int;
  own uuid; tid uuid; emp uuid; mgr uuid;
  n_pay int; n_inv int; n_line int; n_tip int;
BEGIN
  SELECT ur.user_id, ur.tenant_id INTO own, tid FROM public.user_roles ur JOIN public.tenants t ON t.id = ur.tenant_id
   WHERE ur.role = 'owner' AND NOT t.is_practice LIMIT 1;
  SELECT user_id INTO emp FROM public.user_roles WHERE role = 'employee' AND tenant_id = tid ORDER BY user_id LIMIT 1;
  SELECT user_id INTO mgr FROM public.user_roles WHERE role = 'employee' AND tenant_id = tid AND user_id <> emp ORDER BY user_id LIMIT 1;
  SELECT count(*) INTO n_pay FROM public.payments WHERE tenant_id = tid;
  SELECT count(*) INTO n_inv FROM public.invoices WHERE tenant_id = tid;
  SELECT count(*) INTO n_line FROM public.invoice_line_items WHERE tenant_id = tid;
  SELECT count(*) INTO n_tip FROM public.tips WHERE tenant_id = tid;
  IF n_pay = 0 OR n_inv = 0 OR n_line = 0 OR n_tip = 0 THEN RAISE EXCEPTION 'no financial rows; test would prove nothing'; END IF;
  BEGIN
    DELETE FROM public.user_roles WHERE user_id = mgr;
    INSERT INTO public.user_roles(user_id, tenant_id, role) VALUES (mgr, tid, 'manager');
    DELETE FROM public.employee_permissions WHERE employee_id IN (mgr, emp);
    -- The cleaner's switches are deliberately left ON: they must still get nothing.
    INSERT INTO public.employee_permissions(tenant_id, employee_id, can_view_financials, can_view_wages) VALUES (tid, emp, true, true);
    FOR r IN SELECT * FROM (VALUES
        (emp, false, 'cleaner with switches left on'),
        (mgr, false, 'manager, not authorized'),
        (mgr, true,  'manager, authorized by owner'),
        (own, true,  'owner')) v(uid, want, label) LOOP
      IF r.label = 'manager, authorized by owner' THEN
        INSERT INTO public.employee_permissions(tenant_id, employee_id, can_view_financials, can_view_wages) VALUES (tid, mgr, true, true);
      END IF;
      PERFORM set_config('request.jwt.claim.sub', r.uid::text, true);
      PERFORM set_config('request.jwt.claims', json_build_object('sub', r.uid, 'role', 'authenticated')::text, true);
      PERFORM set_config('role', 'authenticated', true);
      ok := public.has_financial_access();
      step := 'payments';      SELECT count(*) INTO seen FROM public.payments;
      IF seen <> n_pay * r.want::int THEN PERFORM set_config('role','postgres',true); RAISE EXCEPTION '% saw % %', r.label, seen, step; END IF;
      step := 'invoices';      SELECT count(*) INTO seen FROM public.invoices;
      IF seen <> n_inv * r.want::int THEN PERFORM set_config('role','postgres',true); RAISE EXCEPTION '% saw % %', r.label, seen, step; END IF;
      step := 'invoice lines'; SELECT count(*) INTO seen FROM public.invoice_line_items;
      IF seen <> n_line * r.want::int THEN PERFORM set_config('role','postgres',true); RAISE EXCEPTION '% saw % %', r.label, seen, step; END IF;
      step := 'other people''s tips'; SELECT count(*) INTO seen FROM public.tips WHERE employee_id IS DISTINCT FROM r.uid;
      IF (seen > 0) <> r.want THEN PERFORM set_config('role','postgres',true); RAISE EXCEPTION '% saw % %', r.label, seen, step; END IF;
      IF NOT r.want THEN -- a refused person must not be able to touch a payment (matches no rows)
        UPDATE public.payments SET note = note WHERE tenant_id = tid; GET DIAGNOSTICS seen = ROW_COUNT;
        IF seen > 0 THEN PERFORM set_config('role','postgres',true); RAISE EXCEPTION '% could update % payments', r.label, seen; END IF;
      END IF;
      refused := false;
      BEGIN
        PERFORM * FROM public.report_transactions(current_date - 400, current_date);
        PERFORM * FROM public.report_client_balances();
        PERFORM * FROM public.get_sales_summary(current_date - 400, current_date);
        PERFORM * FROM public.invoice_overview(current_date - 30, current_date);
      EXCEPTION WHEN OTHERS THEN refused := true;
      END;
      SELECT count(*) INTO wages FROM public.staff_directory() s WHERE s.id <> r.uid AND s.hourly_rate_cents IS NOT NULL;
      PERFORM set_config('role', 'postgres', true);
      IF ok <> r.want THEN RAISE EXCEPTION '% has_financial_access = %', r.label, ok; END IF;
      IF refused = r.want THEN RAISE EXCEPTION '% money reports refused = %', r.label, refused; END IF;
      IF (wages > 0) <> r.want THEN RAISE EXCEPTION '% saw % other pay rates', r.label, wages; END IF;
      RAISE NOTICE '%: access % (ok)', r.label, r.want;
    END LOOP;
    RAISE EXCEPTION USING ERRCODE = 'ZX001', MESSAGE = 'passed; rolling back';
  EXCEPTION WHEN SQLSTATE 'ZX001' THEN passed := true;
  END;
  IF NOT passed THEN RAISE EXCEPTION 'financial access test did not complete'; END IF;
  RAISE NOTICE 'financial access verified; temporary roles rolled back';
END $$;
