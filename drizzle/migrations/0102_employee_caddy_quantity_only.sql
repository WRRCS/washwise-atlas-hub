DROP POLICY caddy_items_insert ON public.employee_caddy_items;
CREATE POLICY caddy_items_insert ON public.employee_caddy_items FOR INSERT TO authenticated WITH CHECK (tenant_id = (select public.current_tenant_id()) AND (select public.is_owner_or_manager()));
DROP POLICY caddy_items_delete ON public.employee_caddy_items;
CREATE POLICY caddy_items_delete ON public.employee_caddy_items FOR DELETE TO authenticated USING (tenant_id = (select public.current_tenant_id()) AND (select public.is_owner_or_manager()));
DROP POLICY caddy_items_update ON public.employee_caddy_items;
CREATE POLICY caddy_items_update ON public.employee_caddy_items FOR UPDATE TO authenticated USING (tenant_id = (select public.current_tenant_id()) AND (employee_id = (select auth.uid()) OR (select public.is_owner_or_manager()))) WITH CHECK (tenant_id = (select public.current_tenant_id()) AND (employee_id = (select auth.uid()) OR (select public.is_owner_or_manager())));
CREATE OR REPLACE FUNCTION public.guard_employee_caddy_fields() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL OR public.is_owner_or_manager() THEN RETURN NEW; END IF;
  IF OLD.employee_id IS DISTINCT FROM auth.uid() OR OLD.tenant_id IS DISTINCT FROM public.current_tenant_id() THEN
    RAISE EXCEPTION 'Employees can only update their own caddy' USING ERRCODE = '42501';
  END IF;
  IF (to_jsonb(NEW) - ARRAY['level_pct','updated_at']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['level_pct','updated_at']) THEN
    RAISE EXCEPTION 'Only owners and managers can change caddy supplies; employees may update remaining levels only' USING ERRCODE = '42501';
  END IF;
  IF NEW.level_pct IS NULL OR NEW.level_pct NOT IN (0,25,50,75,100) THEN
    RAISE EXCEPTION 'Choose Full, 3/4, Half, 1/4 or Out' USING ERRCODE = '22023';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;
CREATE TRIGGER guard_employee_caddy_fields BEFORE UPDATE ON public.employee_caddy_items FOR EACH ROW EXECUTE FUNCTION public.guard_employee_caddy_fields();