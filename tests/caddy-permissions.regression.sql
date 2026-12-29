-- Isolated caddy fixtures only; every write rolls back and no notification is invoked.
DO $$
DECLARE
 emp uuid := 'f680024b-32fc-40ac-9a2d-2bdbb25d1bcd';
 own uuid := '1ed271d7-3fb6-4d68-a759-0912f384d421';
 tid uuid := '00000000-0000-0000-0000-000000000001';
 mine uuid := gen_random_uuid(); theirs uuid := gen_random_uuid(); tmpl uuid := gen_random_uuid();
 field text; val text; pct integer; n integer; passed boolean := false;
BEGIN
 BEGIN
  INSERT INTO public.caddy_template_items(id,tenant_id,name) VALUES(tmpl,tid,'Isolated caddy permission fixture');
  INSERT INTO public.employee_caddy_items(id,tenant_id,employee_id,name) VALUES
   (mine,tid,emp,'Isolated caddy permission fixture'),(theirs,tid,own,'Isolated other caddy fixture');
  PERFORM set_config('request.jwt.claim.sub',emp::text,true);
  PERFORM set_config('request.jwt.claims',json_build_object('sub',emp,'role','authenticated')::text,true);
  PERFORM set_config('role','authenticated',true);
  FOREACH pct IN ARRAY ARRAY[100,75,50,25,0] LOOP
   UPDATE public.employee_caddy_items SET level_pct=pct WHERE id=mine;
   IF (SELECT level_pct FROM public.employee_caddy_items WHERE id=mine) <> pct THEN RAISE EXCEPTION 'Own level failed'; END IF;
  END LOOP;
  FOREACH field IN ARRAY ARRAY['name','notes','qty','unit','sort_order','employee_id','tenant_id','template_item_id','inventory_item_id','id','created_at'] LOOP
   val := CASE WHEN field IN ('name','notes','unit') THEN quote_literal('forbidden') WHEN field IN ('qty','sort_order') THEN '2' WHEN field='created_at' THEN quote_literal('2000-01-01') ELSE quote_literal(gen_random_uuid()::text) END;
   BEGIN
    EXECUTE format('UPDATE public.employee_caddy_items SET %I=%s WHERE id=$1',field,val) USING mine;
    RAISE EXCEPTION 'Employee changed forbidden field %',field;
   EXCEPTION WHEN insufficient_privilege THEN NULL;
   END;
  END LOOP;
  BEGIN
   UPDATE public.employee_caddy_items SET level_pct=42 WHERE id=mine;
   RAISE EXCEPTION 'Employee saved unsupported level';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  UPDATE public.employee_caddy_items SET level_pct=25 WHERE id=theirs;
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>0 OR EXISTS(SELECT 1 FROM public.employee_caddy_items WHERE id=theirs) THEN RAISE EXCEPTION 'Employee accessed another caddy'; END IF;
  DELETE FROM public.employee_caddy_items WHERE id=mine;
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>0 THEN RAISE EXCEPTION 'Employee deleted own supply'; END IF;
  BEGIN
   INSERT INTO public.employee_caddy_items(tenant_id,employee_id,name) VALUES(tid,emp,'Forbidden fixture');
   RAISE EXCEPTION 'Employee added supply';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  UPDATE public.caddy_template_items SET name='Forbidden' WHERE id=tmpl;
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>0 THEN RAISE EXCEPTION 'Employee edited standard inventory'; END IF;
  PERFORM set_config('role','postgres',true);
  PERFORM set_config('request.jwt.claim.sub',own::text,true);
  PERFORM set_config('request.jwt.claims',json_build_object('sub',own,'role','authenticated')::text,true);
  PERFORM set_config('role','authenticated',true);
  UPDATE public.employee_caddy_items SET name='Owner edit',notes='Owner notes',qty=3,sort_order=7,level_pct=50 WHERE id=mine;
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>1 THEN RAISE EXCEPTION 'Owner cannot customize caddy'; END IF;
  UPDATE public.caddy_template_items SET name='Owner template edit',default_qty=3 WHERE id=tmpl;
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>1 THEN RAISE EXCEPTION 'Owner cannot manage template'; END IF;
  DELETE FROM public.employee_caddy_items WHERE id=theirs;
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>1 THEN RAISE EXCEPTION 'Owner cannot remove supply'; END IF;
  INSERT INTO public.employee_caddy_items(id,tenant_id,employee_id,name) VALUES(theirs,tid,emp,'Owner new supply');
  PERFORM set_config('role','postgres',true);
  passed := true;
  RAISE EXCEPTION USING ERRCODE='ZC001',MESSAGE='rollback caddy fixtures';
 EXCEPTION WHEN SQLSTATE 'ZC001' THEN NULL;
 END;
 IF NOT passed THEN RAISE EXCEPTION 'Caddy regression did not finish'; END IF;
 IF EXISTS(SELECT 1 FROM public.employee_caddy_items WHERE id IN (mine,theirs)) OR EXISTS(SELECT 1 FROM public.caddy_template_items WHERE id=tmpl) THEN RAISE EXCEPTION 'Fixtures persisted'; END IF;
END $$;
