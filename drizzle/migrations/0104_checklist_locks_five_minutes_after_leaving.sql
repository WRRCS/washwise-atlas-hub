ALTER TABLE public.job_sop_item_events ADD COLUMN recorded_at timestamptz;
ALTER TABLE public.job_sop_item_events ALTER COLUMN recorded_at SET DEFAULT now();
COMMENT ON COLUMN public.job_sop_item_events.recorded_at IS 'When the change reached the server (NULL for records older than this column); created_at is when the cleaner made it on the phone';

DROP FUNCTION public.job_checklist_locked(uuid, uuid);
CREATE FUNCTION public.job_checklist_locked(_job uuid, _employee uuid, _at timestamptz DEFAULT now()) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE((
    SELECT CASE
      WHEN j.status = 'canceled' THEN true
      WHEN EXISTS (SELECT 1 FROM public.job_visits v WHERE v.job_id = j.id AND v.employee_id = _employee
                   AND (v.left_at IS NULL OR _at <= v.left_at + interval '5 minutes')) THEN false
      WHEN EXISTS (SELECT 1 FROM public.job_visits v WHERE v.job_id = j.id AND v.employee_id = _employee) THEN true
      WHEN j.status <> 'completed' THEN false
      ELSE _at >= ((date_trunc('day', GREATEST(
              j.scheduled_end,
              COALESCE((SELECT max(je.scheduled_end) FROM public.job_employees je WHERE je.job_id = j.id AND je.employee_id = _employee), j.scheduled_end)
            ) AT TIME ZONE z.tz) + interval '1 day') AT TIME ZONE z.tz)
    END
    FROM public.jobs j
    CROSS JOIN LATERAL (SELECT COALESCE((SELECT t.timezone FROM public.tenants t WHERE t.id = j.tenant_id), 'America/Los_Angeles') AS tz) z
    WHERE j.id = _job), true);
$$;
REVOKE ALL ON FUNCTION public.job_checklist_locked(uuid, uuid, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.job_checklist_locked(uuid, uuid, timestamptz) TO service_role;

CREATE OR REPLACE FUNCTION public.tg_job_sop_items_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); mgr boolean;
  t timestamptz := COALESCE(NULLIF(current_setting('app.checklist_at', true), '')::timestamptz, now());
BEGIN
  IF uid IS NULL THEN RETURN NEW; END IF;
  IF (to_jsonb(NEW) - ARRAY['completed','completed_at','completed_by']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['completed','completed_at','completed_by']) THEN
    RAISE EXCEPTION 'Checklist items are saved as they were for this cleaning and cannot be reworded or moved' USING ERRCODE = '42501';
  END IF;
  IF NEW.completed IS NOT DISTINCT FROM OLD.completed THEN
    NEW.completed_at := OLD.completed_at; NEW.completed_by := OLD.completed_by;
    RETURN NEW;
  END IF;
  mgr := public.is_owner_or_manager() AND OLD.tenant_id = public.current_tenant_id();
  IF NOT mgr THEN
    IF OLD.employee_id IS DISTINCT FROM uid THEN
      RAISE EXCEPTION 'That checklist item isn''t yours to change' USING ERRCODE = '42501';
    END IF;
    IF public.job_checklist_locked(OLD.job_id, uid, t) THEN
      RAISE EXCEPTION 'This checklist is saved as a record and can no longer be changed.' USING ERRCODE = '42501';
    END IF;
  ELSE
    t := now();
  END IF;
  NEW.completed_at := CASE WHEN NEW.completed THEN t ELSE NULL END;
  NEW.completed_by := CASE WHEN NEW.completed THEN uid ELSE NULL END;
  RETURN NEW;
END; $$;

CREATE OR REPLACE FUNCTION public.tg_job_sop_items_log() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE own boolean := auth.uid() IS NOT DISTINCT FROM NEW.employee_id;
BEGIN
  IF NEW.completed IS DISTINCT FROM OLD.completed THEN
    INSERT INTO public.job_sop_item_events(tenant_id, job_id, item_id, employee_id, actor_id, completed, is_correction, created_at)
    VALUES (NEW.tenant_id, NEW.job_id, NEW.id, NEW.employee_id, auth.uid(), NEW.completed, NOT own,
            CASE WHEN own THEN COALESCE(NULLIF(current_setting('app.checklist_at', true), '')::timestamptz, now()) ELSE now() END);
  END IF;
  RETURN NULL;
END; $$;

CREATE OR REPLACE FUNCTION public.set_my_checklist_item(_item uuid, _completed boolean, _at timestamptz DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); r public.job_sop_items%ROWTYPE; t timestamptz := LEAST(COALESCE(_at, now()), now());
BEGIN
  IF uid IS NULL OR _completed IS NULL THEN RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501'; END IF;
  SELECT * INTO r FROM public.job_sop_items i
   WHERE i.id = _item AND i.employee_id = uid AND i.tenant_id = public.current_tenant_id() FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS (
       SELECT 1 FROM public.jobs j WHERE j.id = r.job_id
         AND (j.assigned_to = uid OR EXISTS (SELECT 1 FROM public.job_employees je WHERE je.job_id = j.id AND je.employee_id = uid))) THEN
    RAISE EXCEPTION 'That checklist item isn''t yours to change' USING ERRCODE = '42501';
  END IF;
  IF public.job_checklist_locked(r.job_id, uid, t) THEN
    RAISE EXCEPTION 'This checklist is saved as a record and can no longer be changed.' USING ERRCODE = '42501';
  END IF;
  IF r.completed = _completed THEN RETURN jsonb_build_object('ok', true, 'changed', false); END IF;
  PERFORM set_config('app.checklist_at', t::text, true);
  UPDATE public.job_sop_items SET completed = _completed WHERE id = _item;
  PERFORM set_config('app.checklist_at', '', true);
  RETURN jsonb_build_object('ok', true, 'changed', true);
END; $$;
REVOKE ALL ON FUNCTION public.set_my_checklist_item(uuid, boolean, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_my_checklist_item(uuid, boolean, timestamptz) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.ensure_my_job_checklist(_job uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); ok boolean;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501'; END IF;
  SELECT true INTO ok FROM public.jobs j
   WHERE j.id = _job AND j.tenant_id = public.current_tenant_id()
     AND (j.assigned_to = uid OR EXISTS (SELECT 1 FROM public.job_employees je WHERE je.job_id = j.id AND je.employee_id = uid));
  IF ok IS NULL THEN RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501'; END IF;
  PERFORM public.provision_job_checklist(_job, uid);
  RETURN jsonb_build_object(
    'locked', public.job_checklist_locked(_job, uid),
    'locks_at', (SELECT CASE WHEN bool_or(v.left_at IS NULL) THEN NULL ELSE max(v.left_at) + interval '5 minutes' END
                 FROM public.job_visits v WHERE v.job_id = _job AND v.employee_id = uid),
    'template_count', (SELECT count(DISTINCT t.position) FROM public.job_sop_items t WHERE t.job_id = _job AND t.employee_id IS NULL));
END; $$;