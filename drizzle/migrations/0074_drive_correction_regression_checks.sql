CREATE INDEX drive_correction_employee_window ON public.drive_time_corrections(employee_id,original_start,original_end);
DO $$
DECLARE owner_id uuid;tid uuid;jid uuid;rid uuid:=gen_random_uuid();vid uuid:=gen_random_uuid();cid uuid;expected jsonb;n numeric;raw_before jsonb;raw_after jsonb;f timestamptz:='2039-01-03 08:00Z';t timestamptz:='2039-01-04 08:00Z';st timestamptz:='2039-01-03 17:00Z';en timestamptz:='2039-01-03 17:30Z';pass boolean:=false;
BEGIN
 SELECT u.user_id,p.tenant_id INTO owner_id,tid FROM public.user_roles u JOIN public.profiles p ON p.id=u.user_id WHERE u.role='owner' AND p.is_active LIMIT 1;
 SELECT id INTO jid FROM public.jobs WHERE tenant_id=tid LIMIT 1;
 IF owner_id IS NULL OR jid IS NULL THEN RAISE EXCEPTION 'Test setup requires an owner and existing appointment'; END IF;
 BEGIN
 PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
 INSERT INTO public.time_entries(id,tenant_id,user_id,job_id,started_at,ended_at,notes) VALUES(rid,tid,owner_id,jid,st,'2039-01-03 18:30Z','Temporary drive correction regression');
 INSERT INTO public.job_visits(id,tenant_id,employee_id,job_id,arrived_at,left_at) VALUES(vid,tid,owner_id,jid,en,'2039-01-03 18:30Z');
 SELECT to_jsonb(e) INTO raw_before FROM public.time_entries e WHERE id=rid;
 SELECT sum(extract(epoch FROM(s.ended_at-s.started_at))/60) INTO n FROM public.timesheet_paid_segments(f,t,true) s WHERE s.source_id=rid;
 IF n<>90 THEN RAISE EXCEPTION 'Expected 90 paid minutes before correction; got %',n;END IF;
 cid:=public.admin_correct_drive(owner_id,'time',rid,f,t,st,en,st,'2039-01-03 17:15Z',NULL,'30 minutes to 15 regression');
 SELECT sum(extract(epoch FROM(s.ended_at-s.started_at))/60) INTO n FROM public.timesheet_paid_segments(f,t,true) s WHERE s.source_id=rid;
 IF n<>75 THEN RAISE EXCEPTION 'Expected 75 paid minutes after correction; got %',n;END IF;
 SELECT sum(hours) INTO n FROM public.report_timesheets('2039-01-03','2039-01-03') WHERE entry_id=rid;
 IF n<>1.25 THEN RAISE EXCEPTION 'Report does not match corrected 1.25 hours: %',n;END IF;
 SELECT to_jsonb(d) INTO expected FROM public.drive_time_corrections d WHERE id=cid;
 PERFORM public.admin_correct_drive(owner_id,'time',rid,f,t,st,en,NULL,NULL,expected,'Delete only calculated drive');
 SELECT sum(extract(epoch FROM(s.ended_at-s.started_at))/60) INTO n FROM public.timesheet_paid_segments(f,t,true) s WHERE s.source_id=rid;
 IF n<>60 THEN RAISE EXCEPTION 'Deleting drive must leave 60 worked minutes; got %',n;END IF;
 SELECT to_jsonb(e) INTO raw_after FROM public.time_entries e WHERE id=rid;
 IF raw_before IS DISTINCT FROM raw_after OR NOT EXISTS(SELECT 1 FROM public.job_visits WHERE id=vid AND arrived_at=en AND left_at='2039-01-03 18:30Z') THEN RAISE EXCEPTION 'Correction changed original work/punches';END IF;
 PERFORM public.recalc_job_hours(jid);
 SELECT sum(extract(epoch FROM(s.ended_at-s.started_at))/60) INTO n FROM public.timesheet_paid_segments(f,t,true) s WHERE s.source_id=rid;
 IF n<>60 THEN RAISE EXCEPTION 'Recalculation recreated excluded drive';END IF;
 IF (SELECT count(*) FROM public.timesheet_correction_history h WHERE h.employee_id=owner_id AND h.original_values::text LIKE '%'||rid::text||'%' AND h.corrected_values->>'action' IN ('correct_drive','exclude_drive'))<>2 THEN RAISE EXCEPTION 'Audit history missing original/edit/delete';END IF;
 -- Independent recorded drive follows the same path; no clock row is deleted.
 rid:=gen_random_uuid();st:='2039-01-03 19:00Z';en:='2039-01-03 19:30Z';
 INSERT INTO public.work_clock_entries(id,tenant_id,user_id,kind,activity_type,description,started_at,ended_at) VALUES(rid,tid,owner_id,'work','drive','Temporary recorded drive regression',st,en);
 cid:=public.admin_correct_drive(owner_id,'clock',rid,f,t,st,en,st,'2039-01-03 19:15Z',NULL,'Recorded drive 30 to 15');
 SELECT sum(extract(epoch FROM(s.ended_at-s.started_at))/60) INTO n FROM public.timesheet_paid_segments(f,t,true) s WHERE s.source_id=rid;
 IF n<>15 THEN RAISE EXCEPTION 'Recorded drive edit failed';END IF;
 SELECT to_jsonb(d) INTO expected FROM public.drive_time_corrections d WHERE id=cid;
 PERFORM public.admin_correct_drive(owner_id,'clock',rid,f,t,st,en,NULL,NULL,expected,'Zero recorded drive');
 IF EXISTS(SELECT 1 FROM public.timesheet_paid_segments(f,t,true) s WHERE s.source_id=rid) OR NOT EXISTS(SELECT 1 FROM public.work_clock_entries WHERE id=rid AND started_at=st AND ended_at=en) THEN RAISE EXCEPTION 'Recorded deletion failed or deleted clock punches';END IF;
 PERFORM set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000009999',true);
 BEGIN
 PERFORM public.admin_correct_drive(owner_id,'clock',rid,f,t,st,en,NULL,NULL,NULL,'Unauthorized');
 RAISE EXCEPTION 'Unauthorized caller was allowed';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'Only owners and managers%' THEN RAISE; END IF;END;
 RAISE EXCEPTION USING ERRCODE='ZX001',MESSAGE='Drive regression assertions passed; rolling back all fixtures';
 EXCEPTION WHEN SQLSTATE 'ZX001' THEN pass:=true;END;
 IF NOT pass THEN RAISE EXCEPTION 'Drive regression did not complete';END IF;
 RAISE NOTICE 'Calculated and recorded drive: edit, refresh/readback, zero/delete, unchanged work, reports, recalculation, audit and permissions passed. All fixtures rolled back.';
END $$;