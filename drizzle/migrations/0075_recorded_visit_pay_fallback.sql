DO $$ DECLARE def text;old text;replacement text; BEGIN
SELECT pg_get_functiondef('public.timesheet_paid_segments(timestamptz,timestamptz,boolean)'::regprocedure) INTO def;
old:='FROM public.work_clock_entries w WHERE w.tenant_id=tid AND w.kind=''work'' AND (mgr OR w.user_id=auth.uid())';
replacement:=old||' UNION ALL SELECT ''visit'',v.id,v.employee_id,v.job_id,v.arrived_at,v.left_at,''work'' FROM public.job_visits v WHERE v.tenant_id=tid AND (mgr OR v.employee_id=auth.uid()) AND v.arrived_at<_to AND coalesce(v.left_at,now())>_from AND NOT EXISTS(SELECT 1 FROM public.time_entries te WHERE te.user_id=v.employee_id AND te.tenant_id=tid AND te.started_at<_to AND coalesce(te.ended_at,now())>_from AND coalesce(te.ended_at,now())>te.started_at) AND NOT EXISTS(SELECT 1 FROM public.work_clock_entries wc WHERE wc.user_id=v.employee_id AND wc.tenant_id=tid AND wc.started_at<_to AND coalesce(wc.ended_at,now())>_from AND coalesce(wc.ended_at,now())>wc.started_at)';
IF strpos(def,old)=0 THEN RAISE EXCEPTION 'Paid source definition changed';END IF;
def:=replace(def,old,replacement);
def:=replace(def,'WHEN e.src=''time'' AND e.category=''drive''','WHEN e.src=''visit'' THEN ''Recorded visit (missing clock record)'' WHEN e.src=''time'' AND e.category=''drive''');EXECUTE def;
END $$;
DO $$ DECLARE uid uuid;tid uuid;jid uuid;vid uuid:=gen_random_uuid();n numeric;passed boolean:=false;BEGIN
SELECT r.user_id,p.tenant_id INTO uid,tid FROM public.user_roles r JOIN public.profiles p ON p.id=r.user_id WHERE r.role='owner' AND p.is_active LIMIT 1;SELECT id INTO jid FROM public.jobs WHERE tenant_id=tid LIMIT 1;
BEGIN
PERFORM set_config('request.jwt.claim.sub',uid::text,true);
INSERT INTO public.job_visits(id,tenant_id,employee_id,job_id,arrived_at,left_at) VALUES(vid,tid,uid,jid,'2038-02-01 17:00Z','2038-02-01 18:00Z');
SELECT sum(extract(epoch FROM(s.ended_at-s.started_at))/60) INTO n FROM public.timesheet_paid_segments('2038-02-01 08:00Z','2038-02-02 08:00Z',true) s WHERE s.source_id=vid;
IF n<>60 THEN RAISE EXCEPTION 'Recorded visit fallback must pay exactly 60 minutes';END IF;
SELECT sum(hours) INTO n FROM public.report_timesheets('2038-02-01','2038-02-01') WHERE entry_id=vid;
IF n<>1 THEN RAISE EXCEPTION 'Report disagrees with recorded visit fallback';END IF;
RAISE EXCEPTION USING ERRCODE='ZX002',MESSAGE='Fallback checks passed; rollback temporary visit';
EXCEPTION WHEN SQLSTATE 'ZX002' THEN passed:=true;END;
IF NOT passed THEN RAISE EXCEPTION 'Fallback regression failed';END IF;
END $$;