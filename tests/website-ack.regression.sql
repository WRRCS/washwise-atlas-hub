-- Fictional fixtures only. Everything runs in a nested transaction that is always rolled back; no email is involved.
DO $$
DECLARE
 t uuid := '583cf71d-e54c-458e-b735-4440a0e7eaf5'; t2 uuid := gen_random_uuid();
 owner_id uuid := 'f87e0afb-c799-473c-8dd9-121c5fa537dd'; cleaner_id uuid := '828b6265-ee71-472e-a456-827b6a16f3a4';
 r jsonb; r2 jsonb; l1 uuid; l2 uuid; l3 uuid; manual uuid; foreign_l uuid; k text; before_notices bigint; before_clients bigint; passed boolean := false; refused boolean;
 p jsonb := jsonb_build_object('name','Fictional Ack Person','email','  ACK-Fixture@Example.com ','message',E'Line one\nLine two <b>bold</b>','city','Fictional City');
BEGIN
 BEGIN
  SELECT count(*) INTO before_notices FROM public.notifications; SELECT count(*) INTO before_clients FROM public.clients;
  INSERT INTO public.tenants(id,name,slug) VALUES(t2,'Fictional ack isolation','ack-fixture-'||t2);
  INSERT INTO public.website_ack_settings(tenant_id,enabled) VALUES(t,true) ON CONFLICT(tenant_id) DO UPDATE SET enabled=true;
  -- Practice business: never acknowledged even with a saved "on", and cannot be switched on by its owner
  r := public.receive_website_lead_with_ack(t,'ack-practice',p);
  IF (r->>'send')::boolean OR (SELECT ack_status FROM public.leads WHERE id=(r->>'lead_id')::uuid)<>'disabled' THEN RAISE EXCEPTION 'Practice business was acknowledged'; END IF;
  UPDATE public.website_ack_settings SET enabled=false WHERE tenant_id=t;
  PERFORM set_config('request.jwt.claims',json_build_object('sub',owner_id,'role','authenticated')::text,true);
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true); PERFORM set_config('role','authenticated',true);
  refused:=false; BEGIN PERFORM public.save_website_ack_settings(true,true); EXCEPTION WHEN invalid_parameter_value THEN refused:=true; END;
  IF NOT refused THEN RAISE EXCEPTION 'Practice business switched on'; END IF;
  PERFORM set_config('role','postgres',true);
  UPDATE public.tenants SET is_practice=false WHERE id=t;
  -- Off by default: lead saved, marked Disabled, nothing due
  r := public.receive_website_lead_with_ack(t,'ack-off',p);
  IF (r->>'send')::boolean OR NOT (r->>'is_new')::boolean OR (SELECT ack_status FROM public.leads WHERE id=(r->>'lead_id')::uuid)<>'disabled' THEN RAISE EXCEPTION 'Off switch did not hold'; END IF;
  -- Switch: cleaner refused, owner needs the approval tick, who/when recorded
  PERFORM set_config('request.jwt.claims',json_build_object('sub',cleaner_id,'role','authenticated')::text,true); PERFORM set_config('request.jwt.claim.sub',cleaner_id::text,true); PERFORM set_config('role','authenticated',true);
  refused:=false; BEGIN PERFORM public.save_website_ack_settings(true,true); EXCEPTION WHEN insufficient_privilege THEN refused:=true; END;
  IF NOT refused THEN RAISE EXCEPTION 'Cleaner changed the switch'; END IF;
  IF EXISTS(SELECT 1 FROM public.website_ack_settings) THEN RAISE EXCEPTION 'Cleaner read settings'; END IF;
  PERFORM set_config('request.jwt.claims',json_build_object('sub',owner_id,'role','authenticated')::text,true); PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  refused:=false; BEGIN PERFORM public.save_website_ack_settings(true,false); EXCEPTION WHEN invalid_parameter_value THEN refused:=true; END;
  IF NOT refused THEN RAISE EXCEPTION 'Enabled without approval'; END IF;
  refused:=false; BEGIN PERFORM public.save_website_ack_settings(NULL,false,'{"reply_to":"not-an-address"}'); EXCEPTION WHEN invalid_parameter_value THEN refused:=true; END;
  IF NOT refused THEN RAISE EXCEPTION 'Bad reply address accepted'; END IF;
  IF NOT public.save_website_ack_settings(true,true,'{"business_name":"Fictional Co","reply_to":"Office@Example.com","sign_off":"The Team"}') THEN RAISE EXCEPTION 'Enable failed'; END IF;
  refused:=false; BEGIN PERFORM public.receive_website_lead_with_ack(t,'forbidden',p); EXCEPTION WHEN insufficient_privilege THEN refused:=true; END;
  IF NOT refused THEN RAISE EXCEPTION 'Signed-in caller reached intake'; END IF;
  refused:=false; BEGIN PERFORM public.finish_website_ack(gen_random_uuid(),'sent'); EXCEPTION WHEN insufficient_privilege THEN refused:=true; END;
  IF NOT refused THEN RAISE EXCEPTION 'Signed-in caller can mark outcomes'; END IF;
  PERFORM set_config('role','postgres',true);
  IF NOT EXISTS(SELECT 1 FROM public.website_ack_settings WHERE tenant_id=t AND enabled AND changed_by=owner_id AND changed_at IS NOT NULL AND reply_to='office@example.com')
     OR EXISTS(SELECT 1 FROM public.website_ack_settings WHERE tenant_id<>t AND enabled) THEN RAISE EXCEPTION 'Who/when missing or another business enabled'; END IF;
  -- New lead: due exactly once; a repeat of the same submission is never due
  r := public.receive_website_lead_with_ack(t,'ack-1',p); l1 := (r->>'lead_id')::uuid;
  r2 := public.receive_website_lead_with_ack(t,'ack-1',p);
  IF NOT (r->>'send')::boolean OR (r2->>'send')::boolean OR (r2->>'is_new')::boolean OR (r2->>'lead_id')::uuid<>l1 THEN RAISE EXCEPTION 'Duplicate delivery would email twice'; END IF;
  IF r->>'to'<>'ack-fixture@example.com' OR r->>'reply_to'<>'office@example.com' OR r->>'from_name'<>'Fictional Co' OR r->'data'->>'notes'<>E'Line one\nLine two <b>bold</b>' OR r->>'key'<>'estimate-ack-'||l1||'-0' THEN RAISE EXCEPTION 'Payload wrong: %', r; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.leads WHERE id=l1 AND ack_status='pending' AND ack_attempts=1 AND ack_claimed_at IS NOT NULL) THEN RAISE EXCEPTION 'Pending not recorded'; END IF;
  IF NOT public.finish_website_ack(l1,'sent') THEN RAISE EXCEPTION 'Sent not recorded'; END IF;
  IF public.finish_website_ack(l1,'failed','late') THEN RAISE EXCEPTION 'Finished outcome rewritten'; END IF;
  IF (SELECT ack_status FROM public.leads WHERE id=l1)<>'sent' THEN RAISE EXCEPTION 'Sent status lost'; END IF;
  -- No address
  r := public.receive_website_lead_with_ack(t,'ack-noemail',p||'{"email":""}');
  IF (r->>'send')::boolean OR (SELECT ack_status FROM public.leads WHERE id=(r->>'lead_id')::uuid)<>'no_email' THEN RAISE EXCEPTION 'No Email not recorded'; END IF;
  -- Per-address daily cap of 2: third request is saved, marked Failed, not due
  r := public.receive_website_lead_with_ack(t,'ack-2',p); l2 := (r->>'lead_id')::uuid;
  IF NOT (r->>'send')::boolean THEN RAISE EXCEPTION 'Second request from same person suppressed'; END IF;
  r := public.receive_website_lead_with_ack(t,'ack-3',p); l3 := (r->>'lead_id')::uuid;
  IF (r->>'send')::boolean OR NOT EXISTS(SELECT 1 FROM public.leads WHERE id=l3 AND ack_status='failed' AND ack_error LIKE '%email address%' AND ack_claimed_at IS NULL) THEN RAISE EXCEPTION 'Per-address cap missed'; END IF;
  -- Business daily cap
  UPDATE public.website_ack_settings SET max_per_day=2 WHERE tenant_id=t;
  r := public.receive_website_lead_with_ack(t,'ack-4',p||'{"email":"other-ack@example.com"}');
  IF (r->>'send')::boolean OR NOT EXISTS(SELECT 1 FROM public.leads WHERE id=(r->>'lead_id')::uuid AND ack_status='failed' AND ack_error LIKE '%daily acknowledgment limit%') THEN RAISE EXCEPTION 'Business cap missed'; END IF;
  -- Another business and the earlier intake routine are untouched by this business's switch
  r := public.receive_website_lead_with_ack(t2,'ack-1',p); foreign_l := (r->>'lead_id')::uuid;
  IF (r->>'send')::boolean OR foreign_l=l1 THEN RAISE EXCEPTION 'Approval leaked to another business'; END IF;
  manual := public.receive_website_lead(t,'ack-legacy',p);
  IF (SELECT ack_status FROM public.leads WHERE id=manual) IS NOT NULL THEN RAISE EXCEPTION 'Earlier routine marked an acknowledgment'; END IF;
  -- Retry
  PERFORM public.finish_website_ack(l2,'failed','Fictional refusal');
  PERFORM set_config('role','authenticated',true);
  -- A signed-in owner cannot forge acknowledgment state directly
  UPDATE public.leads SET ack_status='failed', submission_id='forged-change' WHERE id=l1;
  INSERT INTO public.leads(tenant_id,name,email,source,status,submission_id,ack_status) VALUES(t,'Fictional forged','forged@example.com','website','new','forged','failed') RETURNING id INTO l3;
  PERFORM set_config('role','postgres',true);
  IF (SELECT ack_status FROM public.leads WHERE id=l1)<>'sent' OR EXISTS(SELECT 1 FROM public.leads WHERE id=l3 AND (ack_status IS NOT NULL OR submission_id IS NOT NULL)) THEN RAISE EXCEPTION 'Acknowledgment state forged from a session'; END IF;
  PERFORM set_config('role','authenticated',true);
  refused:=false; BEGIN PERFORM public.claim_website_ack_retry(l3); EXCEPTION WHEN invalid_parameter_value THEN refused:=true; END;
  IF NOT refused THEN RAISE EXCEPTION 'Hand-made lead could be emailed'; END IF;
  refused:=false; BEGIN PERFORM public.claim_website_ack_retry(l1); EXCEPTION WHEN invalid_parameter_value THEN refused:=true; END;
  IF NOT refused THEN RAISE EXCEPTION 'Successful send could be repeated'; END IF;
  refused:=false; BEGIN PERFORM public.claim_website_ack_retry(manual); EXCEPTION WHEN invalid_parameter_value THEN refused:=true; END;
  IF NOT refused THEN RAISE EXCEPTION 'Earlier lead could be emailed'; END IF;
  refused:=false; BEGIN PERFORM public.claim_website_ack_retry(foreign_l); EXCEPTION WHEN no_data_found THEN refused:=true; END;
  IF NOT refused THEN RAISE EXCEPTION 'Another business''s lead retried'; END IF;
  r := public.claim_website_ack_retry(l2); k := r->>'key';
  IF k<>'estimate-ack-'||l2||'-1' THEN RAISE EXCEPTION 'Failed send did not get a fresh identity'; END IF;
  refused:=false; BEGIN PERFORM public.claim_website_ack_retry(l2); EXCEPTION WHEN invalid_parameter_value THEN refused:=true; END;
  IF NOT refused THEN RAISE EXCEPTION 'Two retries ran at once'; END IF;
  PERFORM set_config('role','postgres',true); PERFORM public.finish_website_ack(l2,'delivery_unconfirmed','Fictional unknown'); PERFORM set_config('role','authenticated',true);
  r := public.claim_website_ack_retry(l2);
  IF r->>'key'<>k THEN RAISE EXCEPTION 'Unconfirmed send changed identity (could duplicate)'; END IF;
  PERFORM set_config('role','postgres',true);
  IF NOT EXISTS(SELECT 1 FROM public.leads WHERE id=l2 AND ack_status='pending' AND ack_attempts=3) THEN RAISE EXCEPTION 'Attempts not counted'; END IF;
  PERFORM public.finish_website_ack(l2,'failed','Fictional refusal');
  PERFORM set_config('request.jwt.claims',json_build_object('sub',cleaner_id,'role','authenticated')::text,true); PERFORM set_config('request.jwt.claim.sub',cleaner_id::text,true); PERFORM set_config('role','authenticated',true);
  refused:=false; BEGIN PERFORM public.claim_website_ack_retry(l2); EXCEPTION WHEN insufficient_privilege THEN refused:=true; END;
  IF NOT refused THEN RAISE EXCEPTION 'Cleaner retried'; END IF;
  PERFORM set_config('request.jwt.claims',json_build_object('sub',owner_id,'role','authenticated')::text,true); PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  PERFORM set_config('role','postgres',true); UPDATE public.website_ack_settings SET max_per_address_per_day=1 WHERE tenant_id=t; PERFORM set_config('role','authenticated',true);
  refused:=false; BEGIN PERFORM public.claim_website_ack_retry(l2); EXCEPTION WHEN invalid_parameter_value THEN refused:=true; END;
  IF NOT refused THEN RAISE EXCEPTION 'Retry ignored the daily limit'; END IF;
  PERFORM set_config('role','postgres',true); UPDATE public.website_ack_settings SET max_per_address_per_day=2 WHERE tenant_id=t; PERFORM set_config('role','authenticated',true);
  PERFORM public.save_website_ack_settings(false,false);
  refused:=false; BEGIN PERFORM public.claim_website_ack_retry(l2); EXCEPTION WHEN invalid_parameter_value THEN refused:=true; END;
  IF NOT refused THEN RAISE EXCEPTION 'Retry ran while switched off'; END IF;
  PERFORM set_config('role','postgres',true);
  IF (SELECT count(*) FROM public.notifications)<>before_notices OR (SELECT count(*) FROM public.clients)<>before_clients THEN RAISE EXCEPTION 'Notices queued or customers created'; END IF;
  passed := true;
  RAISE EXCEPTION 'rollback fixtures';
 EXCEPTION WHEN OTHERS THEN
  PERFORM set_config('role','postgres',true);
  IF NOT passed THEN RAISE; END IF;
 END;
END $$;
