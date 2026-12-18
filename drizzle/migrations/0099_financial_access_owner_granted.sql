ALTER TABLE public.employee_permissions ADD COLUMN IF NOT EXISTS can_view_financials boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.employee_permissions.can_view_financials IS 'Owner-granted access to invoices, payments, revenue reports and admin tips. Only effective for managers.';

CREATE OR REPLACE FUNCTION public.has_financial_access()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $fn$
  SELECT public.is_owner() OR EXISTS (
    SELECT 1 FROM public.user_roles ur
    JOIN public.employee_permissions ep ON ep.employee_id = ur.user_id AND ep.tenant_id = ur.tenant_id
    WHERE ur.user_id = auth.uid() AND ur.role = 'manager' AND ep.can_view_financials
  );
$fn$;
REVOKE EXECUTE ON FUNCTION public.has_financial_access() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.has_financial_access() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public._reports_finance_guard()
RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $fn$
BEGIN
  IF auth.uid() IS NULL OR public.current_tenant_id() IS NULL OR NOT public.has_financial_access() THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;
END $fn$;
REVOKE EXECUTE ON FUNCTION public._reports_finance_guard() FROM public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.has_employee_permission(_flag text)
 RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _p public.employee_permissions%ROWTYPE;
BEGIN
  IF public.is_owner() THEN RETURN true; END IF;
  -- Financial access is only ever effective for managers an owner authorized.
  IF _flag = 'can_view_financials' THEN RETURN public.has_financial_access(); END IF;
  -- Only answers about the signed-in user, and only for known permission flags (no dynamic SQL).
  SELECT * INTO _p FROM public.employee_permissions WHERE employee_id = auth.uid() LIMIT 1;
  IF NOT FOUND THEN RETURN false; END IF;
  RETURN COALESCE(CASE _flag
    WHEN 'can_view_employee_contacts' THEN _p.can_view_employee_contacts
    WHEN 'can_view_pricing' THEN _p.can_view_pricing
    WHEN 'can_view_client_cpni' THEN _p.can_view_client_cpni
    WHEN 'can_schedule' THEN _p.can_schedule
    WHEN 'can_manage_clients_employees' THEN _p.can_manage_clients_employees
    WHEN 'can_view_wages' THEN _p.can_view_wages
    ELSE false
  END, false);
END;
$function$;

CREATE OR REPLACE FUNCTION public.sync_practice_permissions(_real uuid, _practice uuid)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE pi public.practice_identities%ROWTYPE; ep public.employee_permissions%ROWTYPE;
BEGIN
 SELECT * INTO pi FROM public.practice_identities WHERE real_user_id=_real AND practice_user_id=_practice;
 IF NOT FOUND OR NOT public.is_practice_tenant(pi.practice_tenant_id) THEN
  RAISE EXCEPTION 'Practice identity not found' USING ERRCODE='42501';
 END IF;
 SELECT * INTO ep FROM public.employee_permissions WHERE employee_id=_real AND tenant_id=pi.real_tenant_id;
 INSERT INTO public.employee_permissions (tenant_id,employee_id,can_view_employee_contacts,can_view_pricing,can_view_client_cpni,can_schedule,can_manage_clients_employees,can_view_wages,can_view_financials)
 VALUES (pi.practice_tenant_id,_practice,coalesce(ep.can_view_employee_contacts,false),coalesce(ep.can_view_pricing,false),coalesce(ep.can_view_client_cpni,false),coalesce(ep.can_schedule,false),coalesce(ep.can_manage_clients_employees,false),coalesce(ep.can_view_wages,false),coalesce(ep.can_view_financials,false))
 ON CONFLICT (tenant_id,employee_id) DO UPDATE SET
 can_view_employee_contacts=EXCLUDED.can_view_employee_contacts,can_view_pricing=EXCLUDED.can_view_pricing,
 can_view_client_cpni=EXCLUDED.can_view_client_cpni,can_schedule=EXCLUDED.can_schedule,
 can_manage_clients_employees=EXCLUDED.can_manage_clients_employees,can_view_wages=EXCLUDED.can_view_wages,
 can_view_financials=EXCLUDED.can_view_financials;
END $function$;

-- Payments
DROP POLICY IF EXISTS "staff read payments" ON public.payments;
DROP POLICY IF EXISTS "staff insert payments" ON public.payments;
DROP POLICY IF EXISTS "staff update payments" ON public.payments;
CREATE POLICY "finance read payments" ON public.payments FOR SELECT TO authenticated
  USING (tenant_id = (select public.current_tenant_id()) AND (select public.has_financial_access()));
CREATE POLICY "finance insert payments" ON public.payments FOR INSERT TO authenticated
  WITH CHECK (tenant_id = (select public.current_tenant_id()) AND (select public.has_financial_access()));
CREATE POLICY "finance update payments" ON public.payments FOR UPDATE TO authenticated
  USING (tenant_id = (select public.current_tenant_id()) AND (select public.has_financial_access()))
  WITH CHECK (tenant_id = (select public.current_tenant_id()) AND (select public.has_financial_access()));

