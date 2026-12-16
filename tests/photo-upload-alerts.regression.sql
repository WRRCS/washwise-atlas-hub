-- Transactional no-send regression for cleaner-level photo upload alerts: every fixture, alert and notice rolls back.
DO $$
DECLARE
 tid uuid := (SELECT tenant_id FROM public.user_roles WHERE role='owner' LIMIT 1);
 own uuid; emp uuid; emp2 uuid; job uuid; recipients integer; n integer; passed boolean := false;
 d1 uuid := gen_random_uuid(); d2 uuid := gen_random_uuid();
 ids text[] := ARRAY(SELECT 'fixture-' || g FROM generate_series(1,30) g);
BEGIN
 SELECT user_id INTO own FROM public.user_roles WHERE tenant_id=tid AND role='owner' LIMIT 1;
 SELECT r.user_id INTO emp FROM public.user_roles r WHERE r.tenant_id=tid AND r.role='employee' AND r.user_id<>own AND NOT EXISTS (SELECT 1 FROM public.photo_sync_status s WHERE s.employee_id=r.user_id) AND NOT EXISTS (SELECT 1 FROM public.user_roles m WHERE m.user_id=r.user_id AND m.role IN ('owner','manager')) LIMIT 1;
 SELECT r.user_id INTO emp2 FROM public.user_roles r WHERE r.tenant_id=tid AND r.role='employee' AND r.user_id NOT IN (own,emp) AND NOT EXISTS (SELECT 1 FROM public.photo_sync_status s WHERE s.employee_id=r.user_id) LIMIT 1;
 SELECT id INTO job FROM public.jobs WHERE tenant_id=tid ORDER BY scheduled_start DESC LIMIT 1;
 IF own IS NULL OR emp IS NULL OR emp2 IS NULL OR job IS NULL THEN RAISE EXCEPTION 'Need an owner, two employees without phone reports and an appointment'; END IF;
 SELECT count(DISTINCT r.user_id) INTO recipients FROM public.user_roles r JOIN public.profiles p ON p.id=r.user_id AND p.tenant_id=r.tenant_id WHERE r.tenant_id=tid AND r.role IN ('owner','manager') AND p.is_active;
 BEGIN
  -- 30 photos, nothing uploaded for 20 minutes -> one "not moving" alert. 26 photos that moved 5 minutes ago -> none.
  INSERT INTO public.photo_sync_status(tenant_id,job_id,employee_id,device_id,pending_ids,progress_at,observed_at) VALUES
   (tid,job,emp,d1,ids,now()-interval '20 minutes',now()-interval '20 minutes'),
   (tid,job,emp2,d2,ids[1:26],now()-interval '5 minutes',now()-interval '5 minutes');
  PERFORM public.sync_photo_upload_alerts();
  SELECT count(*) INTO n FROM public.photo_sync_alerts WHERE employee_id=emp AND resolved_at IS NULL;
  IF n<>1 THEN RAISE EXCEPTION 'Expected 1 open alert for the stalled backlog, found %',n; END IF;
  IF EXISTS (SELECT 1 FROM public.photo_sync_alerts WHERE employee_id=emp2) THEN RAISE EXCEPTION 'A backlog that is still moving must not alert'; END IF;
  SELECT count(*) INTO n FROM public.notifications x JOIN public.photo_sync_alerts a ON a.id=(x.payload->>'alert_id')::uuid WHERE x.template_name='photo_upload_attention' AND a.employee_id=emp;
  IF n<>recipients THEN RAISE EXCEPTION 'Expected % owner/manager notices, found %',recipients,n; END IF;
  IF EXISTS (SELECT 1 FROM public.notifications x JOIN public.photo_sync_alerts a ON a.id=(x.payload->>'alert_id')::uuid WHERE a.employee_id=emp AND (x.recipient_type<>'owner' OR x.channel<>'push' OR x.recipient_id=emp)) THEN RAISE EXCEPTION 'Notice went to someone other than an owner/manager'; END IF;
  -- Checking again and again must not repeat the alert.
  PERFORM public.sync_photo_upload_alerts(); PERFORM public.sync_photo_upload_alerts();
  SELECT count(*) INTO n FROM public.notifications x JOIN public.photo_sync_alerts a ON a.id=(x.payload->>'alert_id')::uuid WHERE x.template_name='photo_upload_attention' AND a.employee_id=emp;
  IF n<>recipients THEN RAISE EXCEPTION 'Alert repeated: % notices',n; END IF;
  -- Repeated failures, office review and shrinking switched off each raise their own single alert.
  UPDATE public.photo_sync_status SET failed_ids=ids[1:3],pending_ids=ids[4:30],review_ids=ids[1:2],retry_attempts=3,compression_enabled=false,compression_reason='memory_crash' WHERE device_id=d1;
  PERFORM public.sync_photo_upload_alerts(); PERFORM public.sync_photo_upload_alerts();
  SELECT count(*) INTO n FROM public.photo_sync_alerts WHERE employee_id=emp AND resolved_at IS NULL;
  IF n<>4 THEN RAISE EXCEPTION 'Expected 4 open alerts (one per kind), found %',n; END IF;
  SELECT count(*) INTO n FROM public.notifications x JOIN public.photo_sync_alerts a ON a.id=(x.payload->>'alert_id')::uuid WHERE a.employee_id=emp;
  IF n<>4*recipients THEN RAISE EXCEPTION 'Expected % notices, found %',4*recipients,n; END IF;
  -- Two failed photos or only two tries is not "repeatedly failing".
  UPDATE public.photo_sync_status SET failed_ids=ids[1:3],retry_attempts=2 WHERE device_id=d2;
  PERFORM public.sync_photo_upload_alerts();
  IF EXISTS (SELECT 1 FROM public.photo_sync_alerts WHERE employee_id=emp2) THEN RAISE EXCEPTION 'Two tries must not count as repeated failures'; END IF;
  -- Everything uploaded: backlog, failure and review alerts close; shrinking stays open until the phone reports it back on.
  UPDATE public.photo_sync_status SET pending_ids='{}',failed_ids='{}',review_ids='{}' WHERE device_id=d1;
  PERFORM public.sync_photo_upload_alerts();
  SELECT count(*) INTO n FROM public.photo_sync_alerts WHERE employee_id=emp AND resolved_at IS NULL;
  IF n<>1 THEN RAISE EXCEPTION 'Expected only the shrinking alert to stay open, found %',n; END IF;
  UPDATE public.photo_sync_status SET compression_enabled=true,compression_reason=NULL WHERE device_id=d1;
  PERFORM public.sync_photo_upload_alerts();
  IF EXISTS (SELECT 1 FROM public.photo_sync_alerts WHERE employee_id=emp AND resolved_at IS NULL) THEN RAISE EXCEPTION 'Alerts did not close after everything was resolved'; END IF;
  -- The same problem coming straight back is not announced again within 12 hours.
  UPDATE public.photo_sync_status SET pending_ids=ids,progress_at=now()-interval '20 minutes' WHERE device_id=d1;
  PERFORM public.sync_photo_upload_alerts();
  SELECT count(*) INTO n FROM public.notifications x JOIN public.photo_sync_alerts a ON a.id=(x.payload->>'alert_id')::uuid WHERE a.employee_id=emp;
  IF n<>4*recipients THEN RAISE EXCEPTION 'Alert repeated within 12 hours: % notices',n; END IF;
  -- Cleaners can neither run the check nor read alerts; owners can read them.
  SELECT count(*) INTO n FROM public.photo_sync_alerts WHERE employee_id=emp;
  PERFORM set_config('request.jwt.claim.sub',emp::text,true);
  PERFORM set_config('request.jwt.claims',json_build_object('sub',emp,'role','authenticated')::text,true);
  PERFORM set_config('role','authenticated',true);
  IF EXISTS (SELECT 1 FROM public.photo_sync_alerts) THEN RAISE EXCEPTION 'A cleaner could read photo upload alerts'; END IF;
  BEGIN PERFORM public.sync_photo_upload_alerts(); RAISE EXCEPTION 'A cleaner could run the alert check'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM set_config('role','postgres',true);
  PERFORM set_config('request.jwt.claim.sub',own::text,true);
  PERFORM set_config('request.jwt.claims',json_build_object('sub',own,'role','authenticated')::text,true);
  PERFORM set_config('role','authenticated',true);
  IF (SELECT count(*) FROM public.photo_sync_alerts WHERE employee_id=emp)<>n THEN RAISE EXCEPTION 'Owner could not read the alerts'; END IF;
  PERFORM set_config('role','postgres',true);
  passed := true;
  RAISE EXCEPTION 'rollback fixtures';
 EXCEPTION WHEN OTHERS THEN
  PERFORM set_config('role','postgres',true);
  IF NOT passed THEN RAISE; END IF;
 END;
 IF EXISTS (SELECT 1 FROM public.photo_sync_status WHERE device_id IN (d1,d2)) OR EXISTS (SELECT 1 FROM public.photo_sync_alerts WHERE employee_id IN (emp,emp2)) THEN RAISE EXCEPTION 'Fixtures were not rolled back'; END IF;
END $$;
