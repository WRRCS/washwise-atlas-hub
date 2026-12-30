-- Fictional Practice-business fixtures only. Nested transaction is always rolled back.
DO $$
DECLARE
 t uuid := '583cf71d-e54c-458e-b735-4440a0e7eaf5'; t2 uuid := gen_random_uuid();
 owner_id uuid := 'f87e0afb-c799-473c-8dd9-121c5fa537dd'; cleaner_id uuid := '828b6265-ee71-472e-a456-827b6a16f3a4';
 m uuid := gen_random_uuid(); refused boolean; passed boolean := false;
BEGIN
 BEGIN
  IF EXISTS (SELECT 1 FROM public.sms_outgoing_settings WHERE mms_enabled) THEN RAISE EXCEPTION 'A business already has picture messaging on'; END IF;
  INSERT INTO public.tenants(id,name,slug) VALUES(t2,'Fictional MMS isolation','mms-fixture-'||t2);
  INSERT INTO public.sms_messages(id,tenant_id,direction,from_number,to_number,body,status) VALUES(m,t,'outbound','+12025550100','+12025550101','Fictional','failed');
  -- off: even privileged code cannot attach a picture to an outgoing message
  refused := false;
  BEGIN INSERT INTO public.sms_outgoing_attachments(tenant_id,message_id,media_index,content_type,storage_path,byte_size) VALUES(t,m,0,'image/jpeg',t||'/out/'||gen_random_uuid()||'/0.jpg',1000);
  EXCEPTION WHEN insufficient_privilege THEN refused := true; END;
  IF NOT refused THEN RAISE EXCEPTION 'Picture attached while off'; END IF;
  -- a cleaner cannot change or see the setting
  PERFORM set_config('request.jwt.claims',json_build_object('sub',cleaner_id,'role','authenticated')::text,true);
  PERFORM set_config('request.jwt.claim.sub',cleaner_id::text,true); PERFORM set_config('role','authenticated',true);
  refused := false;
  BEGIN PERFORM public.set_outgoing_mms_enabled(true,true); EXCEPTION WHEN insufficient_privilege THEN refused := true; END;
  IF NOT refused THEN RAISE EXCEPTION 'Cleaner enabled picture messaging'; END IF;
  -- an owner cannot edit the setting directly, and must confirm campaign coverage
  PERFORM set_config('role','postgres',true);
  PERFORM set_config('request.jwt.claims',json_build_object('sub',owner_id,'role','authenticated')::text,true);
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true); PERFORM set_config('role','authenticated',true);
  refused := false;
  BEGIN INSERT INTO public.sms_outgoing_settings(tenant_id,mms_enabled) VALUES(t,true); EXCEPTION WHEN insufficient_privilege THEN refused := true; END;
  IF NOT refused THEN RAISE EXCEPTION 'Setting written directly'; END IF;
  refused := false;
  BEGIN PERFORM public.set_outgoing_mms_enabled(true,false); EXCEPTION WHEN invalid_parameter_value THEN refused := true; END;
  IF NOT refused THEN RAISE EXCEPTION 'Enabled without campaign confirmation'; END IF;
  IF NOT public.set_outgoing_mms_enabled(true,true) THEN RAISE EXCEPTION 'Owner could not enable'; END IF;
  PERFORM public.set_outgoing_mms_enabled(true,true);
  IF (SELECT count(*) FROM public.sms_outgoing_setting_events WHERE tenant_id=t AND enabled AND campaign_confirmed AND changed_by=owner_id)<>1 THEN RAISE EXCEPTION 'Enable not recorded exactly once'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.sms_outgoing_settings WHERE tenant_id=t AND mms_enabled AND mms_changed_by=owner_id AND mms_changed_at IS NOT NULL) THEN RAISE EXCEPTION 'Who/when missing'; END IF;
  PERFORM set_config('role','postgres',true);
  -- on for this business only
  INSERT INTO public.sms_outgoing_attachments(tenant_id,message_id,media_index,content_type,storage_path,byte_size) VALUES(t,m,0,'image/jpeg',t||'/out/'||gen_random_uuid()||'/0.jpg',1000);
  IF EXISTS (SELECT 1 FROM public.sms_outgoing_settings WHERE tenant_id<>t AND mms_enabled) THEN RAISE EXCEPTION 'Another business was enabled'; END IF;
  -- off again is recorded and blocks again
  PERFORM set_config('role','authenticated',true);
  PERFORM public.set_outgoing_mms_enabled(false,false);
  PERFORM set_config('role','postgres',true);
  IF (SELECT count(*) FROM public.sms_outgoing_setting_events WHERE tenant_id=t)<>2 THEN RAISE EXCEPTION 'Disable not recorded'; END IF;
  refused := false;
  BEGIN INSERT INTO public.sms_outgoing_attachments(tenant_id,message_id,media_index,content_type,storage_path,byte_size) VALUES(t,m,1,'image/jpeg',t||'/out/'||gen_random_uuid()||'/1.jpg',1000);
  EXCEPTION WHEN insufficient_privilege THEN refused := true; END;
  IF NOT refused THEN RAISE EXCEPTION 'Picture attached after switching off'; END IF;
  passed := true;
  RAISE EXCEPTION 'rollback fixtures';
 EXCEPTION WHEN OTHERS THEN
  PERFORM set_config('role','postgres',true);
  IF NOT passed THEN RAISE; END IF;
 END;
END $$;
