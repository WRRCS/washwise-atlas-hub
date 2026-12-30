ALTER TYPE public.lead_status ADD VALUE IF NOT EXISTS 'estimate_sent';
ALTER TYPE public.lead_status ADD VALUE IF NOT EXISTS 'follow_up_needed';
ALTER TYPE public.lead_status ADD VALUE IF NOT EXISTS 'archived';
ALTER TABLE public.leads ADD COLUMN submission_id text, ADD COLUMN city text, ADD COLUMN cleaning_frequency text, ADD COLUMN property_size text, ADD COLUMN requested_service_date text, ADD COLUMN submitted_at timestamptz NOT NULL DEFAULT now();
CREATE UNIQUE INDEX leads_submission_identity ON public.leads(tenant_id,submission_id);
CREATE INDEX leads_website_new ON public.leads(tenant_id,source,status,created_at DESC,id);
DROP POLICY "Employees view assigned leads" ON public.leads;
CREATE FUNCTION public.receive_website_lead(p_tenant uuid,p_submission text,p_data jsonb) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE result uuid;
BEGIN
 IF p_submission IS NULL OR length(btrim(p_submission))=0 OR length(p_submission)>200 THEN RAISE EXCEPTION 'Submission identity required'; END IF;
 INSERT INTO public.leads(tenant_id,submission_id,name,email,phone,source,status,service_interest,notes,city,cleaning_frequency,property_size,requested_service_date,submitted_at,payload)
 VALUES(p_tenant,p_submission,p_data->>'name',p_data->>'email',p_data->>'phone','website','new',p_data->>'service',p_data->>'message',p_data->>'city',p_data->>'frequency',p_data->>'property_size',p_data->>'requested_service_date',coalesce(nullif(p_data->>'submitted_at','')::timestamptz,now()),p_data)
 ON CONFLICT(tenant_id,submission_id) DO NOTHING RETURNING id INTO result;
 IF result IS NULL THEN SELECT id INTO result FROM public.leads WHERE tenant_id=p_tenant AND submission_id=p_submission; END IF;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.receive_website_lead(uuid,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.receive_website_lead(uuid,text,jsonb) TO service_role;
CREATE FUNCTION public.website_lead_matches(p_lead uuid) RETURNS TABLE(id uuid,name text,matched_email boolean,matched_phone boolean) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT c.id,concat_ws(' ',c.first_name,c.last_name),
 coalesce(nullif(lower(btrim(l.email)),'')=lower(btrim(c.email)),false),
 coalesce(nullif(right(regexp_replace(l.phone,'\D','','g'),10),'')=right(regexp_replace(c.phone,'\D','','g'),10),false)
 FROM public.leads l JOIN public.clients c ON c.tenant_id=l.tenant_id
 WHERE l.id=p_lead AND l.tenant_id=public.current_tenant_id() AND public.is_owner_or_manager()
 AND ((nullif(lower(btrim(l.email)),'')=lower(btrim(c.email))) OR (nullif(right(regexp_replace(l.phone,'\D','','g'),10),'')=right(regexp_replace(c.phone,'\D','','g'),10))) ORDER BY c.id;
$$;
REVOKE ALL ON FUNCTION public.website_lead_matches(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.website_lead_matches(uuid) TO authenticated,service_role;
CREATE FUNCTION public.convert_website_lead(p_lead uuid,p_client uuid DEFAULT NULL) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE l public.leads; result uuid; matches uuid[]; label text; detail text;
BEGIN
 IF NOT public.is_owner_or_manager() OR public.current_tenant_id() IS NULL THEN RAISE EXCEPTION 'Administrator access required' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(public.current_tenant_id()::text,71));
 SELECT * INTO l FROM public.leads WHERE id=p_lead AND tenant_id=public.current_tenant_id() FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Lead not found'; END IF;
 IF l.client_id IS NOT NULL THEN RETURN l.client_id; END IF;
 SELECT array_agg(m.id) INTO matches FROM public.website_lead_matches(p_lead) m;
 IF p_client IS NOT NULL THEN
  IF NOT (p_client=ANY(coalesce(matches,ARRAY[]::uuid[]))) THEN RAISE EXCEPTION 'Choose a matching customer from this business'; END IF;
  result:=p_client;
 ELSIF coalesce(cardinality(matches),0)=1 THEN result:=matches[1];
 ELSIF coalesce(cardinality(matches),0)>1 THEN RAISE EXCEPTION 'Multiple potential customers: select the correct match before converting';
 ELSE
  label:=btrim(coalesce(l.name,l.payload->>'name','Unknown'));
  detail:=concat_ws(E'\n',l.notes,'Service: '||l.service_interest,'City: '||l.city,'Frequency: '||l.cleaning_frequency,'Property size: '||l.property_size,'Requested date: '||l.requested_service_date);
  INSERT INTO public.clients(tenant_id,first_name,last_name,email,phone,notes,lead_source,service_address) VALUES(l.tenant_id,split_part(label,' ',1),nullif(substr(label,length(split_part(label,' ',1))+2),''),l.email,l.phone,detail,l.source,l.payload->>'address') RETURNING id INTO result;
 END IF;
 UPDATE public.leads SET client_id=result,status='won' WHERE id=l.id;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.convert_website_lead(uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.convert_website_lead(uuid,uuid) TO authenticated;