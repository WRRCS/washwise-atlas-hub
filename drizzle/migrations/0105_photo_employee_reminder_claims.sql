CREATE TABLE public.photo_employee_reminders (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES public.tenants(id), employee_id uuid NOT NULL REFERENCES public.profiles(id), kind text NOT NULL CHECK(kind IN ('automatic','manual')), initiated_by uuid REFERENCES public.profiles(id), claimed_at timestamptz NOT NULL DEFAULT now(), status text NOT NULL DEFAULT 'claimed' CHECK(status IN ('claimed','accepted','failed','suppressed')), error text);
GRANT SELECT ON public.photo_employee_reminders TO authenticated; GRANT ALL ON public.photo_employee_reminders TO service_role;
ALTER TABLE public.photo_employee_reminders ENABLE ROW LEVEL SECURITY;
CREATE POLICY photo_reminder_read ON public.photo_employee_reminders FOR SELECT TO authenticated USING (tenant_id=current_tenant_id() AND (employee_id=auth.uid() OR is_owner_or_manager()));
CREATE INDEX photo_reminder_employee_time ON public.photo_employee_reminders(employee_id,claimed_at DESC); CREATE INDEX photo_reminder_tenant ON public.photo_employee_reminders(tenant_id); CREATE INDEX photo_reminder_actor ON public.photo_employee_reminders(initiated_by);
CREATE OR REPLACE FUNCTION public.claim_photo_employee_reminder(_employee uuid,_kind text,_actor uuid DEFAULT NULL) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE p public.profiles; result uuid; local_day date; n int; newest timestamptz; progress timestamptz;
BEGIN
 IF _kind NOT IN ('automatic','manual') THEN RETURN NULL; END IF;
 SELECT * INTO p FROM profiles WHERE id=_employee AND is_active FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM user_roles WHERE user_id=p.id AND role='employee') OR EXISTS(SELECT 1 FROM user_roles WHERE user_id=p.id AND role IN ('owner','manager')) THEN RETURN NULL; END IF;
 IF _kind='manual' AND NOT EXISTS(SELECT 1 FROM user_roles r JOIN profiles a ON a.id=r.user_id WHERE r.user_id=_actor AND r.tenant_id=p.tenant_id AND r.role IN ('owner','manager') AND a.is_active) THEN RETURN NULL; END IF;
 IF NOT EXISTS(SELECT 1 FROM push_subscriptions WHERE user_id=p.id AND tenant_id=p.tenant_id AND permission_state IS DISTINCT FROM 'denied') THEN RETURN NULL; END IF;
 SELECT count(*),max(s.observed_at),max(coalesce(s.progress_at,s.observed_at)) INTO n,newest,progress FROM photo_sync_status s WHERE s.employee_id=p.id AND s.tenant_id=p.tenant_id AND EXISTS(SELECT 1 FROM unnest(s.pending_ids||s.failed_ids) u(id) WHERE NOT EXISTS(SELECT 1 FROM job_photos ph WHERE ph.job_id=s.job_id AND ph.uploaded_by=p.id AND strpos(ph.storage_path,'-p-'||u.id||'-')>0));
 IF n=0 THEN RETURN NULL; END IF;
 local_day=(now() AT TIME ZONE 'America/Los_Angeles')::date;
 IF _kind='automatic' THEN
  IF newest<now()-interval '5 minutes' OR progress>now()-interval '15 minutes' THEN RETURN NULL; END IF;
  IF extract(hour FROM now() AT TIME ZONE 'America/Los_Angeles') NOT BETWEEN 7 AND 18 THEN RETURN NULL; END IF;
  IF NOT EXISTS(SELECT 1 FROM time_entries WHERE user_id=p.id AND ended_at IS NULL) AND NOT EXISTS(SELECT 1 FROM work_clock_entries WHERE user_id=p.id AND ended_at IS NULL AND kind<>'lunch') AND NOT EXISTS(SELECT 1 FROM job_employees e JOIN jobs j ON j.id=e.job_id WHERE e.employee_id=p.id AND j.published_at IS NOT NULL AND j.status<>'canceled' AND (j.scheduled_start AT TIME ZONE 'America/Los_Angeles')::date=local_day) THEN RETURN NULL; END IF;
  IF (SELECT count(*) FROM photo_employee_reminders WHERE employee_id=p.id AND kind='automatic' AND (claimed_at AT TIME ZONE 'America/Los_Angeles')::date=local_day)>=2 OR EXISTS(SELECT 1 FROM photo_employee_reminders WHERE employee_id=p.id AND kind='automatic' AND claimed_at>now()-interval '2 hours') THEN RETURN NULL; END IF;
  IF EXISTS(SELECT 1 FROM photo_employee_reminders WHERE employee_id=p.id AND kind='automatic' AND claimed_at>=newest) THEN RETURN NULL; END IF;
 ELSE
  IF EXISTS(SELECT 1 FROM photo_employee_reminders WHERE employee_id=p.id AND claimed_at>now()-interval '15 minutes') THEN RETURN NULL; END IF;
 END IF;
 INSERT INTO photo_employee_reminders(tenant_id,employee_id,kind,initiated_by) VALUES(p.tenant_id,p.id,_kind,_actor) RETURNING id INTO result; RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.claim_photo_employee_reminder(uuid,text,uuid) FROM PUBLIC,anon,authenticated; GRANT EXECUTE ON FUNCTION public.claim_photo_employee_reminder(uuid,text,uuid) TO service_role;