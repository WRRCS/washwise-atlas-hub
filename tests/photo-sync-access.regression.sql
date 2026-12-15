-- Transactional no-send regression: fixtures and temporary roles always roll back.
DO $$
DECLARE
 tid uuid := (SELECT tenant_id FROM public.user_roles WHERE role='owner' LIMIT 1);
 own uuid; emp uuid; other uuid; job uuid; seen integer; first_count integer; second_count integer; passed boolean:=false;
 d1 uuid:=gen_random_uuid(); d2 uuid:=gen_random_uuid();
BEGIN
 SELECT user_id INTO own FROM public.user_roles WHERE tenant_id=tid AND role='owner' LIMIT 1;
 SELECT user_id INTO emp FROM public.user_roles WHERE tenant_id=tid AND role='employee' AND user_id<>own LIMIT 1;
 SELECT user_id INTO other FROM public.user_roles WHERE tenant_id=tid AND role='employee' AND user_id<>ALL(ARRAY[own,emp]) LIMIT 1;
 SELECT id INTO job FROM public.jobs WHERE tenant_id=tid AND status='completed' AND coalesce(actual_end,updated_at)<now()-interval '30 minutes' LIMIT 1;
 IF own IS NULL OR emp IS NULL OR other IS NULL OR job IS NULL THEN RAISE EXCEPTION 'Need existing owner, two employees and an old completed appointment'; END IF;
 BEGIN
  INSERT INTO public.photo_sync_status(tenant_id,job_id,employee_id,device_id,pending_ids) VALUES(tid,job,emp,d1,ARRAY['fixture-pending-a']),(tid,job,other,d2,ARRAY['fixture-pending-b']);
  PERFORM set_config('request.jwt.claim.sub',emp::text,true);
  PERFORM set_config('request.jwt.claims',json_build_object('sub',emp,'role','authenticated')::text,true);
  PERFORM set_config('role','authenticated',true);
  SELECT count(*) INTO seen FROM public.photo_sync_status WHERE device_id IN (d1,d2);
  IF seen<>1 THEN RAISE EXCEPTION 'Employee saw % snapshots, expected only their own',seen; END IF;
  BEGIN
   INSERT INTO public.photo_sync_status(tenant_id,job_id,employee_id,device_id) VALUES(tid,job,emp,gen_random_uuid());
   RAISE EXCEPTION 'Employee unexpectedly wrote a device snapshot directly';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.enqueue_unresolved_photo_alerts(); RAISE EXCEPTION 'Employee unexpectedly enqueued admin alerts'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM set_config('role','postgres',true);
  PERFORM set_config('request.jwt.claim.sub',own::text,true);
  PERFORM set_config('request.jwt.claims',json_build_object('sub',own,'role','authenticated')::text,true);
  PERFORM set_config('role','authenticated',true);
  SELECT count(*) INTO seen FROM public.photo_sync_status WHERE device_id IN (d1,d2);
  IF seen<>2 THEN RAISE EXCEPTION 'Owner did not see both cleaner snapshots'; END IF;
  PERFORM set_config('role','postgres',true);
  INSERT INTO public.user_roles(tenant_id,user_id,role) VALUES(tid,other,'manager') ON CONFLICT DO NOTHING;
  PERFORM set_config('request.jwt.claim.sub',other::text,true);
  PERFORM set_config('request.jwt.claims',json_build_object('sub',other,'role','authenticated')::text,true);
  PERFORM set_config('role','authenticated',true);
  SELECT count(*) INTO seen FROM public.photo_sync_status WHERE device_id IN (d1,d2);
  IF seen<>2 THEN RAISE EXCEPTION 'Manager did not see both cleaner snapshots'; END IF;
  PERFORM set_config('role','postgres',true);
  PERFORM set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
  PERFORM set_config('request.jwt.claims','{"role":"authenticated"}',true);
  PERFORM set_config('role','authenticated',true);
  SELECT count(*) INTO seen FROM public.photo_sync_status WHERE device_id IN (d1,d2);
  IF seen<>0 THEN RAISE EXCEPTION 'Unrelated new signup saw device snapshots'; END IF;
  PERFORM set_config('role','postgres',true);
  PERFORM set_config('request.jwt.claim.sub','',true);
  PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
  PERFORM public.enqueue_unresolved_photo_alerts();
  SELECT count(*) INTO first_count FROM public.notifications WHERE template_name='unresolved_job_photos' AND payload->>'job_id'=job::text;
  PERFORM public.enqueue_unresolved_photo_alerts();
  SELECT count(*) INTO second_count FROM public.notifications WHERE template_name='unresolved_job_photos' AND payload->>'job_id'=job::text;
  IF first_count=0 OR second_count<>first_count THEN RAISE EXCEPTION 'Admin notices absent or duplicated: %, %',first_count,second_count; END IF;
  RAISE EXCEPTION USING ERRCODE='ZX001', MESSAGE='passed; roll back all fixtures and notices';
 EXCEPTION WHEN SQLSTATE 'ZX001' THEN passed:=true; END;
 IF NOT passed THEN RAISE EXCEPTION 'Photo sync regression did not finish'; END IF;
 RAISE NOTICE 'PASS: employee isolation, server-only writes, owner/manager access, unrelated-signup denial and duplicate-safe notices; all fixtures rolled back';
END $$;
