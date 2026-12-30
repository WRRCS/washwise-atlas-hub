CREATE TABLE public.sms_outgoing_settings (
  tenant_id uuid PRIMARY KEY REFERENCES public.tenants(id) ON DELETE CASCADE,
  mms_enabled boolean NOT NULL DEFAULT false,
  mms_changed_by uuid,
  mms_changed_at timestamptz
);
GRANT SELECT ON public.sms_outgoing_settings TO authenticated;
GRANT ALL ON public.sms_outgoing_settings TO service_role;
ALTER TABLE public.sms_outgoing_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY sms_outgoing_settings_read ON public.sms_outgoing_settings FOR SELECT TO authenticated
  USING (tenant_id = public.current_tenant_id() AND public.is_owner_or_manager());

CREATE TABLE public.sms_outgoing_setting_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  setting text NOT NULL DEFAULT 'outgoing_mms',
  enabled boolean NOT NULL,
  campaign_confirmed boolean NOT NULL DEFAULT false,
  changed_by uuid NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sms_outgoing_setting_events_tenant_idx ON public.sms_outgoing_setting_events (tenant_id, changed_at DESC);
GRANT SELECT ON public.sms_outgoing_setting_events TO authenticated;
GRANT SELECT, INSERT ON public.sms_outgoing_setting_events TO service_role;
ALTER TABLE public.sms_outgoing_setting_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY sms_outgoing_setting_events_read ON public.sms_outgoing_setting_events FOR SELECT TO authenticated
  USING (tenant_id = public.current_tenant_id() AND public.is_owner_or_manager());

CREATE FUNCTION public.set_outgoing_mms_enabled(p_enabled boolean, p_campaign_confirmed boolean DEFAULT false)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_tenant uuid := public.current_tenant_id();
  v_user uuid := auth.uid();
  v_current boolean;
BEGIN
  IF v_user IS NULL OR v_tenant IS NULL OR NOT COALESCE(public.is_owner_or_manager(), false) THEN
    RAISE EXCEPTION 'Only owners and managers can change picture messaging.' USING ERRCODE = '42501';
  END IF;
  IF p_enabled IS NULL THEN
    RAISE EXCEPTION 'Choose on or off.' USING ERRCODE = '22023';
  END IF;
  IF p_enabled AND p_campaign_confirmed IS NOT TRUE THEN
    RAISE EXCEPTION 'Confirm that campaign coverage has been verified before enabling picture messaging.' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.sms_outgoing_settings (tenant_id) VALUES (v_tenant) ON CONFLICT (tenant_id) DO NOTHING;
  SELECT mms_enabled INTO v_current FROM public.sms_outgoing_settings WHERE tenant_id = v_tenant FOR UPDATE;
  IF v_current = p_enabled THEN RETURN p_enabled; END IF;
  UPDATE public.sms_outgoing_settings SET mms_enabled = p_enabled, mms_changed_by = v_user, mms_changed_at = now() WHERE tenant_id = v_tenant;
  INSERT INTO public.sms_outgoing_setting_events (tenant_id, enabled, campaign_confirmed, changed_by)
    VALUES (v_tenant, p_enabled, p_enabled AND p_campaign_confirmed, v_user);
  RETURN p_enabled;
END $$;
REVOKE ALL ON FUNCTION public.set_outgoing_mms_enabled(boolean, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_outgoing_mms_enabled(boolean, boolean) TO authenticated;

CREATE FUNCTION public.guard_outgoing_mms_attachment() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.sms_outgoing_settings s WHERE s.tenant_id = NEW.tenant_id AND s.mms_enabled) THEN
    RAISE EXCEPTION 'Picture messaging is awaiting activation for this business.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_outgoing_mms_attachment() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER sms_outgoing_attachments_require_activation BEFORE INSERT ON public.sms_outgoing_attachments
  FOR EACH ROW EXECUTE FUNCTION public.guard_outgoing_mms_attachment();