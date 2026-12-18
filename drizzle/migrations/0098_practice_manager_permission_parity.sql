CREATE OR REPLACE FUNCTION public.sync_practice_permissions(_real uuid, _practice uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO public AS $fn$
DECLARE pi public.practice_identities%ROWTYPE; ep public.employee_permissions%ROWTYPE;
BEGIN
 SELECT * INTO pi FROM public.practice_identities WHERE real_user_id=_real AND practice_user_id=_practice;
 IF NOT FOUND OR NOT public.is_practice_tenant(pi.practice_tenant_id) THEN
  RAISE EXCEPTION 'Practice identity not found' USING ERRCODE='42501';
 END IF;
 SELECT * INTO ep FROM public.employee_permissions WHERE employee_id=_real AND tenant_id=pi.real_tenant_id;
 INSERT INTO public.employee_permissions (tenant_id,employee_id,can_view_employee_contacts,can_view_pricing,can_view_client_cpni,can_schedule,can_manage_clients_employees,can_view_wages)
 VALUES (pi.practice_tenant_id,_practice,coalesce(ep.can_view_employee_contacts,false),coalesce(ep.can_view_pricing,false),coalesce(ep.can_view_client_cpni,false),coalesce(ep.can_schedule,false),coalesce(ep.can_manage_clients_employees,false),coalesce(ep.can_view_wages,false))
 ON CONFLICT (tenant_id,employee_id) DO UPDATE SET
 can_view_employee_contacts=EXCLUDED.can_view_employee_contacts,can_view_pricing=EXCLUDED.can_view_pricing,
 can_view_client_cpni=EXCLUDED.can_view_client_cpni,can_schedule=EXCLUDED.can_schedule,
 can_manage_clients_employees=EXCLUDED.can_manage_clients_employees,can_view_wages=EXCLUDED.can_view_wages;
END $fn$;
REVOKE ALL ON FUNCTION public.sync_practice_permissions(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.sync_practice_permissions(uuid,uuid) TO service_role;
CREATE OR REPLACE FUNCTION public.link_practice_identity(_real uuid, _practice uuid)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE rp public.profiles%ROWTYPE; pt uuid; _role public.app_role;
BEGIN
  IF _real IS NULL OR _practice IS NULL OR _real = _practice THEN RAISE EXCEPTION 'Practice sign-in needs two different accounts.'; END IF;
  SELECT * INTO rp FROM public.profiles WHERE id = _real;
  IF NOT FOUND OR NOT rp.is_active OR public.is_practice_tenant(rp.tenant_id) THEN
    RAISE EXCEPTION 'Practice Mode is for active owners and managers of a real business.' USING ERRCODE = '42501';
  END IF;
  SELECT CASE WHEN bool_or(ur.role = 'owner') THEN 'owner'::public.app_role
              WHEN bool_or(ur.role = 'manager') THEN 'manager'::public.app_role END
    INTO _role FROM public.user_roles ur WHERE ur.user_id = _real AND ur.tenant_id = rp.tenant_id;
  IF _role IS NULL THEN
    RAISE EXCEPTION 'Practice Mode is for owners and managers only.' USING ERRCODE = '42501';
  END IF;
  -- The practice account must never be a person of a real business.
  IF EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = _practice AND NOT public.is_practice_tenant(p.tenant_id))
     OR EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = _practice AND NOT public.is_practice_tenant(ur.tenant_id)) THEN
    RAISE EXCEPTION 'That account belongs to a real business.' USING ERRCODE = '42501';
  END IF;
  pt := public.ensure_practice_tenant(rp.tenant_id);
  IF EXISTS (SELECT 1 FROM public.profiles WHERE id = _practice) THEN
    UPDATE public.profiles SET tenant_id = pt, full_name = rp.full_name, language = rp.language, is_active = true WHERE id = _practice;
  ELSE
    INSERT INTO public.profiles (id, tenant_id, full_name, email, language, is_active)
    VALUES (_practice, pt, rp.full_name, 'practice-' || _real::text || '@practice.invalid', rp.language, true);
  END IF;
  DELETE FROM public.user_roles WHERE user_id = _practice;
  INSERT INTO public.user_roles (user_id, tenant_id, role) VALUES (_practice, pt, _role);
  INSERT INTO public.practice_identities (real_user_id, practice_user_id, real_tenant_id, practice_tenant_id, last_entered_at)
  VALUES (_real, _practice, rp.tenant_id, pt, now())
  ON CONFLICT (real_user_id) DO UPDATE
    SET practice_user_id = EXCLUDED.practice_user_id, practice_tenant_id = EXCLUDED.practice_tenant_id, last_entered_at = now();
  PERFORM public.sync_practice_permissions(_real, _practice);
  RETURN pt;
END $fn$;
REVOKE ALL ON FUNCTION public.link_practice_identity(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.link_practice_identity(uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.reset_practice_data()
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE _t uuid := public.current_tenant_id(); pi record;
BEGIN
  IF auth.uid() IS NULL OR _t IS NULL OR NOT public.is_owner_or_manager() OR NOT public.is_practice_tenant(_t) THEN
    RAISE EXCEPTION 'Practice data can only be reset from inside Practice Mode.' USING ERRCODE = '42501';
  END IF;
  DELETE FROM public.practice_outbox WHERE tenant_id = _t;
  PERFORM public._practice_wipe(_t);
  PERFORM public.practice_seed(_t);
  FOR pi IN SELECT real_user_id,practice_user_id FROM public.practice_identities WHERE practice_tenant_id=_t LOOP
    PERFORM public.sync_practice_permissions(pi.real_user_id,pi.practice_user_id);
  END LOOP;
  RETURN jsonb_build_object('ok', true,
    'clients', (SELECT count(*) FROM public.clients WHERE tenant_id = _t),
    'invoices', (SELECT count(*) FROM public.invoices WHERE tenant_id = _t));
END $fn$;
