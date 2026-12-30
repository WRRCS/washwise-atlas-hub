CREATE TABLE public.website_ack_settings (
  tenant_id uuid PRIMARY KEY REFERENCES public.tenants(id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT false,
  business_name text,
  sign_off text,
  reply_to text,
  phone text,
  website text,
  logo_url text,
  accent_color text,
  changed_by uuid,
  changed_at timestamptz
);
GRANT SELECT ON public.website_ack_settings TO authenticated;
GRANT ALL ON public.website_ack_settings TO service_role;
ALTER TABLE public.website_ack_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY website_ack_settings_read ON public.website_ack_settings FOR SELECT TO authenticated
  USING (tenant_id = public.current_tenant_id() AND public.is_owner_or_manager());

INSERT INTO public.website_ack_settings (tenant_id, enabled, business_name, sign_off, reply_to, phone, website, logo_url)
SELECT t.id, false, 'Wash Rinse Repeat Cleaning', E'Leslie & Zoë\nWash Rinse Repeat Cleaning Services', 'info@washrinserepeatcleaning.com',
  '(360) 200-8892', 'washrinserepeatcleaning.com', 'https://wrrcs.com/__l5e/assets-v1/f0983735-728c-4b69-b7fe-797e4b03ed32/wrrc-logo.png'
FROM public.tenants t WHERE t.id = '00000000-0000-0000-0000-000000000001';

ALTER TABLE public.leads
  ADD COLUMN ack_status text,
  ADD COLUMN ack_status_at timestamptz,
  ADD COLUMN ack_claimed_at timestamptz,
  ADD COLUMN ack_attempts integer NOT NULL DEFAULT 0,
  ADD COLUMN ack_key_seq integer NOT NULL DEFAULT 0,
  ADD COLUMN ack_error text;
ALTER TABLE public.leads ADD CONSTRAINT leads_ack_status_check
  CHECK (ack_status IS NULL OR ack_status IN ('pending','sent','failed','delivery_unconfirmed','no_email','disabled'));

-- Everything one acknowledgment needs, read from the lead's own business only.
CREATE FUNCTION public.website_ack_payload(p_lead uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'lead_id', l.id,
    'to', lower(btrim(l.email)),
    'key', 'estimate-ack-' || l.id || '-' || l.ack_key_seq,
    'reply_to', coalesce(nullif(btrim(s.reply_to), ''), nullif(lower(btrim(t.business_email)), '')),
    'from_name', coalesce(nullif(btrim(s.business_name), ''), t.name),
    'data', jsonb_build_object(
      'businessName', coalesce(nullif(btrim(s.business_name), ''), t.name),
      'logoUrl', coalesce(nullif(btrim(s.logo_url), ''), nullif(btrim(t.logo_url), '')),
      'accent', coalesce(nullif(btrim(s.accent_color), ''), nullif(btrim(t.primary_color), '')),
      'signOff', nullif(btrim(s.sign_off), ''),
      'businessPhone', coalesce(nullif(btrim(s.phone), ''), nullif(btrim(t.business_phone), '')),
      'businessWebsite', coalesce(nullif(btrim(s.website), ''), nullif(btrim(t.website), '')),
      'name', l.name, 'email', l.email, 'phone', l.phone, 'city', l.city, 'service', l.service_interest,
      'frequency', l.cleaning_frequency, 'propertySize', l.property_size,
      'requestedDate', l.requested_service_date, 'notes', l.payload->>'message'))
  FROM public.leads l
  JOIN public.tenants t ON t.id = l.tenant_id
  LEFT JOIN public.website_ack_settings s ON s.tenant_id = l.tenant_id
  WHERE l.id = p_lead;
$$;
REVOKE ALL ON FUNCTION public.website_ack_payload(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.website_ack_payload(uuid) TO service_role;

-- Saves a website lead and decides, once and only for the request that created it, whether an acknowledgment is due.
CREATE FUNCTION public.receive_website_lead_with_ack(p_tenant uuid, p_submission text, p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE result uuid; v_status text; v_email text := lower(btrim(coalesce(p_data->>'email', '')));
BEGIN
  IF p_submission IS NULL OR length(btrim(p_submission)) = 0 OR length(p_submission) > 200 THEN RAISE EXCEPTION 'Submission identity required'; END IF;
  INSERT INTO public.leads(tenant_id,submission_id,name,email,phone,source,status,service_interest,notes,city,cleaning_frequency,property_size,requested_service_date,submitted_at,payload)
  VALUES(p_tenant,p_submission,p_data->>'name',p_data->>'email',p_data->>'phone','website','new',p_data->>'service',p_data->>'message',p_data->>'city',p_data->>'frequency',p_data->>'property_size',p_data->>'requested_service_date',coalesce(nullif(p_data->>'submitted_at','')::timestamptz,now()),p_data)
  ON CONFLICT(tenant_id,submission_id) DO NOTHING RETURNING id INTO result;
  IF result IS NULL THEN
    SELECT id INTO result FROM public.leads WHERE tenant_id = p_tenant AND submission_id = p_submission;
    RETURN jsonb_build_object('lead_id', result, 'is_new', false, 'send', false);
  END IF;
  IF EXISTS (SELECT 1 FROM public.tenants t WHERE t.id = p_tenant AND t.is_practice)
     OR NOT EXISTS (SELECT 1 FROM public.website_ack_settings s WHERE s.tenant_id = p_tenant AND s.enabled) THEN
    v_status := 'disabled';
  ELSIF v_email = '' OR length(v_email) > 254 OR v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' THEN
    v_status := 'no_email';
  ELSE
    v_status := 'pending';
  END IF;
  UPDATE public.leads SET ack_status = v_status, ack_status_at = now(),
    ack_claimed_at = CASE WHEN v_status = 'pending' THEN now() END,
    ack_attempts = CASE WHEN v_status = 'pending' THEN 1 ELSE 0 END
  WHERE id = result;
  IF v_status <> 'pending' THEN RETURN jsonb_build_object('lead_id', result, 'is_new', true, 'send', false); END IF;
  RETURN public.website_ack_payload(result) || jsonb_build_object('is_new', true, 'send', true);
END $$;
REVOKE ALL ON FUNCTION public.receive_website_lead_with_ack(uuid,text,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.receive_website_lead_with_ack(uuid,text,jsonb) TO service_role;

-- Records the outcome of the attempt that is in progress; a finished acknowledgment is never rewritten.
CREATE FUNCTION public.finish_website_ack(p_lead uuid, p_status text, p_error text DEFAULT NULL) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n integer;
BEGIN
  IF p_status NOT IN ('sent','failed','delivery_unconfirmed') THEN RAISE EXCEPTION 'Unknown acknowledgment outcome'; END IF;
  UPDATE public.leads SET ack_status = p_status, ack_status_at = now(), ack_error = CASE WHEN p_status = 'sent' THEN NULL ELSE left(p_error, 300) END
  WHERE id = p_lead AND ack_status = 'pending';
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n = 1;
END $$;
REVOKE ALL ON FUNCTION public.finish_website_ack(uuid,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finish_website_ack(uuid,text,text) TO service_role;

-- An owner or manager claims one retry of a failed or unconfirmed acknowledgment in their own business.
CREATE FUNCTION public.claim_website_ack_retry(p_lead uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE l public.leads; v_tenant uuid := public.current_tenant_id(); v_email text;
BEGIN
  IF auth.uid() IS NULL OR v_tenant IS NULL OR NOT coalesce(public.is_owner_or_manager(), false) THEN
    RAISE EXCEPTION 'Only owners and managers can resend an acknowledgment.' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO l FROM public.leads WHERE id = p_lead AND tenant_id = v_tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Lead not found.' USING ERRCODE = 'P0002'; END IF;
  IF l.submission_id IS NULL OR l.ack_status IS NULL THEN RAISE EXCEPTION 'Acknowledgments are only for new website estimate requests.' USING ERRCODE = '22023'; END IF;
  IF NOT (l.ack_status IN ('failed','delivery_unconfirmed') OR (l.ack_status = 'pending' AND l.ack_claimed_at < now() - interval '5 minutes')) THEN
    RAISE EXCEPTION 'This acknowledgment cannot be sent again.' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.tenants t WHERE t.id = v_tenant AND t.is_practice)
     OR NOT EXISTS (SELECT 1 FROM public.website_ack_settings s WHERE s.tenant_id = v_tenant AND s.enabled) THEN
    RAISE EXCEPTION 'Website estimate acknowledgments are switched off.' USING ERRCODE = '22023';
  END IF;
  v_email := lower(btrim(coalesce(l.email, '')));
  IF v_email = '' OR length(v_email) > 254 OR v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' THEN
    RAISE EXCEPTION 'This lead has no valid email address.' USING ERRCODE = '22023';
  END IF;
  -- A definite failure never left, so it gets a fresh send identity; an unconfirmed one reuses its identity so it cannot arrive twice.
  UPDATE public.leads SET ack_status = 'pending', ack_status_at = now(), ack_claimed_at = now(), ack_error = NULL,
    ack_attempts = ack_attempts + 1, ack_key_seq = ack_key_seq + CASE WHEN l.ack_status = 'failed' THEN 1 ELSE 0 END
  WHERE id = l.id;
  RETURN public.website_ack_payload(l.id);
END $$;
REVOKE ALL ON FUNCTION public.claim_website_ack_retry(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_website_ack_retry(uuid) TO authenticated;

CREATE FUNCTION public.save_website_ack_settings(p_enabled boolean DEFAULT NULL, p_confirmed boolean DEFAULT false, p_details jsonb DEFAULT NULL) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_tenant uuid := public.current_tenant_id(); v_user uuid := auth.uid(); v_current boolean; v text;
BEGIN
  IF v_user IS NULL OR v_tenant IS NULL OR NOT coalesce(public.is_owner_or_manager(), false) THEN
    RAISE EXCEPTION 'Only owners and managers can change estimate acknowledgments.' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.website_ack_settings (tenant_id) VALUES (v_tenant) ON CONFLICT (tenant_id) DO NOTHING;
  SELECT enabled INTO v_current FROM public.website_ack_settings WHERE tenant_id = v_tenant FOR UPDATE;
  IF p_details IS NOT NULL THEN
    v := btrim(coalesce(p_details->>'reply_to', ''));
    IF v <> '' AND (length(v) > 254 OR v !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$') THEN RAISE EXCEPTION 'Enter a valid reply address.' USING ERRCODE = '22023'; END IF;
    v := btrim(coalesce(p_details->>'logo_url', ''));
    IF v <> '' AND (length(v) > 500 OR v !~ '^https://[^[:space:]]+$') THEN RAISE EXCEPTION 'The logo must be a secure web address.' USING ERRCODE = '22023'; END IF;
    v := btrim(coalesce(p_details->>'accent_color', ''));
    IF v <> '' AND v !~ '^#[0-9a-fA-F]{6}$' THEN RAISE EXCEPTION 'The color must look like #0b6e4f.' USING ERRCODE = '22023'; END IF;
    IF length(coalesce(p_details->>'business_name','')) > 120 OR length(coalesce(p_details->>'sign_off','')) > 300
       OR length(coalesce(p_details->>'phone','')) > 40 OR length(coalesce(p_details->>'website','')) > 200 THEN
      RAISE EXCEPTION 'One of the details is too long.' USING ERRCODE = '22023';
    END IF;
    UPDATE public.website_ack_settings SET
      business_name = nullif(btrim(coalesce(p_details->>'business_name','')), ''),
      sign_off = nullif(btrim(coalesce(p_details->>'sign_off','')), ''),
      reply_to = nullif(lower(btrim(coalesce(p_details->>'reply_to',''))), ''),
      phone = nullif(btrim(coalesce(p_details->>'phone','')), ''),
      website = nullif(btrim(coalesce(p_details->>'website','')), ''),
      logo_url = nullif(btrim(coalesce(p_details->>'logo_url','')), ''),
      accent_color = nullif(btrim(coalesce(p_details->>'accent_color','')), '')
    WHERE tenant_id = v_tenant;
  END IF;
  IF p_enabled IS NOT NULL AND p_enabled <> v_current THEN
    IF p_enabled AND p_confirmed IS NOT TRUE THEN
      RAISE EXCEPTION 'Confirm that automatic acknowledgments are approved before enabling them.' USING ERRCODE = '22023';
    END IF;
    IF p_enabled AND EXISTS (SELECT 1 FROM public.tenants t WHERE t.id = v_tenant AND t.is_practice) THEN
      RAISE EXCEPTION 'Practice Mode: acknowledgments stay off so nothing real is sent.' USING ERRCODE = '22023';
    END IF;
    UPDATE public.website_ack_settings SET enabled = p_enabled, changed_by = v_user, changed_at = now() WHERE tenant_id = v_tenant;
    v_current := p_enabled;
  END IF;
  RETURN v_current;
END $$;
REVOKE ALL ON FUNCTION public.save_website_ack_settings(boolean,boolean,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_website_ack_settings(boolean,boolean,jsonb) TO authenticated;