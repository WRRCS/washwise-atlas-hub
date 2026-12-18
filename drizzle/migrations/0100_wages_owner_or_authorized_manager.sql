DO $do$
DECLARE d text;
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO d FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace WHERE ns.nspname = 'public' AND p.proname = 'staff_directory';
  IF position('_wages boolean := public.is_owner() OR public.has_employee_permission(''can_view_wages'');' in d) = 0 THEN
    RAISE EXCEPTION 'staff_directory wage rule not found';
  END IF;
  EXECUTE replace(d, '_wages boolean := public.is_owner() OR public.has_employee_permission(''can_view_wages'');',
    '_wages boolean := public.is_owner() OR (public.has_role(auth.uid(), ''manager''::public.app_role) AND public.has_employee_permission(''can_view_wages''));');
END $do$;