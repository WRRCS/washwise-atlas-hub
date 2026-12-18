-- Rollback-only regression: no real account, permission, customer or financial row changes.
DO $$
DECLARE pi public.practice_identities%ROWTYPE; expected jsonb; got jsonb; ok boolean:=false;
BEGIN
 SELECT * INTO pi FROM public.practice_identities LIMIT 1;
 IF NOT FOUND THEN RAISE EXCEPTION 'A provisioned practice identity is needed'; END IF;
 SELECT jsonb_build_array(coalesce(can_view_employee_contacts,false),coalesce(can_view_pricing,false),coalesce(can_view_client_cpni,false),coalesce(can_schedule,false),coalesce(can_manage_clients_employees,false),coalesce(can_view_wages,false)) INTO expected FROM public.employee_permissions WHERE employee_id=pi.real_user_id AND tenant_id=pi.real_tenant_id;
 expected:=coalesce(expected,'[false,false,false,false,false,false]'::jsonb);
 BEGIN
  PERFORM public.sync_practice_permissions(pi.real_user_id,pi.practice_user_id);
  SELECT jsonb_build_array(can_view_employee_contacts,can_view_pricing,can_view_client_cpni,can_schedule,can_manage_clients_employees,can_view_wages) INTO got FROM public.employee_permissions WHERE employee_id=pi.practice_user_id AND tenant_id=pi.practice_tenant_id;
  IF got IS DISTINCT FROM expected THEN RAISE EXCEPTION 'Practice permission copy differs from source'; END IF;
  PERFORM set_config('request.jwt.claim.sub',pi.practice_user_id::text,true);
  PERFORM set_config('request.jwt.claims',json_build_object('sub',pi.practice_user_id,'role','authenticated')::text,true);
  PERFORM public.reset_practice_data();
  SELECT jsonb_build_array(can_view_employee_contacts,can_view_pricing,can_view_client_cpni,can_schedule,can_manage_clients_employees,can_view_wages) INTO got FROM public.employee_permissions WHERE employee_id=pi.practice_user_id AND tenant_id=pi.practice_tenant_id;
  IF got IS DISTINCT FROM expected THEN RAISE EXCEPTION 'Reset lost practice administrator permissions'; END IF;
  RAISE EXCEPTION USING ERRCODE='ZP001',MESSAGE='rollback practice test';
 EXCEPTION WHEN SQLSTATE 'ZP001' THEN ok:=true;
 END;
 IF NOT ok THEN RAISE EXCEPTION 'Practice regression did not complete'; END IF;
END $$;
