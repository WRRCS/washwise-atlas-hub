
CREATE TABLE IF NOT EXISTS public.practice_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  channel text NOT NULL CHECK (channel IN ('email', 'text')),
  recipient text NOT NULL,
  subject text,
  body text NOT NULL,
  label text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS practice_outbox_tenant_idx ON public.practice_outbox (tenant_id, created_at DESC);
REVOKE ALL ON public.practice_outbox FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.practice_outbox TO authenticated;
GRANT ALL ON public.practice_outbox TO service_role;
ALTER TABLE public.practice_outbox ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Practice administrators read simulated messages" ON public.practice_outbox;
CREATE POLICY "Practice administrators read simulated messages" ON public.practice_outbox
  FOR SELECT TO authenticated
  USING (tenant_id = public.current_tenant_id() AND public.is_owner_or_manager() AND public.is_practice_tenant(tenant_id));

CREATE OR REPLACE FUNCTION public.tg_practice_outbox_practice_only()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
BEGIN
  IF NOT public.is_practice_tenant(NEW.tenant_id) THEN
    RAISE EXCEPTION 'Simulated messages belong to a practice business only.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $fn$;
DROP TRIGGER IF EXISTS trg_practice_outbox_practice_only ON public.practice_outbox;
CREATE TRIGGER trg_practice_outbox_practice_only BEFORE INSERT OR UPDATE ON public.practice_outbox
  FOR EACH ROW EXECUTE FUNCTION public.tg_practice_outbox_practice_only();

-- Ties a hidden practice sign-in to the practice business of a real owner or manager. Server only.
CREATE OR REPLACE FUNCTION public.link_practice_identity(_real uuid, _practice uuid)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE rp public.profiles%ROWTYPE; pt uuid; _role public.app_role;
BEGIN
  IF _real IS NULL OR _practice IS NULL OR _real = _practice THEN RAISE EXCEPTION 'Practice sign-in needs two different accounts.'; END IF;
  SELECT * INTO rp FROM public.profiles WHERE id = _real;
  IF NOT FOUND OR NOT rp.is_active OR public.is_practice_tenant(rp.tenant_id) THEN
    RAISE EXCEPTION 'Practice Mode is for active owners and managers of a real business.' USING ERRCODE = '42501';
  END IF;
  SELECT CASE WHEN bool_or(ur.role = 'owner') THEN 'owner'::public.app_role
              WHEN bool_or(ur.role = 'manager') THEN 'manager'::public.app_role END
    INTO _role FROM public.user_roles ur WHERE ur.user_id = _real AND ur.tenant_id = rp.tenant_id;
  IF _role IS NULL THEN
    RAISE EXCEPTION 'Practice Mode is for owners and managers only.' USING ERRCODE = '42501';
  END IF;
  -- The practice account must never be a person of a real business.
  IF EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = _practice AND NOT public.is_practice_tenant(p.tenant_id))
     OR EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = _practice AND NOT public.is_practice_tenant(ur.tenant_id)) THEN
    RAISE EXCEPTION 'That account belongs to a real business.' USING ERRCODE = '42501';
  END IF;
  pt := public.ensure_practice_tenant(rp.tenant_id);
  IF EXISTS (SELECT 1 FROM public.profiles WHERE id = _practice) THEN
    UPDATE public.profiles SET tenant_id = pt, full_name = rp.full_name, language = rp.language, is_active = true WHERE id = _practice;
  ELSE
    INSERT INTO public.profiles (id, tenant_id, full_name, email, language, is_active)
    VALUES (_practice, pt, rp.full_name, 'practice-' || _real::text || '@practice.invalid', rp.language, true);
  END IF;
  DELETE FROM public.user_roles WHERE user_id = _practice;
  INSERT INTO public.user_roles (user_id, tenant_id, role) VALUES (_practice, pt, _role);
  INSERT INTO public.practice_identities (real_user_id, practice_user_id, real_tenant_id, practice_tenant_id, last_entered_at)
  VALUES (_real, _practice, rp.tenant_id, pt, now())
  ON CONFLICT (real_user_id) DO UPDATE
    SET practice_user_id = EXCLUDED.practice_user_id, practice_tenant_id = EXCLUDED.practice_tenant_id, last_entered_at = now();
  RETURN pt;
