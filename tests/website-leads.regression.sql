-- Fictional Practice-business fixtures only. Nested transaction is always rolled back.
DO $$
DECLARE
 t uuid := '583cf71d-e54c-458e-b735-4440a0e7eaf5'; t2 uuid:=gen_random_uuid();
 owner_id uuid:='f87e0afb-c799-473c-8dd9-121c5fa537dd'; cleaner_id uuid:='828b6265-ee71-472e-a456-827b6a16f3a4';
 c uuid:=gen_random_uuid(); c2 uuid:=gen_random_uuid(); foreign_c uuid:=gen_random_uuid();
 l uuid; l2 uuid; l3 uuid; retry uuid; result uuid; foreign_l uuid; before_clients bigint; before_notices bigint; passed boolean:=false;
 long_notes text:=repeat(E'Complete fictional notes\n',2000); payload jsonb;
BEGIN
 BEGIN
  INSERT INTO public.tenants(id,name,slug) VALUES(t2,'Fictional website isolation','website-fixture-'||t2);
  INSERT INTO public.clients(id,tenant_id,first_name,email,phone) VALUES(c,t,'Fictional existing customer','website-fixture@example.com','(202) 555-0181');
  INSERT INTO public.client_notes(tenant_id,client_id,note) VALUES(t,c,'Existing notes untouched');
  INSERT INTO public.clients(id,tenant_id,first_name,email,phone) VALUES(foreign_c,t2,'Fictional foreign customer','website-fixture@example.com','+12025550181');
  SELECT count(*) INTO before_clients FROM public.clients WHERE tenant_id=t;
  SELECT count(*) INTO before_notices FROM public.notifications WHERE tenant_id=t;
  payload:=jsonb_build_object('name','Fictional Website Person','email','WEBSITE-FIXTURE@example.com','phone','+12025550181','city','Fictional City','service','Deep clean','frequency','Monthly','property_size','2450 sq ft','requested_service_date','2027-01-20','submitted_at','2026-12-30T07:30:00Z','message',long_notes,'extra_field','preserved');
  l:=public.receive_website_lead(t,'fictional-submission',payload);
  retry:=public.receive_website_lead(t,'fictional-submission',payload||jsonb_build_object('message','Retry must not overwrite original'));
  IF l<>retry OR (SELECT count(*) FROM public.leads WHERE tenant_id=t AND submission_id='fictional-submission')<>1 THEN RAISE EXCEPTION 'Duplicate delivery created another lead'; END IF;
  IF (SELECT client_id FROM public.leads WHERE id=l) IS NOT NULL OR (SELECT count(*) FROM public.clients WHERE tenant_id=t)<>before_clients THEN RAISE EXCEPTION 'Intake created or linked a customer'; END IF;
  IF (SELECT count(*) FROM public.notifications WHERE tenant_id=t)<>before_notices THEN RAISE EXCEPTION 'Intake queued notification'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.leads WHERE id=l AND name='Fictional Website Person' AND email='WEBSITE-FIXTURE@example.com' AND phone='+12025550181' AND city='Fictional City' AND service_interest='Deep clean' AND cleaning_frequency='Monthly' AND property_size='2450 sq ft' AND requested_service_date='2027-01-20' AND submitted_at='2026-12-30T07:30:00Z'::timestamptz AND notes=long_notes AND payload->>'extra_field'='preserved' AND source='website') THEN RAISE EXCEPTION 'Submitted fields not preserved'; END IF;
  l2:=public.receive_website_lead(t,'fictional-future-request',payload);
  IF l2=l THEN RAISE EXCEPTION 'Future request suppressed'; END IF;
  foreign_l:=public.receive_website_lead(t2,'fictional-submission',payload);
  IF foreign_l=l THEN RAISE EXCEPTION 'Businesses share submission identity'; END IF;
  PERFORM set_config('request.jwt.claims',json_build_object('sub',owner_id,'role','authenticated')::text,true);
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true); PERFORM set_config('role','authenticated',true);
  IF (SELECT count(*) FROM public.website_lead_matches(l))<>1 OR NOT EXISTS(SELECT 1 FROM public.website_lead_matches(l) WHERE id=c AND matched_email AND matched_phone) THEN RAISE EXCEPTION 'Email/phone match or isolation failed'; END IF;
  IF EXISTS(SELECT 1 FROM public.leads WHERE id=foreign_l) OR EXISTS(SELECT 1 FROM public.website_lead_matches(foreign_l)) THEN RAISE EXCEPTION 'Owner can read another business'; END IF;
  result:=public.convert_website_lead(l);
  IF result<>c OR public.convert_website_lead(l)<>c OR (SELECT status FROM public.leads WHERE id=l)<>'won' THEN RAISE EXCEPTION 'Conversion did not reuse customer or duplicated retry'; END IF;
  IF (SELECT count(*) FROM public.clients WHERE tenant_id=t)<>before_clients THEN RAISE EXCEPTION 'Existing match duplicated customer'; END IF;
  PERFORM set_config('role','postgres',true);
  IF (SELECT cn.note FROM public.client_notes cn WHERE cn.client_id=c)<>'Existing notes untouched' OR (SELECT first_name FROM public.clients WHERE id=c)<>'Fictional existing customer' THEN RAISE EXCEPTION 'Existing customer was overwritten'; END IF;
  INSERT INTO public.clients(id,tenant_id,first_name,email) VALUES(c2,t,'Fictional second match','website-fixture@example.com');
  PERFORM set_config('role','authenticated',true);
  BEGIN PERFORM public.convert_website_lead(l2); RAISE EXCEPTION 'Ambiguous conversion guessed'; EXCEPTION WHEN raise_exception THEN IF SQLERRM='Ambiguous conversion guessed' THEN RAISE; END IF; END;
  BEGIN PERFORM public.convert_website_lead(l2,foreign_c); RAISE EXCEPTION 'Foreign selection accepted'; EXCEPTION WHEN raise_exception THEN IF SQLERRM='Foreign selection accepted' THEN RAISE; END IF; END;
  IF public.convert_website_lead(l2,c2)<>c2 THEN RAISE EXCEPTION 'Manual match selection failed'; END IF;
  PERFORM set_config('role','postgres',true);
  l3:=public.receive_website_lead(t,'fictional-new-person',payload||jsonb_build_object('email','new-website-fixture@example.com','phone','+12025550199'));
  PERFORM set_config('role','authenticated',true);
  result:=public.convert_website_lead(l3);
  IF public.convert_website_lead(l3)<>result THEN RAISE EXCEPTION 'New customer duplicated on retry'; END IF;
  PERFORM set_config('role','postgres',true);
  IF NOT EXISTS(SELECT 1 FROM public.clients WHERE id=result AND tenant_id=t AND email='new-website-fixture@example.com' AND phone='+12025550199' AND EXISTS(SELECT 1 FROM public.client_notes cn WHERE cn.client_id=result AND cn.note LIKE '%'||long_notes||'%' AND cn.note LIKE '%2450 sq ft%')) THEN RAISE EXCEPTION 'Conversion information lost'; END IF;
  IF (SELECT count(*) FROM public.notifications WHERE tenant_id=t)<>before_notices THEN RAISE EXCEPTION 'Conversion queued notification'; END IF;
  PERFORM set_config('request.jwt.claims',json_build_object('sub',cleaner_id,'role','authenticated')::text,true); PERFORM set_config('request.jwt.claim.sub',cleaner_id::text,true); PERFORM set_config('role','authenticated',true);
  IF EXISTS(SELECT 1 FROM public.leads WHERE id IN (l,l2,l3)) OR EXISTS(SELECT 1 FROM public.website_lead_matches(l)) THEN RAISE EXCEPTION 'Cleaner read leads'; END IF;
  BEGIN PERFORM public.convert_website_lead(l); RAISE EXCEPTION 'Cleaner converted lead'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.receive_website_lead(t,'forbidden',payload); RAISE EXCEPTION 'Authenticated caller can call public intake directly'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM set_config('role','postgres',true);
  passed:=true; RAISE EXCEPTION USING ERRCODE='Z0001',MESSAGE='rollback fictional fixtures';
 EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL;
 END;
 IF NOT passed THEN RAISE EXCEPTION 'Website lead tests did not finish'; END IF;
END $$;
