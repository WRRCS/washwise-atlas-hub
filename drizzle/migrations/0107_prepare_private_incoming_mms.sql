CREATE TABLE public.sms_incoming_config (
 tenant_id uuid PRIMARY KEY REFERENCES public.tenants(id),
 account_sid text NOT NULL CHECK (account_sid ~ '^AC[0-9a-fA-F]{32}$'),
 phone_number text NOT NULL CHECK (phone_number ~ '^\+[0-9]{7,15}$'),
 auth_token_secret_name text NOT NULL CHECK (auth_token_secret_name ~ '^[A-Z][A-Z0-9_]*$'),
 connector_secret_name text NOT NULL CHECK (connector_secret_name ~ '^[A-Z][A-Z0-9_]*$'),
 enabled boolean NOT NULL DEFAULT false
);
GRANT ALL ON public.sms_incoming_config TO service_role;
ALTER TABLE public.sms_incoming_config ENABLE ROW LEVEL SECURITY;
CREATE TABLE public.sms_incoming_receipts (
 tenant_id uuid NOT NULL REFERENCES public.tenants(id),
 twilio_sid text NOT NULL,
 message_id uuid NOT NULL REFERENCES public.sms_messages(id) ON DELETE CASCADE,
 sender_kind text NOT NULL CHECK (sender_kind IN ('client','employee','unknown','ambiguous')),
 employee_id uuid,
 media_count integer NOT NULL CHECK (media_count BETWEEN 0 AND 10),
 complete boolean NOT NULL DEFAULT false,
 notification_status text NOT NULL DEFAULT 'held' CHECK (notification_status = 'held'),
 PRIMARY KEY (tenant_id, twilio_sid), UNIQUE(message_id)
);
GRANT SELECT ON public.sms_incoming_receipts TO authenticated;
GRANT ALL ON public.sms_incoming_receipts TO service_role;
ALTER TABLE public.sms_incoming_receipts ENABLE ROW LEVEL SECURITY;
CREATE POLICY sms_receipts_read ON public.sms_incoming_receipts FOR SELECT TO authenticated USING (tenant_id = public.current_tenant_id() AND public.is_owner_or_manager());
CREATE TABLE public.sms_attachments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL REFERENCES public.tenants(id),
 message_id uuid NOT NULL REFERENCES public.sms_messages(id) ON DELETE CASCADE,
 media_index integer NOT NULL CHECK(media_index BETWEEN 0 AND 9),
 content_type text NOT NULL,
 storage_path text,
 status text NOT NULL CHECK(status IN ('saved','unsupported','failed')),
 UNIQUE(message_id,media_index),
 FOREIGN KEY (message_id) REFERENCES public.sms_incoming_receipts(message_id) ON DELETE CASCADE
);
CREATE INDEX sms_attachments_tenant_idx ON public.sms_attachments(tenant_id);
GRANT SELECT ON public.sms_attachments TO authenticated;
GRANT ALL ON public.sms_attachments TO service_role;
ALTER TABLE public.sms_attachments ENABLE ROW LEVEL SECURITY;
CREATE POLICY sms_attachments_read ON public.sms_attachments FOR SELECT TO authenticated USING (tenant_id = public.current_tenant_id() AND public.is_owner_or_manager() AND EXISTS (SELECT 1 FROM public.sms_messages m WHERE m.id=message_id AND m.tenant_id=sms_attachments.tenant_id));
CREATE POLICY sms_private_media_read ON storage.objects FOR SELECT TO authenticated USING (bucket_id='sms-attachments' AND (storage.foldername(name))[1]=public.current_tenant_id()::text AND public.is_owner_or_manager() AND EXISTS (SELECT 1 FROM public.sms_attachments a WHERE a.storage_path=objects.name AND a.tenant_id=public.current_tenant_id() AND a.status='saved'));
CREATE FUNCTION public.receive_sms_once(_tenant uuid, _sid text, _from text, _to text, _body text, _media_count integer) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE _id uuid; _client uuid; _employee uuid; _clients integer; _employees integer; _kind text;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended(_tenant::text || ':' || _sid,0));
 SELECT message_id INTO _id FROM public.sms_incoming_receipts WHERE tenant_id=_tenant AND twilio_sid=_sid;
 IF _id IS NOT NULL THEN RETURN _id; END IF;
 SELECT count(*), (array_agg(id))[1] INTO _clients,_client FROM public.clients WHERE tenant_id=_tenant AND (CASE WHEN length(regexp_replace(phone,'\D','','g'))=10 THEN '+1'||regexp_replace(phone,'\D','','g') ELSE '+'||regexp_replace(phone,'\D','','g') END)=_from;
 SELECT count(*), (array_agg(p.id))[1] INTO _employees,_employee FROM public.profiles p WHERE p.tenant_id=_tenant AND p.is_active AND (CASE WHEN length(regexp_replace(p.phone,'\D','','g'))=10 THEN '+1'||regexp_replace(p.phone,'\D','','g') ELSE '+'||regexp_replace(p.phone,'\D','','g') END)=_from AND EXISTS(SELECT 1 FROM public.user_roles r WHERE r.user_id=p.id AND r.role='employee');
 _kind := CASE WHEN _clients+_employees=0 THEN 'unknown' WHEN _clients+_employees>1 THEN 'ambiguous' WHEN _clients=1 THEN 'client' ELSE 'employee' END;
 IF _kind<>'client' THEN _client:=NULL; END IF;
 IF _kind<>'employee' THEN _employee:=NULL; END IF;
 SELECT id INTO _id FROM public.sms_messages WHERE tenant_id=_tenant AND twilio_sid=_sid AND direction='inbound' ORDER BY created_at,id LIMIT 1;
 IF _id IS NULL THEN
 INSERT INTO public.sms_messages(tenant_id,client_id,direction,from_number,to_number,body,status,twilio_sid) VALUES (_tenant,_client,'inbound',_from,_to,_body,'received',_sid) RETURNING id INTO _id;
 END IF;
 INSERT INTO public.sms_incoming_receipts(tenant_id,twilio_sid,message_id,sender_kind,employee_id,media_count) VALUES(_tenant,_sid,_id,_kind,_employee,_media_count);
 RETURN _id;
END $$;
REVOKE ALL ON FUNCTION public.receive_sms_once(uuid,text,text,text,text,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.receive_sms_once(uuid,text,text,text,text,integer) TO service_role;