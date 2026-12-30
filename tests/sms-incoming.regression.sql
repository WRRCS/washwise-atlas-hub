-- Fictional Practice-business fixtures only; every inserted row is rolled back.
-- No auth-user changes, storage uploads or outbound notification calls.
DO $$
DECLARE
 t uuid := '583cf71d-e54c-458e-b735-4440a0e7eaf5';
 t2 uuid := gen_random_uuid();
 owner_id uuid := 'f87e0afb-c799-473c-8dd9-121c5fa537dd';
 cleaner_id uuid := '828b6265-ee71-472e-a456-827b6a16f3a4';
 c uuid:=gen_random_uuid(); c2 uuid:=gen_random_uuid();
 m uuid; again uuid; foreign_m uuid; a uuid:=gen_random_uuid(); passed boolean:=false;
BEGIN
 BEGIN
  INSERT INTO public.tenants(id,name,slug) VALUES(t2,'Fictional MMS isolation fixture','mms-fixture-'||t2);
  INSERT INTO public.clients(id,tenant_id,first_name,phone) VALUES(c,t,'Fictional MMS contact','(202) 555-0181');
  m:=public.receive_sms_once(t,'MM'||repeat('a',32),'+12025550181','+12025550180','Fictional SMS',1);
  again:=public.receive_sms_once(t,'MM'||repeat('a',32),'+12025550181','+12025550180','Retry',1);
  IF m<>again OR (SELECT count(*) FROM public.sms_messages WHERE tenant_id=t AND twilio_sid='MM'||repeat('a',32))<>1 THEN RAISE EXCEPTION 'Retry duplicated a message'; END IF;
  IF (SELECT client_id FROM public.sms_messages WHERE id=m) IS DISTINCT FROM c THEN RAISE EXCEPTION 'Unique client was not matched'; END IF;
  IF (SELECT sender_kind FROM public.sms_incoming_receipts WHERE message_id=m)<>'client' THEN RAISE EXCEPTION 'Client label incorrect'; END IF;
  IF (SELECT notification_status FROM public.sms_incoming_receipts WHERE message_id=m)<>'held' THEN RAISE EXCEPTION 'Notification not held'; END IF;
  INSERT INTO public.sms_attachments(id,tenant_id,message_id,media_index,content_type,status,storage_path) VALUES(a,t,m,0,'image/png','saved',t::text||'/'||m::text||'/0');
  INSERT INTO public.clients(id,tenant_id,first_name,phone) VALUES(c2,t,'Fictional shared contact','+12025550181');
  again:=public.receive_sms_once(t,'MM'||repeat('b',32),'+12025550181','+12025550180','Ambiguous',0);
  IF (SELECT client_id FROM public.sms_messages WHERE id=again) IS NOT NULL OR (SELECT sender_kind FROM public.sms_incoming_receipts WHERE message_id=again)<>'ambiguous' THEN RAISE EXCEPTION 'Shared number guessed a client'; END IF;
  again:=public.receive_sms_once(t,'MM'||repeat('c',32),'+12025550189','+12025550180','Unknown',0);
  IF (SELECT sender_kind FROM public.sms_incoming_receipts WHERE message_id=again)<>'unknown' THEN RAISE EXCEPTION 'Unknown number not separated'; END IF;
  again:=public.receive_sms_once(t,'MM'||repeat('d',32),'+13605550141','+12025550180','Fictional employee',0);
  IF (SELECT sender_kind FROM public.sms_incoming_receipts WHERE message_id=again)<>'employee' OR (SELECT employee_id FROM public.sms_incoming_receipts WHERE message_id=again) IS DISTINCT FROM cleaner_id THEN RAISE EXCEPTION 'Employee number incorrectly associated'; END IF;
  INSERT INTO public.clients(tenant_id,first_name,phone) VALUES(t,'Fictional employee overlap','(360) 555-0141');
  again:=public.receive_sms_once(t,'MM'||repeat('e',32),'+13605550141','+12025550180','Employee/client ambiguity',0);
  IF (SELECT sender_kind FROM public.sms_incoming_receipts WHERE message_id=again)<>'ambiguous' OR (SELECT employee_id FROM public.sms_incoming_receipts WHERE message_id=again) IS NOT NULL THEN RAISE EXCEPTION 'Employee/client overlap guessed identity'; END IF;
  foreign_m:=public.receive_sms_once(t2,'MM'||repeat('a',32),'+12025550181','+12025550182','Other business',0);
  IF foreign_m=m OR (SELECT client_id FROM public.sms_messages WHERE id=foreign_m) IS NOT NULL THEN RAISE EXCEPTION 'Cross-business client or receipt leak'; END IF;
  BEGIN
   INSERT INTO public.sms_attachments(tenant_id,message_id,media_index,content_type,status) VALUES(t2,m,1,'image/png','failed');
   RAISE EXCEPTION 'Cross-business attachment accepted';
  EXCEPTION WHEN foreign_key_violation THEN NULL; END;
  INSERT INTO public.sms_incoming_config(tenant_id,account_sid,phone_number,auth_token_secret_name,connector_secret_name) VALUES(t2,'AC'||repeat('f',32),'+12025550182','FICTIONAL_TOKEN','FICTIONAL_CONNECTOR');
  IF (SELECT enabled FROM public.sms_incoming_config WHERE tenant_id=t2) THEN RAISE EXCEPTION 'Incoming enabled by default'; END IF;
  PERFORM set_config('request.jwt.claims',json_build_object('sub',owner_id,'role','authenticated')::text,true);
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  PERFORM set_config('role','authenticated',true);
  IF (SELECT count(*) FROM public.sms_attachments WHERE id=a)<>1 THEN RAISE EXCEPTION 'Owner cannot read own attachment'; END IF;
  IF EXISTS(SELECT 1 FROM public.sms_incoming_receipts WHERE message_id=foreign_m) THEN RAISE EXCEPTION 'Owner can read other business'; END IF;
  PERFORM set_config('role','postgres',true);
  PERFORM set_config('request.jwt.claims',json_build_object('sub',cleaner_id,'role','authenticated')::text,true);
  PERFORM set_config('request.jwt.claim.sub',cleaner_id::text,true);
  PERFORM set_config('role','authenticated',true);
  IF EXISTS(SELECT 1 FROM public.sms_attachments WHERE id=a) OR EXISTS(SELECT 1 FROM public.sms_incoming_receipts WHERE message_id=m) THEN RAISE EXCEPTION 'Cleaner read business texts'; END IF;
  BEGIN
   PERFORM public.receive_sms_once(t,'MM'||repeat('9',32),'+12025550189','+12025550180','Forbidden',0);
   RAISE EXCEPTION 'Authenticated caller can write inbound message';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM set_config('role','postgres',true);
  passed:=true;
  RAISE EXCEPTION USING ERRCODE='ZM001',MESSAGE='rollback MMS fixtures';
 EXCEPTION WHEN SQLSTATE 'ZM001' THEN NULL;
 END;
 IF NOT passed THEN RAISE EXCEPTION 'MMS regression incomplete'; END IF;
 IF EXISTS(SELECT 1 FROM public.tenants WHERE id=t2) OR EXISTS(SELECT 1 FROM public.clients WHERE id IN(c,c2)) OR EXISTS(SELECT 1 FROM public.sms_messages WHERE id=m) THEN RAISE EXCEPTION 'MMS fixtures persisted'; END IF;
END $$;