-- Invoices
DROP POLICY IF EXISTS "Staff read invoices" ON public.invoices;
DROP POLICY IF EXISTS "Staff insert invoices" ON public.invoices;
DROP POLICY IF EXISTS "Staff update invoices" ON public.invoices;
CREATE POLICY "Finance read invoices" ON public.invoices FOR SELECT TO authenticated
  USING (tenant_id = (select public.current_tenant_id()) AND (select public.has_financial_access()));
CREATE POLICY "Finance insert invoices" ON public.invoices FOR INSERT TO authenticated
  WITH CHECK (tenant_id = (select public.current_tenant_id()) AND (select public.has_financial_access()));
CREATE POLICY "Finance update invoices" ON public.invoices FOR UPDATE TO authenticated
  USING (tenant_id = (select public.current_tenant_id()) AND (select public.has_financial_access()))
  WITH CHECK (tenant_id = (select public.current_tenant_id()) AND (select public.has_financial_access()));

-- Invoice lines
DROP POLICY IF EXISTS "Staff read line items" ON public.invoice_line_items;
DROP POLICY IF EXISTS "Staff insert line items" ON public.invoice_line_items;
DROP POLICY IF EXISTS "Staff update line items" ON public.invoice_line_items;
DROP POLICY IF EXISTS "Staff delete line items" ON public.invoice_line_items;
CREATE POLICY "Finance read line items" ON public.invoice_line_items FOR SELECT TO authenticated
  USING (tenant_id = (select public.current_tenant_id()) AND (select public.has_financial_access()));
CREATE POLICY "Finance insert line items" ON public.invoice_line_items FOR INSERT TO authenticated
  WITH CHECK (tenant_id = (select public.current_tenant_id()) AND (select public.has_financial_access()));
CREATE POLICY "Finance update line items" ON public.invoice_line_items FOR UPDATE TO authenticated
  USING (tenant_id = (select public.current_tenant_id()) AND (select public.has_financial_access()))
  WITH CHECK (tenant_id = (select public.current_tenant_id()) AND (select public.has_financial_access()));
CREATE POLICY "Finance delete line items" ON public.invoice_line_items FOR DELETE TO authenticated
  USING (tenant_id = (select public.current_tenant_id()) AND (select public.has_financial_access()));

-- Administrator tips (each cleaner keeps the separate "own released tips" policy)
DROP POLICY IF EXISTS "managers manage tips" ON public.tips;
CREATE POLICY "finance manage tips" ON public.tips FOR ALL TO authenticated
  USING (tenant_id = (select public.current_tenant_id()) AND (select public.has_financial_access()))
  WITH CHECK (tenant_id = (select public.current_tenant_id()) AND (select public.has_financial_access()));

-- Money functions: swap the owner-or-manager gate for the financial-access gate.
DO $do$
DECLARE n text; r record; d text; found_any boolean;
BEGIN
  FOREACH n IN ARRAY ARRAY['admin_set_tip_allocations','get_client_retention','get_revenue_by_month','get_employee_productivity',
    'invoice_overview','mark_invoice_sent','practice_simulate_card_payment','preview_invoicing_activation',
    'record_invoice_payment','restore_archived_invoices','uninvoiced_completed_jobs'] LOOP
    found_any := false;
    FOR r IN SELECT p.oid FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace WHERE ns.nspname = 'public' AND p.proname = n LOOP
      d := pg_get_functiondef(r.oid);
      IF position('is_owner_or_manager()' in d) = 0 THEN RAISE EXCEPTION '% has no owner-or-manager gate to replace', n; END IF;
      EXECUTE replace(d, 'is_owner_or_manager()', 'has_financial_access()');
      found_any := true;
    END LOOP;
    IF NOT found_any THEN RAISE EXCEPTION 'function % not found', n; END IF;
  END LOOP;

  FOREACH n IN ARRAY ARRAY['get_sales_summary','report_client_account','report_client_balances','report_invoices','report_transactions'] LOOP
    found_any := false;
    FOR r IN SELECT p.oid FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace WHERE ns.nspname = 'public' AND p.proname = n LOOP
      d := pg_get_functiondef(r.oid);
      IF position('_reports_guard()' in d) = 0 THEN RAISE EXCEPTION '% has no report gate to replace', n; END IF;
      EXECUTE replace(d, '_reports_guard()', '_reports_finance_guard()');
      found_any := true;
    END LOOP;
    IF NOT found_any THEN RAISE EXCEPTION 'function % not found', n; END IF;
  END LOOP;

  -- Client directory stays available to managers, without dollar totals unless authorized.
  SELECT pg_get_functiondef(p.oid) INTO d FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace WHERE ns.nspname = 'public' AND p.proname = 'report_client_directory';
  IF position('AND i.status = ''paid''), 0)::bigint' in d) = 0 THEN RAISE EXCEPTION 'report_client_directory revenue column not found'; END IF;
  EXECUTE replace(d, 'AND i.status = ''paid''), 0)::bigint', 'AND i.status = ''paid'' AND public.has_financial_access()), 0)::bigint');
END $do$;