END $fn$;
REVOKE ALL ON FUNCTION public.link_practice_identity(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.link_practice_identity(uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.practice_mode_status()
 RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $fn$
  SELECT jsonb_build_object(
    'is_practice', COALESCE(t.is_practice, false),
    'can_switch', COALESCE(NOT t.is_practice AND p.is_active AND EXISTS (
        SELECT 1 FROM public.user_roles ur
         WHERE ur.user_id = p.id AND ur.tenant_id = p.tenant_id AND ur.role IN ('owner', 'manager')), false),
    'real_ok', CASE WHEN COALESCE(t.is_practice, false) THEN EXISTS (
        SELECT 1 FROM public.practice_identities pi
          JOIN public.profiles rp ON rp.id = pi.real_user_id AND rp.is_active
          JOIN public.user_roles ur ON ur.user_id = rp.id AND ur.tenant_id = rp.tenant_id AND ur.role IN ('owner', 'manager')
         WHERE pi.practice_user_id = p.id) ELSE true END,
    'business_name', t.name)
    FROM public.profiles p JOIN public.tenants t ON t.id = p.tenant_id
   WHERE p.id = auth.uid();
$fn$;

-- Card payment with no card and no payment company: practice invoices only.
CREATE OR REPLACE FUNCTION public.practice_simulate_card_payment(_invoice uuid)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE inv public.invoices%ROWTYPE; _bal int; _pid uuid;
  _today date := (now() AT TIME ZONE 'America/Los_Angeles')::date;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_owner_or_manager() THEN
    RAISE EXCEPTION 'Only owners and managers can do this.' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO inv FROM public.invoices WHERE id = _invoice AND tenant_id = public.current_tenant_id() FOR UPDATE;
  IF NOT FOUND OR NOT public.is_practice_tenant(inv.tenant_id) THEN
    RAISE EXCEPTION 'Simulated card payments only work inside Practice Mode.' USING ERRCODE = '42501';
  END IF;
  IF inv.archived_at IS NOT NULL THEN RAISE EXCEPTION 'This draft is archived. Restore it first.'; END IF;
  IF inv.status = 'draft' THEN RAISE EXCEPTION 'Send this invoice (or mark it as sent) before paying it.'; END IF;
  IF inv.status = 'paid' THEN RAISE EXCEPTION 'This invoice is already paid. No second payment was recorded.'; END IF;
  IF inv.status IN ('cancelled', 'void') THEN RAISE EXCEPTION 'This invoice was voided and cannot take a payment.'; END IF;
  _bal := GREATEST(COALESCE(inv.total_cents, 0) - COALESCE(inv.paid_cents, 0), 0);
  IF _bal <= 0 THEN RAISE EXCEPTION 'This invoice has no balance to pay.'; END IF;
  INSERT INTO public.payments (tenant_id, invoice_id, provider, amount_cents, surcharge_cents, net_to_business_cents, status,
      processed_at, note, recorded_by, method, received_date, reference, tip_cents)
  VALUES (inv.tenant_id, inv.id, 'card'::public.payment_provider, _bal, 0, _bal, 'succeeded', now(),
      'Simulated card payment — practice mode, no card was charged', auth.uid(), 'card_online', _today, 'SIMULATED', 0)
  RETURNING id INTO _pid;
  RETURN jsonb_build_object('ok', true, 'payment_id', _pid, 'applied_cents', _bal);
END $fn$;
REVOKE ALL ON FUNCTION public.practice_simulate_card_payment(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.practice_simulate_card_payment(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.reset_practice_data()
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE _t uuid := public.current_tenant_id();
BEGIN
  IF auth.uid() IS NULL OR _t IS NULL OR NOT public.is_owner_or_manager() OR NOT public.is_practice_tenant(_t) THEN
    RAISE EXCEPTION 'Practice data can only be reset from inside Practice Mode.' USING ERRCODE = '42501';
  END IF;
  DELETE FROM public.practice_outbox WHERE tenant_id = _t;
  PERFORM public._practice_wipe(_t);
  PERFORM public.practice_seed(_t);
  RETURN jsonb_build_object('ok', true,
    'clients', (SELECT count(*) FROM public.clients WHERE tenant_id = _t),
    'invoices', (SELECT count(*) FROM public.invoices WHERE tenant_id = _t));
END $fn$;
