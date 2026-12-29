-- Fictional Practice Mode people only. All fixture writes roll back; no notification sending.
DO $$
DECLARE tid uuid:='583cf71d-e54c-458e-b735-4440a0e7eaf5'; a uuid:='828b6265-ee71-472e-a456-827b6a16f3a4'; b uuid:='0c40128a-eb48-418a-8113-58a800a1799b'; boss uuid:='f87e0afb-c799-473c-8dd9-121c5fa537dd'; ra uuid:=gen_random_uuid(); rb uuid:=gen_random_uuid(); n int; passed boolean:=false;
BEGIN
 BEGIN
  INSERT INTO photo_employee_reminders(id,tenant_id,employee_id,kind,initiated_by) VALUES(ra,tid,a,'manual',boss),(rb,tid,b,'automatic',NULL);
  PERFORM set_config('request.jwt.claims',json_build_object('sub',a,'role','authenticated')::text,true); PERFORM set_config('request.jwt.claim.sub',a::text,true); PERFORM set_config('role','authenticated',true);
  SELECT count(*) INTO n FROM photo_employee_reminders WHERE id IN(ra,rb); IF n<>1 THEN RAISE EXCEPTION 'Cleaner saw teammate reminder history'; END IF;
  BEGIN INSERT INTO photo_employee_reminders(tenant_id,employee_id,kind) VALUES(tid,a,'automatic'); RAISE EXCEPTION 'Cleaner created a reminder'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN DELETE FROM photo_employee_reminders WHERE id=ra; GET DIAGNOSTICS n=ROW_COUNT; IF n<>0 THEN RAISE EXCEPTION 'Cleaner removed history'; END IF; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM claim_photo_employee_reminder(a,'manual',a); RAISE EXCEPTION 'Cleaner claimed privileged reminder'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM set_config('role','postgres',true); PERFORM set_config('request.jwt.claims',json_build_object('sub',boss,'role','authenticated')::text,true); PERFORM set_config('request.jwt.claim.sub',boss::text,true); PERFORM set_config('role','authenticated',true);
  SELECT count(*) INTO n FROM photo_employee_reminders WHERE id IN(ra,rb); IF n<>2 THEN RAISE EXCEPTION 'Owner cannot see both reminder histories'; END IF;
  PERFORM set_config('role','postgres',true); PERFORM set_config('request.jwt.claims','',true); PERFORM set_config('request.jwt.claim.sub','',true);
  IF claim_photo_employee_reminder(a,'manual',boss) IS NOT NULL THEN RAISE EXCEPTION 'No-device cleaner was claimed'; END IF;
  RAISE EXCEPTION USING ERRCODE='ZX001', MESSAGE='passed rollback';
 EXCEPTION WHEN SQLSTATE 'ZX001' THEN passed:=true; END;
 IF NOT passed THEN RAISE EXCEPTION 'No-send access regression did not complete'; END IF;
 RAISE NOTICE 'PASS own-history isolation, owner view, cleaner write/delete/claim denial and no-device suppression; all fixtures rolled back';
END $$;
