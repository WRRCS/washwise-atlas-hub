-- 1. Append-only history of every check / uncheck
CREATE TABLE public.job_sop_item_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  job_id uuid NOT NULL REFERENCES public.jobs(id),
  item_id uuid NOT NULL REFERENCES public.job_sop_items(id),
  employee_id uuid,
  actor_id uuid,
  completed boolean NOT NULL,
  is_correction boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.job_sop_item_events IS 'Append-only history of checklist ticks; employee_id = whose checklist, actor_id = who changed it';
CREATE INDEX job_sop_item_events_job_idx ON public.job_sop_item_events(job_id, created_at);
CREATE INDEX job_sop_item_events_item_idx ON public.job_sop_item_events(item_id);
CREATE INDEX job_sop_item_events_tenant_idx ON public.job_sop_item_events(tenant_id);
CREATE INDEX job_sop_item_events_employee_idx ON public.job_sop_item_events(employee_id);
GRANT SELECT ON public.job_sop_item_events TO authenticated;
GRANT ALL ON public.job_sop_item_events TO service_role;
ALTER TABLE public.job_sop_item_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Read own checklist history or manage tenant" ON public.job_sop_item_events
  FOR SELECT TO authenticated
  USING (tenant_id = (select public.current_tenant_id())
         AND (employee_id = (select auth.uid()) OR (select public.is_owner_or_manager())));

INSERT INTO public.job_sop_item_events(tenant_id, job_id, item_id, employee_id, actor_id, completed, is_correction, created_at)
SELECT i.tenant_id, i.job_id, i.id, i.employee_id, i.completed_by, true, false, i.completed_at
FROM public.job_sop_items i WHERE i.completed AND i.completed_at IS NOT NULL;

CREATE OR REPLACE FUNCTION public.tg_job_sop_events_append_only() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF public.is_practice_tenant(OLD.tenant_id) THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Checklist history is a permanent record and cannot be changed or deleted' USING ERRCODE = '42501';
END; $$;
REVOKE ALL ON FUNCTION public.tg_job_sop_events_append_only() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER job_sop_events_append_only BEFORE UPDATE OR DELETE ON public.job_sop_item_events
  FOR EACH ROW EXECUTE FUNCTION public.tg_job_sop_events_append_only();

-- 2. One personal row per cleaner, cleaning and checklist line
CREATE UNIQUE INDEX job_sop_items_employee_position_uidx
  ON public.job_sop_items(job_id, employee_id, position) WHERE employee_id IS NOT NULL;

