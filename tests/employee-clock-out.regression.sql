-- Execute through the privileged database test connection while Masha has an
-- open clock. Every clock/visit mutation rolls back; this never sends alerts.
DO $$
DECLARE uid uuid := '2e8b49cf-dcfe-4c2b-94c4-eb10efa26f07'; rid uuid; original jsonb; result uuid; passed boolean := false;
BEGIN
 SELECT id,to_jsonb(e) INTO rid,original FROM public.time_entries e WHERE user_id=uid AND ended_at IS NULL;
 IF rid IS NULL THEN RAISE EXCEPTION 'Expected Masha open clock for regression'; END IF;
 BEGIN
  PERFORM set_config('request.jwt.claim.sub',uid::text,true);
  IF NOT public.has_role(uid,'employee') THEN RAISE EXCEPTION 'Masha employee permission missing'; END IF;
  result:=public.employee_clock_action('clock_out');
  IF result IS DISTINCT FROM rid OR NOT EXISTS(SELECT 1 FROM public.time_entries WHERE id=rid AND ended_at IS NOT NULL AND started_at=(original->>'started_at')::timestamptz) THEN RAISE EXCEPTION 'Clock-out did not close the original clock'; END IF;
  IF EXISTS(SELECT 1 FROM public.job_visits WHERE employee_id=uid AND left_at IS NULL) THEN RAISE EXCEPTION 'Clock-out left an open visit'; END IF;
  RAISE EXCEPTION USING ERRCODE='ZX001',MESSAGE='Clock-out passed; rolling back';
 EXCEPTION WHEN SQLSTATE 'ZX001' THEN passed:=true;
 END;
 IF NOT passed OR (SELECT to_jsonb(e) FROM public.time_entries e WHERE id=rid) IS DISTINCT FROM original THEN RAISE EXCEPTION 'Regression changed real clock records'; END IF;
 RAISE NOTICE 'Masha clock-out verified; all clock and visit changes rolled back';
END $$;