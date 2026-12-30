CREATE OR REPLACE FUNCTION public.convert_website_lead(p_lead uuid,p_client uuid DEFAULT NULL) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE l public.leads; result uuid; matches uuid[]; label text; detail text;
BEGIN
 IF NOT public.is_owner_or_manager() OR public.current_tenant_id() IS NULL THEN RAISE EXCEPTION 'Administrator access required' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(public.current_tenant_id()::text,71));
 SELECT * INTO l FROM public.leads WHERE id=p_lead AND tenant_id=public.current_tenant_id() FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Lead not found'; END IF;
 IF l.client_id IS NOT NULL THEN
  IF NOT EXISTS(SELECT 1 FROM public.clients WHERE id=l.client_id AND tenant_id=l.tenant_id) THEN RAISE EXCEPTION 'Linked customer is not in this business'; END IF;
  UPDATE public.leads SET status='won' WHERE id=l.id AND status<>'won'; RETURN l.client_id;
 END IF;
 SELECT array_agg(m.id) INTO matches FROM public.website_lead_matches(p_lead) m;
 IF p_client IS NOT NULL THEN
  IF NOT (p_client=ANY(coalesce(matches,ARRAY[]::uuid[]))) THEN RAISE EXCEPTION 'Choose a matching customer from this business'; END IF;
  result:=p_client;
 ELSIF coalesce(cardinality(matches),0)=1 THEN result:=matches[1];
 ELSIF coalesce(cardinality(matches),0)>1 THEN RAISE EXCEPTION 'Multiple potential customers: select the correct match before converting';
 ELSE
  label:=btrim(coalesce(l.name,l.payload->>'name','Unknown'));
  detail:=concat_ws(E'\n',l.notes,'Service: '||l.service_interest,'City: '||l.city,'Frequency: '||l.cleaning_frequency,'Property size: '||l.property_size,'Requested date: '||l.requested_service_date,'Submitted: '||l.submitted_at::text,'Source: '||l.source);
  INSERT INTO public.clients(tenant_id,first_name,last_name,email,phone,lead_source,service_address) VALUES(l.tenant_id,split_part(label,' ',1),nullif(substr(label,length(split_part(label,' ',1))+2),''),l.email,l.phone,l.source,l.payload->>'address') RETURNING id INTO result;
  INSERT INTO public.client_notes(tenant_id,client_id,note,created_by,visibility) VALUES(l.tenant_id,result,detail,auth.uid(),'management');
 END IF;
 UPDATE public.leads SET client_id=result,status='won' WHERE id=l.id;
 RETURN result;
END $$;