-- Individual SOP checklists + permanent history.
-- Fictional Practice Mode cleaners and fictional cleanings only; every write rolls back, nothing is sent.
DO $$
DECLARE
 tid uuid := '583cf71d-e54c-458e-b735-4440a0e7eaf5';        -- PRACTICE business
 cli uuid := 'db5aff4b-4607-4688-9007-c9cc500ca743';
 svc uuid := '6a802231-c49a-4094-8040-4037b000b4ce';
 avery uuid := '828b6265-ee71-472e-a456-827b6a16f3a4';      -- Avery Stone (Practice)
 jordan uuid := '0c40128a-eb48-418a-8113-58a800a1799b';     -- Jordan Reyes (Practice)
 casey uuid := '1409bec9-8e79-443e-802f-343a524937a9';      -- Casey Monroe (Practice)
 boss uuid := 'f87e0afb-c799-473c-8dd9-121c5fa537dd';       -- practice owner identity
 ja uuid := gen_random_uuid(); jb uuid := gen_random_uuid(); jc uuid := gen_random_uuid();
 n integer; m integer; item uuid; passed boolean := false;
BEGIN
 BEGIN
  -- Practice cleaners are fictional (no sign-in account), so the 'ticked by' account link is lifted inside this rolled-back test only.
  ALTER TABLE public.job_sop_items DROP CONSTRAINT job_sop_items_completed_by_fkey;
  -- Today's cleaning (A), an older one in the same series (B), a solo one (C)
  INSERT INTO public.jobs(id,tenant_id,client_id,service_type_id,scheduled_start,scheduled_end,assigned_to,status,service_address) VALUES
   (ja,tid,cli,svc,now()-interval '1 hour',now()+interval '1 hour',avery,'scheduled','1 Fictional Test Way'),
   (jb,tid,cli,svc,now()-interval '3 days',now()-interval '3 days'+interval '2 hours',avery,'scheduled','1 Fictional Test Way'),
   (jc,tid,cli,svc,now()-interval '1 hour',now()+interval '1 hour',casey,'scheduled','1 Fictional Test Way');
  UPDATE public.jobs SET published_at=now() WHERE id IN (ja,jb,jc);
  INSERT INTO public.job_employees(tenant_id,job_id,employee_id) VALUES (tid,ja,avery),(tid,jb,avery),(tid,jb,jordan),(tid,jc,casey);
  -- Checklist created after assignment (how the app creates a cleaning)
  INSERT INTO public.job_sop_items(tenant_id,job_id,position,label) SELECT tid,j,g,'Fictional step '||g FROM unnest(ARRAY[ja,jb,jc]) j, generate_series(0,11) g;
  -- ONE cleaner assigned
  IF (SELECT count(*) FROM public.job_sop_items WHERE job_id=jc AND employee_id=casey)<>12 THEN RAISE EXCEPTION 'One cleaner: no personal checklist'; END IF;
  IF (SELECT count(*) FROM public.job_sop_items WHERE job_id=ja AND employee_id=avery)<>12 THEN RAISE EXCEPTION 'Lead has no personal checklist'; END IF;
  -- Cleaners ADDED LATER (two, then three)
  INSERT INTO public.job_employees(tenant_id,job_id,employee_id) VALUES (tid,ja,jordan);
  INSERT INTO public.job_employees(tenant_id,job_id,employee_id) VALUES (tid,ja,casey);
  UPDATE public.jobs SET published_at=now() WHERE id IN (ja,jb,jc); -- assigning un-publishes; publish like a manager would
  IF (SELECT count(*) FROM public.job_sop_items WHERE job_id=ja AND employee_id IN (jordan,casey))<>24 THEN RAISE EXCEPTION 'Added cleaners did not get a checklist'; END IF;

  -- Avery (lead) completes all 12 before anyone else starts
  PERFORM set_config('request.jwt.claims',json_build_object('sub',avery,'role','authenticated')::text,true);
  PERFORM set_config('request.jwt.claim.sub',avery::text,true);
  PERFORM set_config('role','authenticated',true);
  IF (SELECT count(*) FROM public.job_sop_items WHERE job_id=ja)<>12 THEN RAISE EXCEPTION 'Cleaner can see rows that are not theirs'; END IF;
  UPDATE public.job_sop_items SET completed=true WHERE job_id=ja; GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>12 THEN RAISE EXCEPTION 'Avery could not tick own list (%)',n; END IF;
  UPDATE public.job_sop_items SET completed=true WHERE job_id=ja AND employee_id=jordan; GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>0 THEN RAISE EXCEPTION 'Cleaner changed a teammate''s checklist'; END IF;
  DELETE FROM public.job_sop_items WHERE job_id=ja; GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>0 THEN RAISE EXCEPTION 'Cleaner deleted checklist rows'; END IF;
  BEGIN INSERT INTO public.job_sop_items(tenant_id,job_id,position,label,employee_id) VALUES(tid,ja,99,'Forbidden',avery); RAISE EXCEPTION 'Cleaner added a checklist item';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN UPDATE public.job_sop_items SET label='Reworded' WHERE job_id=ja AND position=0; RAISE EXCEPTION 'Cleaner reworded a checklist item';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  IF (SELECT count(*) FROM public.job_sop_item_events WHERE job_id=ja)<>12 THEN RAISE EXCEPTION 'Cleaner cannot read own history'; END IF;
  -- Reopening the app: the safety net never duplicates or resets
  PERFORM public.ensure_my_job_checklist(ja);
  IF (SELECT count(*) FILTER (WHERE completed) FROM public.job_sop_items WHERE job_id=ja)<>12 OR (SELECT count(*) FROM public.job_sop_items WHERE job_id=ja)<>12 THEN RAISE EXCEPTION 'Reopen reset or duplicated the checklist'; END IF;
  PERFORM set_config('role','postgres',true); PERFORM set_config('request.jwt.claims','',true); PERFORM set_config('request.jwt.claim.sub','',true);

  -- Avery clocks out of the cleaning (Leaving marks it completed) before Jordan finishes
  INSERT INTO public.job_visits(tenant_id,job_id,employee_id,arrived_at,left_at) VALUES(tid,ja,avery,now()-interval '50 minutes',now());
  UPDATE public.jobs SET status='completed', actual_end=now() WHERE id=ja;

  -- Jordan ticks 7, interleaved with an untick/retick by Avery
  PERFORM set_config('request.jwt.claims',json_build_object('sub',jordan,'role','authenticated')::text,true);
  PERFORM set_config('request.jwt.claim.sub',jordan::text,true);
  PERFORM set_config('role','authenticated',true);
  IF (SELECT count(*) FROM public.job_sop_items WHERE job_id=ja)<>12 THEN RAISE EXCEPTION 'Jordan lost access after Avery left'; END IF;
  UPDATE public.job_sop_items SET completed=true WHERE job_id=ja AND position<4;
  PERFORM set_config('role','postgres',true); PERFORM set_config('request.jwt.claims','',true); PERFORM set_config('request.jwt.claim.sub','',true);
  PERFORM set_config('request.jwt.claims',json_build_object('sub',avery,'role','authenticated')::text,true);
  PERFORM set_config('request.jwt.claim.sub',avery::text,true);
  PERFORM set_config('role','authenticated',true);
  UPDATE public.job_sop_items SET completed=false WHERE job_id=ja AND position=5;
  UPDATE public.job_sop_items SET completed=true WHERE job_id=ja AND position=5;
  PERFORM set_config('role','postgres',true); PERFORM set_config('request.jwt.claims','',true); PERFORM set_config('request.jwt.claim.sub','',true);
  PERFORM set_config('request.jwt.claims',json_build_object('sub',jordan,'role','authenticated')::text,true);
  PERFORM set_config('request.jwt.claim.sub',jordan::text,true);
  PERFORM set_config('role','authenticated',true);
  UPDATE public.job_sop_items SET completed=true WHERE job_id=ja AND position BETWEEN 4 AND 6;
  PERFORM set_config('role','postgres',true); PERFORM set_config('request.jwt.claims','',true); PERFORM set_config('request.jwt.claim.sub','',true);
  SELECT count(*) FILTER (WHERE employee_id=avery AND completed), count(*) FILTER (WHERE employee_id=jordan AND completed) INTO n,m FROM public.job_sop_items WHERE job_id=ja;
  IF n<>12 OR m<>7 THEN RAISE EXCEPTION 'Expected 12/12 and 7/12, got % and %',n,m; END IF;
  IF (SELECT count(*) FILTER (WHERE completed) FROM public.job_sop_items WHERE job_id=ja AND (employee_id=casey OR employee_id IS NULL))<>0 THEN RAISE EXCEPTION 'A tick leaked to another cleaner or the shared list'; END IF;
  -- History: 12 + untick + retick for Avery, 7 for Jordan, each stamped with who and when
  IF (SELECT count(*) FROM public.job_sop_item_events WHERE job_id=ja AND employee_id=avery AND actor_id=avery AND NOT is_correction)<>14
     OR (SELECT count(*) FROM public.job_sop_item_events WHERE job_id=ja AND employee_id=avery AND NOT completed)<>1
     OR (SELECT count(*) FROM public.job_sop_item_events WHERE job_id=ja AND employee_id=jordan AND actor_id=jordan)<>7 THEN RAISE EXCEPTION 'Check/uncheck history is wrong'; END IF;
  IF EXISTS(SELECT 1 FROM public.job_sop_items WHERE job_id=ja AND completed AND (completed_at IS NULL OR completed_by IS DISTINCT FROM employee_id)) THEN RAISE EXCEPTION 'Tick not stamped with cleaner and time'; END IF;

  -- Another visit in the series starts fresh for everyone
  IF (SELECT count(*) FROM public.job_sop_items WHERE job_id=jb AND employee_id IN (avery,jordan))<>24 OR EXISTS(SELECT 1 FROM public.job_sop_items WHERE job_id=jb AND completed) THEN RAISE EXCEPTION 'Other visit did not start fresh'; END IF;

  -- 5-MINUTE RULE: Avery left just now, so Avery may still tick; a teammate leaving never locks Jordan
  PERFORM set_config('request.jwt.claims',json_build_object('sub',avery,'role','authenticated')::text,true);
  PERFORM set_config('request.jwt.claim.sub',avery::text,true);
  PERFORM set_config('role','authenticated',true);
  PERFORM public.set_my_checklist_item((SELECT id FROM public.job_sop_items WHERE job_id=ja AND position=11), false, now());
  PERFORM public.set_my_checklist_item((SELECT id FROM public.job_sop_items WHERE job_id=ja AND position=11), true, now());
  PERFORM set_config('role','postgres',true); PERFORM set_config('request.jwt.claims','',true); PERFORM set_config('request.jwt.claim.sub','',true);
  -- ...six minutes later Avery's own checklist is read-only, Jordan's (still on site, no Leaving) is not
  UPDATE public.job_visits SET arrived_at=now()-interval '60 minutes', left_at=now()-interval '6 minutes' WHERE job_id=ja AND employee_id=avery;
  PERFORM set_config('request.jwt.claims',json_build_object('sub',avery,'role','authenticated')::text,true);
  PERFORM set_config('request.jwt.claim.sub',avery::text,true);
  PERFORM set_config('role','authenticated',true);
  BEGIN PERFORM public.set_my_checklist_item((SELECT id FROM public.job_sop_items WHERE job_id=ja AND position=11), false, NULL); RAISE EXCEPTION 'Checklist changed more than 5 minutes after Leaving';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN UPDATE public.job_sop_items SET completed=false WHERE job_id=ja AND position=10; RAISE EXCEPTION 'Direct change after the lock';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  -- a tick made 8 minutes ago (inside the window) but only reaching the office now is kept, with its real time
  PERFORM public.set_my_checklist_item((SELECT id FROM public.job_sop_items WHERE job_id=ja AND position=10), false, now()-interval '8 minutes');
  IF NOT EXISTS(SELECT 1 FROM public.job_sop_item_events e JOIN public.job_sop_items i ON i.id=e.item_id WHERE i.job_id=ja AND i.employee_id=avery AND i.position=10 AND NOT e.completed AND e.created_at < now()-interval '7 minutes' AND e.recorded_at > now()-interval '1 minute') THEN RAISE EXCEPTION 'Late-synced tick lost its real time'; END IF;
  BEGIN PERFORM public.set_my_checklist_item((SELECT id FROM public.job_sop_items WHERE job_id=ja AND position=9), false, now()+interval '1 day'); RAISE EXCEPTION 'A future time bypassed the lock';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM set_config('role','postgres',true); PERFORM set_config('request.jwt.claims','',true); PERFORM set_config('request.jwt.claim.sub','',true);
  PERFORM set_config('request.jwt.claims',json_build_object('sub',jordan,'role','authenticated')::text,true);
  PERFORM set_config('request.jwt.claim.sub',jordan::text,true);
  PERFORM set_config('role','authenticated',true);
  PERFORM public.set_my_checklist_item((SELECT id FROM public.job_sop_items WHERE job_id=ja AND position=7), true, NULL);
  IF (SELECT count(*) FILTER (WHERE completed) FROM public.job_sop_items WHERE job_id=ja)<>8 THEN RAISE EXCEPTION 'Avery leaving locked Jordan'; END IF;
  BEGIN PERFORM public.set_my_checklist_item((SELECT i.id FROM public.job_sop_items i WHERE i.job_id=jc LIMIT 1), true, NULL); RAISE EXCEPTION 'Ticked a cleaning they are not on';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM set_config('role','postgres',true); PERFORM set_config('request.jwt.claims','',true); PERFORM set_config('request.jwt.claim.sub','',true);

  -- An older completed cleaning (no visits recorded) is a read-only record for the cleaner
  UPDATE public.jobs SET status='completed', actual_end=scheduled_end WHERE id=jb;
  PERFORM set_config('request.jwt.claims',json_build_object('sub',jordan,'role','authenticated')::text,true);
  PERFORM set_config('request.jwt.claim.sub',jordan::text,true);
  PERFORM set_config('role','authenticated',true);
  BEGIN UPDATE public.job_sop_items SET completed=true WHERE job_id=jb AND position=0; RAISE EXCEPTION 'Cleaner changed a completed historical checklist';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  IF (SELECT count(*) FROM public.job_sop_items WHERE job_id=jb)<>12 THEN RAISE EXCEPTION 'Cleaner cannot view own historical checklist'; END IF;
  PERFORM set_config('role','postgres',true); PERFORM set_config('request.jwt.claims','',true); PERFORM set_config('request.jwt.claim.sub','',true);
  INSERT INTO public.job_employees(tenant_id,job_id,employee_id) VALUES (tid,jb,casey);
  IF EXISTS(SELECT 1 FROM public.job_sop_items WHERE job_id=jb AND employee_id=casey) THEN RAISE EXCEPTION 'A blank checklist was invented for a finished cleaning'; END IF;

  -- Administrator: sees every cleaner separately; a correction is audited
  PERFORM set_config('request.jwt.claims',json_build_object('sub',boss,'role','authenticated')::text,true);
  PERFORM set_config('request.jwt.claim.sub',boss::text,true);
  PERFORM set_config('role','authenticated',true);
  IF (SELECT count(DISTINCT employee_id) FROM public.job_sop_items WHERE job_id=ja AND employee_id IS NOT NULL)<>3 THEN RAISE EXCEPTION 'Admin cannot see each cleaner''s checklist'; END IF;
  SELECT id INTO item FROM public.job_sop_items WHERE job_id=jb AND employee_id=jordan AND position=0;
  UPDATE public.job_sop_items SET completed=true WHERE id=item; GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>1 THEN RAISE EXCEPTION 'Admin correction not saved'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.job_sop_item_events WHERE item_id=item AND actor_id=boss AND employee_id=jordan AND is_correction AND completed) THEN RAISE EXCEPTION 'Admin correction has no audit entry'; END IF;
  BEGIN UPDATE public.job_sop_items SET label='Reworded by admin' WHERE id=item; RAISE EXCEPTION 'Historical checklist wording was changed';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM set_config('role','postgres',true); PERFORM set_config('request.jwt.claims','',true); PERFORM set_config('request.jwt.claim.sub','',true);

  -- Permanence, checked under the real-business rules (flag flipped only inside this rolled-back test)
  UPDATE public.tenants SET is_practice=false WHERE id=tid;
  BEGIN DELETE FROM public.job_sop_item_events WHERE job_id=ja; RAISE EXCEPTION 'History was deleted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN UPDATE public.job_sop_item_events SET completed=false WHERE job_id=ja; RAISE EXCEPTION 'History was edited';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN DELETE FROM public.job_sop_items WHERE job_id=ja AND employee_id=avery; RAISE EXCEPTION 'A worked checklist was deleted';
  EXCEPTION WHEN foreign_key_violation THEN NULL; END;
  BEGIN DELETE FROM public.jobs WHERE id=ja; RAISE EXCEPTION 'A cleaning with checklist history was deleted';
  EXCEPTION WHEN foreign_key_violation THEN NULL; END;
  DELETE FROM public.job_sop_items WHERE job_id=ja AND employee_id=casey; GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>12 THEN RAISE EXCEPTION 'Untouched checklist of a removed cleaner could not be cleared'; END IF;

  passed := true;
  RAISE EXCEPTION USING ERRCODE='ZC001',MESSAGE='rollback checklist fixtures';
 EXCEPTION WHEN SQLSTATE 'ZC001' THEN NULL;
 END;
 IF NOT passed THEN RAISE EXCEPTION 'Checklist regression did not finish'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conname='job_sop_items_completed_by_fkey') THEN RAISE EXCEPTION 'Constraint not restored'; END IF;
 IF EXISTS(SELECT 1 FROM public.jobs WHERE id IN (ja,jb,jc)) OR EXISTS(SELECT 1 FROM public.job_sop_items WHERE job_id IN (ja,jb,jc)) OR NOT (SELECT is_practice FROM public.tenants WHERE id=tid) THEN RAISE EXCEPTION 'Fixtures persisted'; END IF;
END $$;