-- 3. When a cleaner's checklist becomes a read-only record
CREATE OR REPLACE FUNCTION public.job_checklist_locked(_job uuid, _employee uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE((
    SELECT CASE
      WHEN j.status = 'canceled' THEN true
      WHEN j.status <> 'completed' THEN false
      WHEN EXISTS (SELECT 1 FROM public.job_visits v WHERE v.job_id = j.id AND v.employee_id = _employee AND v.left_at IS NULL) THEN false
      ELSE now() >= ((date_trunc('day', GREATEST(
              j.scheduled_end,
              COALESCE((SELECT max(je.scheduled_end) FROM public.job_employees je WHERE je.job_id = j.id AND je.employee_id = _employee), j.scheduled_end),
              COALESCE((SELECT max(v.left_at) FROM public.job_visits v WHERE v.job_id = j.id AND v.employee_id = _employee), j.scheduled_end)
            ) AT TIME ZONE z.tz) + interval '1 day') AT TIME ZONE z.tz)
    END
    FROM public.jobs j
    CROSS JOIN LATERAL (SELECT COALESCE((SELECT t.timezone FROM public.tenants t WHERE t.id = j.tenant_id), 'America/Los_Angeles') AS tz) z
    WHERE j.id = _job), true);
$$;
REVOKE ALL ON FUNCTION public.job_checklist_locked(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.job_checklist_locked(uuid, uuid) TO service_role;

-- 4. Give a cleaner their own copy of the cleaning's checklist (never after it is locked)
CREATE OR REPLACE FUNCTION public.provision_job_checklist(_job uuid, _employee uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF _job IS NULL OR _employee IS NULL OR public.job_checklist_locked(_job, _employee) THEN RETURN; END IF;
  INSERT INTO public.job_sop_items(tenant_id, job_id, position, label, label_uk, employee_id)
  SELECT DISTINCT ON (t.position) t.tenant_id, t.job_id, t.position, t.label, t.label_uk, _employee
  FROM public.job_sop_items t
  WHERE t.job_id = _job AND t.employee_id IS NULL
  ORDER BY t.position, t.id
  ON CONFLICT (job_id, employee_id, position) WHERE employee_id IS NOT NULL DO NOTHING;
END; $$;
REVOKE ALL ON FUNCTION public.provision_job_checklist(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.provision_job_checklist(uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.tg_provision_checklist_on_assign() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.provision_job_checklist(NEW.job_id, NEW.employee_id);
  RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION public.tg_provision_checklist_on_assign() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_provision_checklist_on_assign AFTER INSERT ON public.job_employees
  FOR EACH ROW EXECUTE FUNCTION public.tg_provision_checklist_on_assign();

CREATE OR REPLACE FUNCTION public.tg_provision_checklist_on_template() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT DISTINCT a.job_id, a.employee_id FROM (
      SELECT je.job_id, je.employee_id FROM public.job_employees je
        WHERE je.job_id IN (SELECT n.job_id FROM new_rows n WHERE n.employee_id IS NULL)
      UNION
      SELECT j.id, j.assigned_to FROM public.jobs j
        WHERE j.assigned_to IS NOT NULL AND j.id IN (SELECT n.job_id FROM new_rows n WHERE n.employee_id IS NULL)
    ) a
  LOOP
    PERFORM public.provision_job_checklist(r.job_id, r.employee_id);
  END LOOP;
  RETURN NULL;
END; $$;
REVOKE ALL ON FUNCTION public.tg_provision_checklist_on_template() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_provision_checklist_on_template AFTER INSERT ON public.job_sop_items
  REFERENCING NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.tg_provision_checklist_on_template();

-- Safety net the app calls when a cleaner opens a cleaning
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
    'template_count', (SELECT count(DISTINCT t.position) FROM public.job_sop_items t WHERE t.job_id = _job AND t.employee_id IS NULL));
END; $$;
REVOKE ALL ON FUNCTION public.ensure_my_job_checklist(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ensure_my_job_checklist(uuid) TO authenticated, service_role;

-- 5. Rules for changing a checklist line
CREATE OR REPLACE FUNCTION public.tg_job_sop_items_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); mgr boolean;
BEGIN
  IF uid IS NULL THEN RETURN NEW; END IF; -- system / maintenance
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
    IF public.job_checklist_locked(OLD.job_id, uid) THEN
      RAISE EXCEPTION 'This checklist is saved as a record and can no longer be changed.' USING ERRCODE = '42501';
    END IF;
  END IF;
  NEW.completed_at := CASE WHEN NEW.completed THEN now() ELSE NULL END;
  NEW.completed_by := CASE WHEN NEW.completed THEN uid ELSE NULL END;
  RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION public.tg_job_sop_items_guard() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER job_sop_items_guard BEFORE UPDATE ON public.job_sop_items
  FOR EACH ROW EXECUTE FUNCTION public.tg_job_sop_items_guard();

CREATE OR REPLACE FUNCTION public.tg_job_sop_items_log() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.completed IS DISTINCT FROM OLD.completed THEN
    INSERT INTO public.job_sop_item_events(tenant_id, job_id, item_id, employee_id, actor_id, completed, is_correction)
    VALUES (NEW.tenant_id, NEW.job_id, NEW.id, NEW.employee_id, auth.uid(), NEW.completed,
            auth.uid() IS DISTINCT FROM NEW.employee_id);
  END IF;
  RETURN NULL;
END; $$;
REVOKE ALL ON FUNCTION public.tg_job_sop_items_log() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER job_sop_items_log AFTER UPDATE ON public.job_sop_items
  FOR EACH ROW EXECUTE FUNCTION public.tg_job_sop_items_log();

-- 6. Checklists with any recorded work are permanent
CREATE OR REPLACE FUNCTION public.tg_job_sop_items_keep_history() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF public.is_practice_tenant(OLD.tenant_id) THEN
    DELETE FROM public.job_sop_item_events e WHERE e.item_id = OLD.id;
    RETURN OLD;
  END IF;
  IF OLD.completed OR EXISTS (SELECT 1 FROM public.job_sop_item_events e WHERE e.item_id = OLD.id) THEN
    RAISE EXCEPTION 'This cleaning has saved checklist history, which is kept as a permanent record, so it cannot be deleted.' USING ERRCODE = '23503';
  END IF;
  RETURN OLD;
END; $$;
REVOKE ALL ON FUNCTION public.tg_job_sop_items_keep_history() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER job_sop_items_keep_history BEFORE DELETE ON public.job_sop_items
  FOR EACH ROW EXECUTE FUNCTION public.tg_job_sop_items_keep_history();

-- 7. Access: cleaners read and tick only their own checklist; no adding or deleting
DROP POLICY IF EXISTS "Assigned employee reads sop" ON public.job_sop_items;
CREATE POLICY "Employee reads own checklist" ON public.job_sop_items
  FOR SELECT TO authenticated
  USING (tenant_id = (select public.current_tenant_id()) AND employee_id = (select auth.uid()));
DROP POLICY IF EXISTS "Employee inserts own sop items" ON public.job_sop_items;
DROP POLICY IF EXISTS "Employee deletes own sop items" ON public.job_sop_items;

-- 8. Restore missing personal checklists on cleanings that are still open
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT DISTINCT a.job_id, a.employee_id FROM (
      SELECT je.job_id, je.employee_id FROM public.job_employees je
      UNION
      SELECT j.id, j.assigned_to FROM public.jobs j WHERE j.assigned_to IS NOT NULL
    ) a JOIN public.jobs j ON j.id = a.job_id
    WHERE j.status IN ('scheduled', 'in_progress', 'completed')
  LOOP
    PERFORM public.provision_job_checklist(r.job_id, r.employee_id);
  END LOOP;
END $$;