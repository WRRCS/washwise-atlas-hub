CREATE FUNCTION public.guard_lead_ack_state() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  -- Direct writes from a signed-in or anonymous session never set acknowledgment state; the checked routines run as their owner.
  IF current_user IN ('authenticated', 'anon') THEN
    IF TG_OP = 'INSERT' THEN
      NEW.ack_status := NULL; NEW.ack_status_at := NULL; NEW.ack_claimed_at := NULL;
      NEW.ack_attempts := 0; NEW.ack_key_seq := 0; NEW.ack_error := NULL; NEW.submission_id := NULL;
    ELSE
      NEW.ack_status := OLD.ack_status; NEW.ack_status_at := OLD.ack_status_at; NEW.ack_claimed_at := OLD.ack_claimed_at;
      NEW.ack_attempts := OLD.ack_attempts; NEW.ack_key_seq := OLD.ack_key_seq; NEW.ack_error := OLD.ack_error; NEW.submission_id := OLD.submission_id;
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER leads_guard_ack_state BEFORE INSERT OR UPDATE ON public.leads
  FOR EACH ROW EXECUTE FUNCTION public.guard_lead_ack_state();

CREATE OR REPLACE FUNCTION public.claim_website_ack_retry(p_lead uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE l public.leads; v_tenant uuid := public.current_tenant_id(); v_email text; v_on boolean := false; v_addr integer; v_day integer;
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
  SELECT s.enabled, s.max_per_address_per_day, s.max_per_day INTO v_on, v_addr, v_day FROM public.website_ack_settings s WHERE s.tenant_id = v_tenant;
  IF EXISTS (SELECT 1 FROM public.tenants t WHERE t.id = v_tenant AND t.is_practice) OR coalesce(v_on, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'Website estimate acknowledgments are switched off.' USING ERRCODE = '22023';
  END IF;
  v_email := lower(btrim(coalesce(l.email, '')));
  IF v_email = '' OR length(v_email) > 254 OR v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' THEN
    RAISE EXCEPTION 'This lead has no valid email address.' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(v_tenant::text, 72));
  IF (SELECT count(*) FROM public.leads o WHERE o.tenant_id = v_tenant AND o.id <> l.id AND o.ack_claimed_at > now() - interval '24 hours') >= v_day
     OR (SELECT count(*) FROM public.leads o WHERE o.tenant_id = v_tenant AND o.id <> l.id AND o.ack_claimed_at > now() - interval '24 hours' AND lower(btrim(o.email)) = v_email) >= v_addr THEN
    RAISE EXCEPTION 'The daily acknowledgment limit has been reached. Try again tomorrow.' USING ERRCODE = '22023';
  END IF;
  -- A definite failure never left, so it gets a fresh send identity; an unconfirmed one reuses its identity so it cannot arrive twice.
  UPDATE public.leads SET ack_status = 'pending', ack_status_at = now(), ack_claimed_at = now(), ack_error = NULL,
    ack_attempts = ack_attempts + 1, ack_key_seq = ack_key_seq + CASE WHEN l.ack_status = 'failed' THEN 1 ELSE 0 END
  WHERE id = l.id;
  RETURN public.website_ack_payload(l.id);
END $$;