-- Access regression for the platform admin dashboard lookups.
-- Run through the privileged database test connection. Read-only.
-- Expect: a platform admin can load the business list and platform totals as a signed-in user;
-- an employee is refused by the functions themselves; signed-out visitors cannot call them.
DO $$
DECLARE
  adm uuid := (SELECT user_id FROM public.user_roles WHERE role='super_admin' LIMIT 1);
  emp uuid := (SELECT user_id FROM public.user_roles WHERE role='employee'
               AND user_id NOT IN (SELECT user_id FROM public.user_roles WHERE role='super_admin') LIMIT 1);
  n int; refused boolean;
BEGIN
  IF adm IS NULL OR emp IS NULL THEN RAISE EXCEPTION 'Need a platform admin and an employee account'; END IF;
  IF has_function_privilege('anon','public.admin_list_tenants()','execute')
     OR has_function_privilege('anon','public.admin_platform_stats()','execute')
     OR has_function_privilege('anon','public.admin_get_tenant(uuid)','execute')
     OR has_function_privilege('authenticated','public.log_platform_action(text,uuid,text,uuid,jsonb)','execute')
  THEN RAISE EXCEPTION 'A platform admin function is open too widely'; END IF;

  PERFORM set_config('request.jwt.claim.sub', adm::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub',adm,'role','authenticated')::text, true);
  PERFORM set_config('role', 'authenticated', true);
  SELECT count(*) INTO n FROM public.admin_list_tenants();
  IF n < 1 THEN RAISE EXCEPTION 'Platform admin saw no businesses'; END IF;
  IF public.admin_platform_stats() IS NULL THEN RAISE EXCEPTION 'Platform admin saw no totals'; END IF;

  PERFORM set_config('request.jwt.claim.sub', emp::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub',emp,'role','authenticated')::text, true);
  refused := false;
  BEGIN PERFORM public.admin_list_tenants(); EXCEPTION WHEN OTHERS THEN refused := true; END;
  IF NOT refused THEN RAISE EXCEPTION 'Employee could list businesses'; END IF;
  refused := false;
  BEGIN PERFORM public.admin_platform_stats(); EXCEPTION WHEN OTHERS THEN refused := true; END;
  IF NOT refused THEN RAISE EXCEPTION 'Employee could read platform totals'; END IF;
  PERFORM set_config('role', 'postgres', true);
END $$;
