-- Access-control regression for subscription plan details (public.plan_limits).
-- Run through the privileged database test connection.
-- Expect: employees and brand-new sign-ups (no role) read 0 rows; owners,
-- managers and platform admins read every row. Temporary role rows roll back.
DO $$
DECLARE
  total int; seen int; passed boolean := false;
  emp uuid := (SELECT user_id FROM public.user_roles WHERE role='employee' LIMIT 1);
  own uuid := (SELECT user_id FROM public.user_roles WHERE role='owner' LIMIT 1);
  tid uuid := (SELECT tenant_id FROM public.user_roles WHERE role='owner' LIMIT 1);
  mgr uuid; adm uuid; newbie uuid := gen_random_uuid();
  r record;
BEGIN
  SELECT count(*) INTO total FROM public.plan_limits;
  IF total = 0 THEN RAISE EXCEPTION 'plan_limits is empty; test would prove nothing'; END IF;
  BEGIN
    -- Borrow two spare accounts as a temporary manager and platform admin.
    SELECT id INTO mgr FROM public.profiles WHERE id <> ALL(ARRAY[emp,own]) LIMIT 1;
    SELECT id INTO adm FROM public.profiles WHERE id <> ALL(ARRAY[emp,own,mgr]) LIMIT 1;
    IF mgr IS NULL OR adm IS NULL THEN RAISE EXCEPTION 'Need two spare accounts to stand in as manager and platform admin'; END IF;
    -- Strip their real roles so only the temporary role is tested.
    DELETE FROM public.user_roles WHERE user_id IN (mgr, adm);
    INSERT INTO public.user_roles(user_id, tenant_id, role) VALUES (mgr, tid, 'manager');
    INSERT INTO public.user_roles(user_id, tenant_id, role) VALUES (adm, tid, 'super_admin');
    FOR r IN SELECT * FROM (VALUES (emp,0,'employee'),(newbie,0,'new sign-up'),
        (own,total,'owner'),(mgr,total,'manager'),(adm,total,'platform admin')) v(uid,want,label) LOOP
      PERFORM set_config('request.jwt.claim.sub', r.uid::text, true);
      PERFORM set_config('request.jwt.claims', json_build_object('sub',r.uid,'role','authenticated')::text, true);
      PERFORM set_config('role', 'authenticated', true);
      SELECT count(*) INTO seen FROM public.plan_limits;
      PERFORM set_config('role', 'postgres', true);
      IF seen <> r.want THEN RAISE EXCEPTION '% saw % plan rows, expected %', r.label, seen, r.want; END IF;
      RAISE NOTICE '% sees % of % plan rows (ok)', r.label, seen, total;
    END LOOP;
    PERFORM set_config('request.jwt.claim.sub', '', true);
    PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true);
    PERFORM set_config('role', 'anon', true);
    BEGIN
      SELECT count(*) INTO seen FROM public.plan_limits;
    EXCEPTION WHEN insufficient_privilege THEN seen := 0; -- no table grant: blocked
    END;
    PERFORM set_config('role', 'postgres', true);
    IF seen <> 0 THEN RAISE EXCEPTION 'signed-out visitor saw % plan rows', seen; END IF;
    RAISE EXCEPTION USING ERRCODE='ZX001', MESSAGE='passed; rolling back';
  EXCEPTION WHEN SQLSTATE 'ZX001' THEN passed := true;
  END;
  IF NOT passed THEN RAISE EXCEPTION 'plan_limits access test did not complete'; END IF;
  RAISE NOTICE 'plan_limits access verified; temporary roles rolled back';
END $$;
