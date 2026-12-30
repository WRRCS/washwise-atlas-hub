ALTER TABLE public.website_ack_settings
  ADD COLUMN max_per_address_per_day integer NOT NULL DEFAULT 2,
  ADD COLUMN max_per_day integer NOT NULL DEFAULT 50;
CREATE INDEX leads_ack_claimed_idx ON public.leads (tenant_id, ack_claimed_at) WHERE ack_claimed_at IS NOT NULL;

CREATE OR REPLACE FUNCTION public.receive_website_lead_with_ack(p_tenant uuid, p_submission text, p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE result uuid; v_status text; v_error text; v_email text := lower(btrim(coalesce(p_data->>'email', '')));
  v_on boolean := false; v_addr integer; v_day integer;
BEGIN
  IF p_submission IS NULL OR length(btrim(p_submission)) = 0 OR length(p_submission) > 200 THEN RAISE EXCEPTION 'Submission identity required'; END IF;
  INSERT INTO public.leads(tenant_id,submission_id,name,email,phone,source,status,service_interest,notes,city,cleaning_frequency,property_size,requested_service_date,submitted_at,payload)
  VALUES(p_tenant,p_submission,p_data->>'name',p_data->>'email',p_data->>'phone','website','new',p_data->>'service',p_data->>'message',p_data->>'city',p_data->>'frequency',p_data->>'property_size',p_data->>'requested_service_date',coalesce(nullif(p_data->>'submitted_at','')::timestamptz,now()),p_data)
  ON CONFLICT(tenant_id,submission_id) DO NOTHING RETURNING id INTO result;
  IF result IS NULL THEN
    SELECT id INTO result FROM public.leads WHERE tenant_id = p_tenant AND submission_id = p_submission;
    RETURN jsonb_build_object('lead_id', result, 'is_new', false, 'send', false);
  END IF;
  SELECT s.enabled, s.max_per_address_per_day, s.max_per_day INTO v_on, v_addr, v_day FROM public.website_ack_settings s WHERE s.tenant_id = p_tenant;
  IF EXISTS (SELECT 1 FROM public.tenants t WHERE t.id = p_tenant AND t.is_practice) OR coalesce(v_on, false) IS NOT TRUE THEN
    v_status := 'disabled';
  ELSIF v_email = '' OR length(v_email) > 254 OR v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' THEN
    v_status := 'no_email';
  ELSE
    -- One decision at a time per business, so simultaneous requests cannot slip past a limit together.
    PERFORM pg_advisory_xact_lock(hashtextextended(p_tenant::text, 72));
    IF (SELECT count(*) FROM public.leads l WHERE l.tenant_id = p_tenant AND l.ack_claimed_at > now() - interval '24 hours') >= v_day THEN
      v_status := 'failed'; v_error := 'This business''s daily acknowledgment limit was reached. Nothing was sent.';
    ELSIF (SELECT count(*) FROM public.leads l WHERE l.tenant_id = p_tenant AND l.ack_claimed_at > now() - interval '24 hours' AND lower(btrim(l.email)) = v_email) >= v_addr THEN
      v_status := 'failed'; v_error := 'This email address already received the daily limit of acknowledgments. Nothing was sent.';
    ELSE
      v_status := 'pending';
    END IF;
  END IF;
  UPDATE public.leads SET ack_status = v_status, ack_status_at = now(), ack_error = v_error,
    ack_claimed_at = CASE WHEN v_status = 'pending' THEN now() END,
    ack_attempts = CASE WHEN v_status = 'pending' THEN 1 ELSE 0 END
  WHERE id = result;
  IF v_status <> 'pending' THEN RETURN jsonb_build_object('lead_id', result, 'is_new', true, 'send', false); END IF;
  RETURN public.website_ack_payload(result) || jsonb_build_object('is_new', true, 'send', true);
END $$;