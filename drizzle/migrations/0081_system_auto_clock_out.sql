CREATE OR REPLACE FUNCTION public.system_auto_clock_out(_tenant uuid, _day_start timestamptz, _day_end timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE r record; e public.time_entries%ROWTYPE; w public.work_clock_entries%ROWTYPE; open_start timestamptz; last_left timestamptz; open_visit boolean; owner_id uuid; out jsonb:='[]'::jsonb;
BEGIN
 SELECT user_id INTO owner_id FROM public.user_roles WHERE tenant_id=_tenant AND role='owner' LIMIT 1;
 FOR r IN SELECT p.id, p.full_name FROM public.profiles p WHERE p.tenant_id=_tenant AND p.is_active
   AND (EXISTS(SELECT 1 FROM public.time_entries t WHERE t.user_id=p.id AND t.ended_at IS NULL AND t.started_at>=_day_start AND t.started_at<_day_end)
     OR EXISTS(SELECT 1 FROM public.work_clock_entries c WHERE c.user_id=p.id AND c.ended_at IS NULL AND c.started_at>=_day_start AND c.started_at<_day_end))
 LOOP
  PERFORM 1 FROM public.profiles WHERE id=r.id FOR UPDATE;
  e:=NULL; w:=NULL;
  SELECT * INTO e FROM public.time_entries WHERE user_id=r.id AND ended_at IS NULL ORDER BY started_at DESC LIMIT 1;
  SELECT * INTO w FROM public.work_clock_entries WHERE user_id=r.id AND ended_at IS NULL ORDER BY started_at DESC LIMIT 1;
  IF e.id IS NULL AND w.id IS NULL THEN CONTINUE; END IF;
  open_start:=greatest(coalesce(e.started_at,'-infinity'),coalesce(w.started_at,'-infinity'));
  SELECT EXISTS(SELECT 1 FROM public.job_visits WHERE employee_id=r.id AND left_at IS NULL) INTO open_visit;
  SELECT max(left_at) INTO last_left FROM public.job_visits WHERE employee_id=r.id AND left_at>=_day_start AND left_at<_day_end;
  IF open_visit OR last_left IS NULL OR last_left<open_start OR w.kind='lunch' THEN
   out:=out||jsonb_build_object('user_id',r.id,'name',r.full_name,'status','needs_review','reason',
     CASE WHEN open_visit THEN 'still_at_cleaning' WHEN w.kind='lunch' THEN 'on_lunch' WHEN last_left IS NULL THEN 'no_leaving' ELSE 'activity_after_leaving' END,
     'started_at',open_start,'entry_id',coalesce(e.id,w.id));
   CONTINUE;
  END IF;
  UPDATE public.time_entries SET ended_at=last_left WHERE id=e.id;
  UPDATE public.work_clock_entries SET ended_at=last_left WHERE id=w.id;
  IF owner_id IS NOT NULL THEN
   INSERT INTO public.timesheet_correction_history(tenant_id,employee_id,job_id,editor_id,reason,original_values,corrected_values)
   SELECT _tenant,r.id,j.job_id,owner_id,'System clock-out: no clock-out received by 6 PM; ended at last Leaving time',
     jsonb_build_object('ended_at',NULL),jsonb_build_object('ended_at',last_left,'system',true)
   FROM (SELECT coalesce(e.job_id,w.job_id,(SELECT job_id FROM public.job_visits WHERE employee_id=r.id AND left_at=last_left LIMIT 1)) job_id) j WHERE j.job_id IS NOT NULL;
  END IF;
  out:=out||jsonb_build_object('user_id',r.id,'name',r.full_name,'status','clocked_out','ended_at',last_left,'started_at',open_start,'entry_id',coalesce(e.id,w.id),
    'job_id',(SELECT job_id FROM public.job_visits WHERE employee_id=r.id AND left_at=last_left LIMIT 1));
 END LOOP;
 RETURN out;
END $$;
REVOKE ALL ON FUNCTION public.system_auto_clock_out(uuid,timestamptz,timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.system_auto_clock_out(uuid,timestamptz,timestamptz) TO service_role;