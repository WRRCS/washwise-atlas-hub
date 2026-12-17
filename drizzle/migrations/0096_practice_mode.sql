-- ============================================================================
-- Practice mode: a separate, clearly flagged practice business per real business.
-- Real records are never read or changed; nothing a practice business does can
-- queue a client or staff notice, take part in automatic jobs, or count in
-- platform totals.
-- ============================================================================

ALTER TABLE public.tenants
  ADD COLUMN IF NOT EXISTS is_practice boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS practice_of uuid REFERENCES public.tenants(id) ON DELETE CASCADE;
CREATE UNIQUE INDEX IF NOT EXISTS tenants_practice_of_key ON public.tenants (practice_of) WHERE practice_of IS NOT NULL;
COMMENT ON COLUMN public.tenants.is_practice IS 'True for a practice business: fictional data only, no sends, no payments, excluded from automatic jobs and platform totals.';
COMMENT ON COLUMN public.tenants.practice_of IS 'The real business this practice business belongs to.';

CREATE OR REPLACE FUNCTION public.is_practice_tenant(_tenant uuid)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $fn$ SELECT COALESCE((SELECT t.is_practice FROM public.tenants t WHERE t.id = _tenant), false) $fn$;
REVOKE ALL ON FUNCTION public.is_practice_tenant(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_practice_tenant(uuid) TO authenticated, service_role;

-- Only the system may create a practice business or change the flag.
CREATE OR REPLACE FUNCTION public.tg_tenant_practice_guard()
 RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public'
AS $fn$
BEGIN
  IF current_user NOT IN ('authenticated', 'anon') THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.is_practice OR NEW.practice_of IS NOT NULL THEN
      RAISE EXCEPTION 'Practice businesses are set up by the system only.' USING ERRCODE = '42501';
    END IF;
  ELSIF NEW.is_practice IS DISTINCT FROM OLD.is_practice OR NEW.practice_of IS DISTINCT FROM OLD.practice_of THEN
    RAISE EXCEPTION 'The practice setting of a business cannot be changed.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $fn$;
DROP TRIGGER IF EXISTS trg_tenant_practice_guard ON public.tenants;
CREATE TRIGGER trg_tenant_practice_guard BEFORE INSERT OR UPDATE ON public.tenants
  FOR EACH ROW EXECUTE FUNCTION public.tg_tenant_practice_guard();

-- Which hidden practice sign-in belongs to which real administrator. Server only.
CREATE TABLE IF NOT EXISTS public.practice_identities (
  real_user_id uuid PRIMARY KEY,
  practice_user_id uuid NOT NULL UNIQUE,
  real_tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  practice_tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_entered_at timestamptz
);
CREATE INDEX IF NOT EXISTS practice_identities_real_tenant_idx ON public.practice_identities (real_tenant_id);
CREATE INDEX IF NOT EXISTS practice_identities_practice_tenant_idx ON public.practice_identities (practice_tenant_id);
REVOKE ALL ON public.practice_identities FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.practice_identities TO service_role;
ALTER TABLE public.practice_identities ENABLE ROW LEVEL SECURITY;
-- No policies on purpose: only the server's privileged client reads or writes this table.

-- What the signed-in person may do with practice mode.
CREATE OR REPLACE FUNCTION public.practice_mode_status()
 RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $fn$
  SELECT jsonb_build_object(
    'is_practice', COALESCE(t.is_practice, false),
    'can_switch', COALESCE(NOT t.is_practice AND p.is_active AND EXISTS (
        SELECT 1 FROM public.user_roles ur
         WHERE ur.user_id = p.id AND ur.tenant_id = p.tenant_id AND ur.role IN ('owner', 'manager')), false),
    'business_name', t.name)
    FROM public.profiles p JOIN public.tenants t ON t.id = p.tenant_id
   WHERE p.id = auth.uid();
$fn$;
REVOKE ALL ON FUNCTION public.practice_mode_status() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.practice_mode_status() TO authenticated, service_role;

-- ---------- No notice can ever wait to be sent for a practice business ----------
CREATE OR REPLACE FUNCTION public.tg_practice_no_send()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
BEGIN
  IF NEW.status = 'pending' AND public.is_practice_tenant(NEW.tenant_id) THEN
    NEW.status := 'failed';
    NEW.error := 'Practice mode: nothing was sent';
    NEW.recalled_at := COALESCE(NEW.recalled_at, now());
  END IF;
  RETURN NEW;
END $fn$;
DROP TRIGGER IF EXISTS trg_00_practice_no_send ON public.notifications;
CREATE TRIGGER trg_00_practice_no_send BEFORE INSERT OR UPDATE ON public.notifications
  FOR EACH ROW EXECUTE FUNCTION public.tg_practice_no_send();

CREATE OR REPLACE FUNCTION public.enqueue_notification(_tenant uuid, _recipient_type notification_recipient_type, _recipient_id uuid, _channel notification_channel, _template_name text, _payload jsonb, _scheduled_for timestamp with time zone DEFAULT now())
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _id UUID;
  _active BOOLEAN;
BEGIN
  -- Practice businesses never queue a notice for anyone.
  IF public.is_practice_tenant(_tenant) THEN RETURN NULL; END IF;
  SELECT is_active INTO _active FROM public.notification_templates
    WHERE tenant_id = _tenant AND name = _template_name;
  IF _active IS DISTINCT FROM TRUE THEN
    RETURN NULL;
  END IF;
  INSERT INTO public.notifications (tenant_id, recipient_type, recipient_id, channel, template_name, payload, scheduled_for)
  VALUES (_tenant, _recipient_type, _recipient_id, _channel, _template_name, COALESCE(_payload, '{}'::jsonb), _scheduled_for)
  RETURNING id INTO _id;
  RETURN _id;
END $function$;

-- ---------- Platform totals and client sign-in ignore practice businesses ----------
CREATE OR REPLACE FUNCTION public.admin_list_tenants()
 RETURNS TABLE(id uuid, name text, slug text, plan_tier text, onboarding_completed boolean, business_email text, created_at timestamp with time zone, user_count bigint, client_count bigint, job_count bigint, paid_invoice_count bigint, total_revenue_cents bigint, last_activity_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT public.has_role(auth.uid(), 'super_admin') THEN RAISE EXCEPTION 'Forbidden'; END IF;
  RETURN QUERY
  SELECT t.id, t.name, t.slug, t.plan_tier, t.onboarding_completed, t.business_email, t.created_at,
    (SELECT COUNT(*) FROM public.profiles p WHERE p.tenant_id = t.id)::BIGINT,
    (SELECT COUNT(*) FROM public.clients c WHERE c.tenant_id = t.id)::BIGINT,
    (SELECT COUNT(*) FROM public.jobs j WHERE j.tenant_id = t.id)::BIGINT,
    (SELECT COUNT(*) FROM public.invoices i WHERE i.tenant_id = t.id AND i.status='paid')::BIGINT,
    COALESCE((SELECT SUM(i.total_cents) FROM public.invoices i WHERE i.tenant_id = t.id AND i.status='paid'),0)::BIGINT,
    (SELECT MAX(a.created_at) FROM public.activity_log a WHERE a.tenant_id = t.id)
  FROM public.tenants t WHERE NOT t.is_practice ORDER BY t.created_at DESC;
END $function$;

CREATE OR REPLACE FUNCTION public.admin_platform_stats()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT public.has_role(auth.uid(), 'super_admin') THEN RAISE EXCEPTION 'Forbidden'; END IF;
  RETURN jsonb_build_object(
    'tenants_total', (SELECT COUNT(*) FROM public.tenants WHERE NOT is_practice),
    'tenants_onboarded', (SELECT COUNT(*) FROM public.tenants WHERE onboarding_completed AND NOT is_practice),
    'tenants_by_plan', COALESCE((SELECT jsonb_object_agg(plan_tier, cnt) FROM (
      SELECT plan_tier, COUNT(*) AS cnt FROM public.tenants WHERE NOT is_practice GROUP BY plan_tier
    ) x), '{}'::jsonb),
    'users_total', (SELECT COUNT(*) FROM public.profiles p WHERE NOT public.is_practice_tenant(p.tenant_id)),
    'jobs_total', (SELECT COUNT(*) FROM public.jobs j WHERE NOT public.is_practice_tenant(j.tenant_id)),
    'jobs_last_30d', (SELECT COUNT(*) FROM public.jobs j WHERE j.created_at > now() - interval '30 days' AND NOT public.is_practice_tenant(j.tenant_id)),
    'revenue_total_cents', COALESCE((SELECT SUM(i.total_cents) FROM public.invoices i WHERE i.status='paid' AND NOT public.is_practice_tenant(i.tenant_id)),0),
    'revenue_last_30d_cents', COALESCE((SELECT SUM(i.total_cents) FROM public.invoices i WHERE i.status='paid' AND i.paid_at > now() - interval '30 days' AND NOT public.is_practice_tenant(i.tenant_id)),0),
    'signups_last_30d', (SELECT COUNT(*) FROM public.tenants WHERE created_at > now() - interval '30 days' AND NOT is_practice)
  );
END $function$;

CREATE OR REPLACE FUNCTION public.portal_email_is_client(_email text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.clients
    WHERE lower(email) = lower(_email) AND is_active = true
      AND NOT public.is_practice_tenant(tenant_id)
  );
$function$;

CREATE OR REPLACE FUNCTION public.system_auto_clock_out(_tenant uuid, _day_start timestamp with time zone, _day_end timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE r record; e public.time_entries%ROWTYPE; w public.work_clock_entries%ROWTYPE; open_start timestamptz; last_left timestamptz; open_visit boolean; owner_id uuid; out jsonb:='[]'::jsonb;
BEGIN
 -- Practice businesses never take part in automatic clock-outs.
 IF public.is_practice_tenant(_tenant) THEN RETURN '[]'::jsonb; END IF;
 SELECT user_id INTO owner_id FROM public.user_roles WHERE tenant_id=_tenant AND role='owner' LIMIT 1;
 FOR r IN SELECT p.id, p.full_name FROM public.profiles p WHERE p.tenant_id=_tenant AND p.is_active
   AND (EXISTS(SELECT 1 FROM public.time_entries t WHERE t.user_id=p.id AND t.ended_at IS NULL AND t.started_at>=_day_start AND t.started_at<_day_end)
     OR EXISTS(SELECT 1 FROM public.work_clock_entries c WHERE c.user_id=p.id AND c.ended_at IS NULL AND c.started_at>=_day_start AND c.started_at<_day_end))
 LOOP
  PERFORM 1 FROM public.profiles WHERE id=r.id FOR UPDATE;
  e:=NULL; w:=NULL;
  SELECT * INTO e FROM public.time_entries WHERE user_id=r.id AND ended_at IS NULL ORDER BY started_at DESC LIMIT 1;
  SELECT * INTO w FROM public.work_clock_entries WHERE user_id=r.id AND ended_at IS NULL ORDER BY started_at DESC LIMIT 1;
  IF e.id IS NULL AND w.id IS NULL THEN CONTINUE; END IF;
  open_start:=greatest(coalesce(e.started_at,'-infinity'),coalesce(w.started_at,'-infinity'));
  SELECT EXISTS(SELECT 1 FROM public.job_visits WHERE employee_id=r.id AND left_at IS NULL) INTO open_visit;
  SELECT max(left_at) INTO last_left FROM public.job_visits WHERE employee_id=r.id AND left_at>=_day_start AND left_at<_day_end;
  IF open_visit OR last_left IS NULL OR last_left<open_start OR w.kind='lunch' THEN
   out:=out||jsonb_build_object('user_id',r.id,'name',r.full_name,'status','needs_review','reason',
     CASE WHEN open_visit THEN 'still_at_cleaning' WHEN w.kind='lunch' THEN 'on_lunch' WHEN last_left IS NULL THEN 'no_leaving' ELSE 'activity_after_leaving' END,
     'started_at',open_start,'entry_id',coalesce(e.id,w.id));
   CONTINUE;
  END IF;
  UPDATE public.time_entries SET ended_at=last_left WHERE id=e.id;
  UPDATE public.work_clock_entries SET ended_at=last_left WHERE id=w.id;
  IF owner_id IS NOT NULL THEN
   INSERT INTO public.timesheet_correction_history(tenant_id,employee_id,job_id,editor_id,reason,original_values,corrected_values)
   SELECT _tenant,r.id,j.job_id,owner_id,'System clock-out: no clock-out received by 6 PM; ended at last Leaving time',
     jsonb_build_object('ended_at',NULL),jsonb_build_object('ended_at',last_left,'system',true)
   FROM (SELECT coalesce(e.job_id,w.job_id,(SELECT job_id FROM public.job_visits WHERE employee_id=r.id AND left_at=last_left LIMIT 1)) job_id) j WHERE j.job_id IS NOT NULL;
  END IF;
  out:=out||jsonb_build_object('user_id',r.id,'name',r.full_name,'status','clocked_out','ended_at',last_left,'started_at',open_start,'entry_id',coalesce(e.id,w.id),
    'job_id',(SELECT job_id FROM public.job_visits WHERE employee_id=r.id AND left_at=last_left LIMIT 1));
 END LOOP;
 RETURN out;
END $function$;

-- ---------- Practice data: wipe, sample scenarios, reset ----------
-- Removes everything a practice business holds except its settings, templates and the
-- administrators' practice sign-ins. Refuses to run on a real business.
CREATE OR REPLACE FUNCTION public._practice_wipe(_t uuid)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
BEGIN
  IF _t IS NULL OR NOT public.is_practice_tenant(_t) THEN
    RAISE EXCEPTION 'Only a practice business can be reset.' USING ERRCODE = '42501';
  END IF;
  DELETE FROM public.voice_call_turns WHERE tenant_id = _t;
  DELETE FROM public.voice_calls WHERE tenant_id = _t;
  DELETE FROM public.voice_agent_config WHERE tenant_id = _t;
  DELETE FROM public.ai_usage_log WHERE tenant_id = _t;
  DELETE FROM public.ai_conversations WHERE tenant_id = _t;
  DELETE FROM public.tips WHERE tenant_id = _t;
  DELETE FROM public.payments WHERE tenant_id = _t;
  DELETE FROM public.invoice_line_items WHERE tenant_id = _t;
  DELETE FROM public.invoices WHERE tenant_id = _t;
  DELETE FROM public.photo_share_log WHERE tenant_id = _t;
  DELETE FROM public.photo_share_links WHERE tenant_id = _t;
  DELETE FROM public.photo_sync_status WHERE tenant_id = _t;
  DELETE FROM public.photo_sync_alerts WHERE tenant_id = _t;
  DELETE FROM public.job_photos WHERE tenant_id = _t;
  DELETE FROM public.job_sop_confirmations WHERE tenant_id = _t;
  DELETE FROM public.job_sop_items WHERE tenant_id = _t;
  DELETE FROM public.sop_reviews WHERE tenant_id = _t;
  DELETE FROM public.job_inventory_checks WHERE tenant_id = _t;
  DELETE FROM public.inventory_transactions WHERE tenant_id = _t;
  DELETE FROM public.supply_request_items WHERE tenant_id = _t;
  DELETE FROM public.supply_requests WHERE tenant_id = _t;
  DELETE FROM public.shift_swap_requests WHERE tenant_id = _t;
  DELETE FROM public.attendance_corrections WHERE tenant_id = _t;
  DELETE FROM public.drive_time_corrections WHERE tenant_id = _t;
  DELETE FROM public.timesheet_correction_history WHERE tenant_id = _t;
  DELETE FROM public.employee_reminder_device_attempts WHERE tenant_id = _t;
  DELETE FROM public.employee_reminder_attempts WHERE tenant_id = _t;
  DELETE FROM public.employee_reminder_pilots WHERE tenant_id = _t;
  DELETE FROM public.cleaner_action_reminder_settings WHERE tenant_id = _t;
  DELETE FROM public.work_clock_entries WHERE tenant_id = _t;
  DELETE FROM public.time_entries WHERE tenant_id = _t;
  DELETE FROM public.job_visits WHERE tenant_id = _t;
  DELETE FROM public.job_employees WHERE tenant_id = _t;
  DELETE FROM public.client_message_drafts WHERE tenant_id = _t;
  DELETE FROM public.client_notes WHERE tenant_id = _t;
  DELETE FROM public.leads WHERE tenant_id = _t;
  DELETE FROM public.jobs WHERE tenant_id = _t;
  DELETE FROM public.employee_time_off WHERE tenant_id = _t;
  DELETE FROM public.time_off_requests WHERE tenant_id = _t;
  DELETE FROM public.employee_unavailability WHERE tenant_id = _t;
  DELETE FROM public.team_messages WHERE tenant_id = _t;
  DELETE FROM public.gps_consent_log WHERE tenant_id = _t;
  DELETE FROM public.employee_permissions WHERE tenant_id = _t;
  DELETE FROM public.employee_job_details WHERE tenant_id = _t;
  DELETE FROM public.employee_caddy_items WHERE tenant_id = _t;
  DELETE FROM public.staff_invites WHERE tenant_id = _t;
  DELETE FROM public.schedule_team_order WHERE tenant_id = _t;
  DELETE FROM public.client_messages WHERE tenant_id = _t;
  DELETE FROM public.client_photos WHERE tenant_id = _t;
  DELETE FROM public.client_schedule_sends WHERE tenant_id = _t;
  DELETE FROM public.client_service_requests WHERE tenant_id = _t;
  DELETE FROM public.client_template_preferences WHERE tenant_id = _t;
  DELETE FROM public.sms_messages WHERE tenant_id = _t;
  DELETE FROM public.reminder_preferences WHERE tenant_id = _t;
  DELETE FROM public.push_subscriptions WHERE tenant_id = _t;
  DELETE FROM public.property_inventory_items WHERE tenant_id = _t;
  DELETE FROM public.property_specs WHERE tenant_id = _t;
  DELETE FROM public.client_properties WHERE tenant_id = _t;
  DELETE FROM public.clients WHERE tenant_id = _t;
  DELETE FROM public.quote_templates WHERE tenant_id = _t;
  DELETE FROM public.service_type_inventory_recipes WHERE tenant_id = _t;
  DELETE FROM public.sop_attachments WHERE tenant_id = _t;
  DELETE FROM public.sop_steps WHERE tenant_id = _t;
  DELETE FROM public.sops WHERE tenant_id = _t;
  DELETE FROM public.caddy_template_items WHERE tenant_id = _t;
  DELETE FROM public.inventory_items WHERE tenant_id = _t;
  DELETE FROM public.service_types WHERE tenant_id = _t;
  DELETE FROM public.integration_errors WHERE tenant_id = _t;
  DELETE FROM public.integrations WHERE tenant_id = _t;
  -- The administrators' practice sign-ins stay; the fictional cleaners go.
  DELETE FROM public.user_roles WHERE tenant_id = _t
    AND user_id NOT IN (SELECT pi.practice_user_id FROM public.practice_identities pi);
  DELETE FROM public.profiles WHERE tenant_id = _t
    AND id NOT IN (SELECT pi.practice_user_id FROM public.practice_identities pi);
  DELETE FROM public.notifications WHERE tenant_id = _t;
  DELETE FROM public.activity_log WHERE tenant_id = _t;
END $fn$;
REVOKE ALL ON FUNCTION public._practice_wipe(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._practice_job(_t uuid, _client uuid, _property uuid, _svc uuid, _day date, _start time,
  _hours numeric, _price integer, _done boolean, _crew uuid[], _notes text DEFAULT NULL)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE _id uuid := gen_random_uuid(); _s timestamptz; _e timestamptz; _emp uuid;
BEGIN
  IF NOT public.is_practice_tenant(_t) THEN RAISE EXCEPTION 'Practice data belongs in a practice business only.'; END IF;
  _s := (_day + _start) AT TIME ZONE 'America/Los_Angeles';
  _e := _s + make_interval(mins => (_hours * 60)::int);
  INSERT INTO public.jobs (id, tenant_id, client_id, property_id, service_type_id, assigned_to, status,
      scheduled_start, scheduled_end, actual_start, actual_end, price_cents, notes)
  VALUES (_id, _t, _client, _property, _svc, _crew[1],
      (CASE WHEN _done THEN 'completed' ELSE 'scheduled' END)::public.job_status,
      _s, _e, CASE WHEN _done THEN _s END, CASE WHEN _done THEN _e END, _price, _notes);
  FOREACH _emp IN ARRAY _crew LOOP
    INSERT INTO public.job_employees (tenant_id, job_id, employee_id) VALUES (_t, _id, _emp);
    IF _done THEN
      INSERT INTO public.job_visits (tenant_id, job_id, employee_id, arrived_at, left_at) VALUES (_t, _id, _emp, _s, _e);
    END IF;
  END LOOP;
  RETURN _id;
END $fn$;
REVOKE ALL ON FUNCTION public._practice_job(uuid, uuid, uuid, uuid, date, time, numeric, integer, boolean, uuid[], text) FROM PUBLIC, anon, authenticated;

-- Marks a practice draft as sent exactly as "Mark as Sent" would, without contacting anyone.
CREATE OR REPLACE FUNCTION public._practice_send(_inv uuid, _issue date, _due date DEFAULT NULL)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE i public.invoices%ROWTYPE; _terms int;
BEGIN
  SELECT * INTO i FROM public.invoices WHERE id = _inv;
  IF NOT FOUND OR NOT public.is_practice_tenant(i.tenant_id) THEN RAISE EXCEPTION 'Practice invoice not found'; END IF;
  _terms := COALESCE(i.payment_terms_days, 14);
  UPDATE public.invoices
     SET status = 'sent', sent_at = ((_issue + time '09:00') AT TIME ZONE 'America/Los_Angeles'), sent_method = 'marked',
         issue_date = _issue, due_date = COALESCE(_due, _issue + _terms),
         payment_terms_days = CASE WHEN _due IS NULL OR _due = _issue + _terms THEN _terms ELSE NULL END
   WHERE id = _inv;
END $fn$;
REVOKE ALL ON FUNCTION public._practice_send(uuid, date, date) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._practice_pay(_inv uuid, _method text, _received date, _reference text, _note text, _tip integer DEFAULT 0)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE i public.invoices%ROWTYPE; _pid uuid;
BEGIN
  SELECT * INTO i FROM public.invoices WHERE id = _inv;
  IF NOT FOUND OR NOT public.is_practice_tenant(i.tenant_id) THEN RAISE EXCEPTION 'Practice invoice not found'; END IF;
  INSERT INTO public.payments (tenant_id, invoice_id, provider, amount_cents, surcharge_cents, net_to_business_cents, status,
      processed_at, note, method, received_date, reference, tip_cents)
  VALUES (i.tenant_id, i.id,
      (CASE WHEN _method = 'venmo' THEN 'venmo' ELSE 'manual' END)::public.payment_provider,
      i.total_cents, 0, i.total_cents, 'succeeded',
      (_received + time '12:00') AT TIME ZONE 'America/Los_Angeles', _note, _method, _received, _reference, COALESCE(_tip, 0))
  RETURNING id INTO _pid;
  RETURN _pid;
END $fn$;
REVOKE ALL ON FUNCTION public._practice_pay(uuid, text, date, text, text, integer) FROM PUBLIC, anon, authenticated;

-- Fictional customers, cleaners, cleanings, invoices, payments and tips. Every name,
-- address, phone number and email is made up; emails use a domain that cannot receive mail.
CREATE OR REPLACE FUNCTION public.practice_seed(_t uuid)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE
  d0 date := (now() AT TIME ZONE 'America/Los_Angeles')::date;
  lm date := (date_trunc('month', (now() AT TIME ZONE 'America/Los_Angeles')::date) - interval '1 month')::date;
  e1 uuid := gen_random_uuid(); e2 uuid := gen_random_uuid(); e3 uuid := gen_random_uuid();
  s_res uuid; s_com uuid; s_apt uuid; s_bnb uuid;
  c_harper uuid; c_north uuid; c_maple uuid; c_riley uuid; c_morgan uuid; c_sam uuid; c_dana uuid;
  p_harper uuid; p_north uuid; p_maple uuid; p_drift uuid; p_loft uuid; p_mhome uuid; p_mcabin uuid; p_sam uuid; p_dana uuid;
  j uuid; i_h1 uuid; i_m1 uuid; i_d1 uuid; i_s1 uuid; i_r1 uuid; i_a1 uuid; i_m2 uuid; i_r2 uuid; i_n uuid;
  pay uuid; j_s1 uuid; j_d1 uuid; j_h1 uuid; k int; dd date;
BEGIN
  IF _t IS NULL OR NOT public.is_practice_tenant(_t) THEN
    RAISE EXCEPTION 'Practice data belongs in a practice business only.' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.clients WHERE tenant_id = _t) THEN RETURN; END IF;

  -- Fictional cleaners (no sign-in accounts).
  INSERT INTO public.profiles (id, tenant_id, full_name, email, phone, hourly_rate_cents, is_active) VALUES
    (e1, _t, 'Avery Stone (Practice)',  'avery.stone@practice.invalid',  '(360) 555-0141', 2200, true),
    (e2, _t, 'Jordan Reyes (Practice)', 'jordan.reyes@practice.invalid', '(360) 555-0142', 2100, true),
    (e3, _t, 'Casey Monroe (Practice)', 'casey.monroe@practice.invalid', '(360) 555-0143', 2000, true);
  INSERT INTO public.user_roles (user_id, tenant_id, role) VALUES
    (e1, _t, 'employee'), (e2, _t, 'employee'), (e3, _t, 'employee');

  INSERT INTO public.service_types (tenant_id, kind, name, default_duration_minutes, default_price_cents)
    VALUES (_t, 'residential', 'Residential Cleaning', 120, 0) RETURNING id INTO s_res;
  INSERT INTO public.service_types (tenant_id, kind, name, default_duration_minutes, default_price_cents)
    VALUES (_t, 'commercial', 'Commercial Cleaning', 180, 18000) RETURNING id INTO s_com;
  INSERT INTO public.service_types (tenant_id, kind, name, default_duration_minutes, default_price_cents)
    VALUES (_t, 'apartment_move_out', 'Apartment Move-Out Cleaning', 240, 28000) RETURNING id INTO s_apt;
  INSERT INTO public.service_types (tenant_id, kind, name, default_duration_minutes, default_price_cents)
    VALUES (_t, 'airbnb_turnover', 'Airbnb Turnover', 120, 13500) RETURNING id INTO s_bnb;

  -- Fictional customers.
  INSERT INTO public.clients (tenant_id, first_name, last_name, email, phone, billing_address, service_address, payment_terms_days, preferred_payment_method, preferred_delivery)
    VALUES (_t, 'Harper', 'Ellison', 'harper.ellison@practice.invalid', '(360) 555-0101', '120 Sample Street, Sampletown, WA 98000', '120 Sample Street, Sampletown, WA 98000', 0, 'venmo', 'email')
    RETURNING id INTO c_harper;
  INSERT INTO public.clients (tenant_id, first_name, last_name, company_name, email, billing_email, phone, billing_address, service_address, payment_terms_days, bill_monthly, pays_by_check, preferred_payment_method, preferred_delivery)
    VALUES (_t, 'Priya', 'Nair', 'Northgate Dental (Practice)', 'office@northgate-dental.practice.invalid', 'accounts@northgate-dental.practice.invalid', '(360) 555-0102', '400 Example Avenue, Suite 2, Sampletown, WA 98000', '400 Example Avenue, Suite 2, Sampletown, WA 98000', 30, true, true, 'check', 'email')
    RETURNING id INTO c_north;
  INSERT INTO public.clients (tenant_id, first_name, last_name, company_name, email, phone, billing_address, service_address, payment_terms_days, preferred_payment_method, preferred_delivery)
    VALUES (_t, 'Tessa', 'Lindqvist', 'Maple Court Apartments (Practice)', 'leasing@maplecourt.practice.invalid', '(360) 555-0103', '900 Maple Court, Sampletown, WA 98000', '900 Maple Court, Sampletown, WA 98000', 15, 'check', 'email')
    RETURNING id INTO c_maple;
  INSERT INTO public.clients (tenant_id, first_name, last_name, email, phone, billing_address, service_address, payment_terms_days, is_airbnb_host, combine_properties, preferred_payment_method, preferred_delivery)
    VALUES (_t, 'Riley', 'Vance', 'riley.vance@practice.invalid', '(360) 555-0104', '15 Placeholder Lane, Sampletown, WA 98000', '15 Placeholder Lane, Sampletown, WA 98000', 7, true, false, 'card_online', 'email_text')
    RETURNING id INTO c_riley;
  INSERT INTO public.clients (tenant_id, first_name, last_name, email, phone, billing_address, service_address, payment_terms_days, preferred_payment_method, preferred_delivery)
    VALUES (_t, 'Morgan', 'Whitfield', 'morgan.whitfield@practice.invalid', '(360) 555-0105', '77 Demo Drive, Sampletown, WA 98000', '77 Demo Drive, Sampletown, WA 98000', 14, 'check', 'email')
    RETURNING id INTO c_morgan;
  INSERT INTO public.clients (tenant_id, first_name, last_name, email, phone, billing_address, service_address, payment_terms_days, preferred_payment_method, preferred_delivery)
    VALUES (_t, 'Sam', 'Okafor', 'sam.okafor@practice.invalid', '(360) 555-0106', '31 Mock Road, Sampletown, WA 98000', '31 Mock Road, Sampletown, WA 98000', 0, 'cash', 'text')
    RETURNING id INTO c_sam;
  INSERT INTO public.clients (tenant_id, first_name, last_name, email, phone, billing_address, service_address, payment_terms_days, pays_by_check, preferred_payment_method, preferred_delivery)
    VALUES (_t, 'Dana', 'Pruitt', 'dana.pruitt@practice.invalid', '(360) 555-0107', '58 Test Terrace, Sampletown, WA 98000', '58 Test Terrace, Sampletown, WA 98000', 14, true, 'check', 'email')
    RETURNING id INTO c_dana;

  INSERT INTO public.client_properties (tenant_id, client_id, label, address, is_primary, property_type, pricing_type, price_cents, service_frequency, default_service_type_id)
    VALUES (_t, c_harper, 'Ellison Home', '120 Sample Street, Sampletown, WA 98000', true, 'Residence', 'hourly', NULL, 'Biweekly', s_res) RETURNING id INTO p_harper;
  INSERT INTO public.client_properties (tenant_id, client_id, label, address, is_primary, property_type, pricing_type, price_cents, service_frequency, default_service_type_id)
    VALUES (_t, c_north, 'Northgate Dental', '400 Example Avenue, Suite 2, Sampletown, WA 98000', true, 'Commercial', 'flat', 18000, 'Weekly', s_com) RETURNING id INTO p_north;
  INSERT INTO public.client_properties (tenant_id, client_id, label, address, is_primary, property_type, pricing_type, price_cents, service_frequency, default_service_type_id)
    VALUES (_t, c_maple, 'Maple Court', '900 Maple Court, Sampletown, WA 98000', true, 'Apartment', 'flat', 28000, 'One-off', s_apt) RETURNING id INTO p_maple;
  INSERT INTO public.client_properties (tenant_id, client_id, label, address, is_primary, property_type, pricing_type, price_cents, service_frequency, default_service_type_id)
    VALUES (_t, c_riley, 'Driftwood Cabin', '15 Placeholder Lane, Sampletown, WA 98000', true, 'Airbnb', 'flat', 13500, 'One-off', s_bnb) RETURNING id INTO p_drift;
  INSERT INTO public.client_properties (tenant_id, client_id, label, address, is_primary, property_type, pricing_type, price_cents, service_frequency, default_service_type_id)
    VALUES (_t, c_riley, 'Harbor Loft', '210 Fictional Way, Unit 5, Sampletown, WA 98000', false, 'Airbnb', 'flat', 12000, 'One-off', s_bnb) RETURNING id INTO p_loft;
  INSERT INTO public.client_properties (tenant_id, client_id, label, address, is_primary, property_type, pricing_type, price_cents, service_frequency, default_service_type_id)
    VALUES (_t, c_morgan, 'Whitfield Home', '77 Demo Drive, Sampletown, WA 98000', true, 'Residence', 'flat', 17500, 'Monthly', s_res) RETURNING id INTO p_mhome;
  INSERT INTO public.client_properties (tenant_id, client_id, label, address, is_primary, property_type, pricing_type, price_cents, service_frequency, default_service_type_id)
    VALUES (_t, c_morgan, 'Whitfield Lake Cabin', '3 Imaginary Shore Road, Sampletown, WA 98000', false, 'Residence', 'flat', 21000, 'One-off', s_res) RETURNING id INTO p_mcabin;
  INSERT INTO public.client_properties (tenant_id, client_id, label, address, is_primary, property_type, pricing_type, price_cents, service_frequency, default_service_type_id)
    VALUES (_t, c_sam, 'Okafor Home', '31 Mock Road, Sampletown, WA 98000', true, 'Residence', 'flat', 14000, 'Weekly', s_res) RETURNING id INTO p_sam;
  INSERT INTO public.client_properties (tenant_id, client_id, label, address, is_primary, property_type, pricing_type, price_cents, service_frequency, default_service_type_id)
    VALUES (_t, c_dana, 'Pruitt Home', '58 Test Terrace, Sampletown, WA 98000', true, 'Residence', 'flat', 16000, 'Biweekly', s_res) RETURNING id INTO p_dana;

  -- 1. Residential, hourly, paid by Venmo with a tip that waits for the office to assign.
  j_h1 := public._practice_job(_t, c_harper, p_harper, s_res, d0 - 21, '09:00', 2, 0, true, ARRAY[e1, e2]);
  i_h1 := public._auto_invoice_for_job(j_h1);
  PERFORM public._practice_send(i_h1, d0 - 20);
  pay := public._practice_pay(i_h1, 'venmo', d0 - 18, '@harper-ellison (practice)', 'Practice example: Venmo payment with an extra $20 tip', 2000);
  INSERT INTO public.tips (tenant_id, payment_id, invoice_id, job_id, client_id, employee_id, amount_cents, total_tip_cents,
      eligible_employee_ids, property_name, payment_method, clean_date, received_date, employee_released, distribution_status, source, note)
  VALUES (_t, pay, i_h1, j_h1, c_harper, NULL, 2000, 2000, '{}', 'Ellison Home', 'venmo', d0 - 21, d0 - 18,
      false, 'needs_review', 'payment_tip', 'Tip recorded with the payment — assign manually');

  -- 2. Overdue invoice.
  j := public._practice_job(_t, c_morgan, p_mhome, s_res, d0 - 40, '09:00', 3, 17500, true, ARRAY[e1, e2]);
  i_m1 := public._auto_invoice_for_job(j);
  PERFORM public._practice_send(i_m1, d0 - 38);

  -- 3. Paid by check, with a tip already assigned and paid out.
  j_d1 := public._practice_job(_t, c_dana, p_dana, s_res, d0 - 16, '10:00', 2.5, 16000, true, ARRAY[e3]);
  i_d1 := public._auto_invoice_for_job(j_d1);
  PERFORM public._practice_send(i_d1, d0 - 15);
  pay := public._practice_pay(i_d1, 'check', d0 - 9, '1042', 'Practice example: check payment with a $10 tip', 1000);
  INSERT INTO public.tips (tenant_id, payment_id, invoice_id, job_id, client_id, employee_id, amount_cents, total_tip_cents,
      eligible_employee_ids, property_name, payment_method, clean_date, received_date, employee_released, released_at,
      distribution_status, paid, paid_out_date, source, note)
  VALUES (_t, pay, i_d1, j_d1, c_dana, e3, 1000, 1000, ARRAY[e3], 'Pruitt Home', 'check', d0 - 16, d0 - 9,
      true, now(), 'paid', true, d0 - 5, 'payment_tip', 'Practice example: assigned to the cleaner and paid out');

  -- 4. Paid in cash, plus a cash tip handed to the cleaner.
  j_s1 := public._practice_job(_t, c_sam, p_sam, s_res, d0 - 12, '09:00', 2, 14000, true, ARRAY[e1]);
  i_s1 := public._auto_invoice_for_job(j_s1);
  PERFORM public._practice_send(i_s1, d0 - 12);
  PERFORM public._practice_pay(i_s1, 'cash', d0 - 12, NULL, 'Practice example: cash left on the counter', 0);
  INSERT INTO public.tips (tenant_id, client_id, job_id, employee_id, amount_cents, total_tip_cents, eligible_employee_ids,
      property_name, payment_method, clean_date, received_date, employee_released, distribution_status, source, note)
  VALUES (_t, c_sam, j_s1, e1, 1500, 1500, ARRAY[e1], 'Okafor Home', 'cash', d0 - 12, d0 - 12,
      true, 'pending_payroll', 'manual', 'Practice example: cash tip entered by the office');

  -- 5. Airbnb host with two properties billed separately; one paid by a simulated card.
  j := public._practice_job(_t, c_riley, p_drift, s_bnb, d0 - 10, '11:00', 2, 13500, true, ARRAY[e2]);
  i_r1 := public._auto_invoice_for_job(j);
  PERFORM public._practice_send(i_r1, d0 - 10);
  PERFORM public._practice_pay(i_r1, 'credit_card_external', d0 - 8, 'SIMULATED', 'Simulated card payment — practice mode, no card was charged', 0);
  j := public._practice_job(_t, c_riley, p_drift, s_bnb, d0 - 3, '11:00', 2, 13500, true, ARRAY[e2]);
  i_r2 := public._auto_invoice_for_job(j);
  PERFORM public._practice_send(i_r2, d0 - 3);
  j := public._practice_job(_t, c_riley, p_loft, s_bnb, d0 - 5, '11:00', 2, 12000, true, ARRAY[e3]);
  PERFORM public._auto_invoice_for_job(j);

  -- 6. Apartment move-outs: one sent with a custom due date, one still a draft.
  j := public._practice_job(_t, c_maple, p_maple, s_apt, d0 - 9, '09:00', 4, 28000, true, ARRAY[e1, e3], 'Apartment: 204');
  i_a1 := public._auto_invoice_for_job(j);
  PERFORM public._practice_send(i_a1, d0 - 8, d0 + 22);
  j := public._practice_job(_t, c_maple, p_maple, s_apt, d0 - 4, '09:00', 4, 28000, true, ARRAY[e1, e2], 'Apartment: 118');
  PERFORM public._auto_invoice_for_job(j);

  -- 7. Residential draft ready to send, and an archived draft to practise restoring.
  j := public._practice_job(_t, c_harper, p_harper, s_res, d0 - 7, '09:00', 2, 0, true, ARRAY[e1, e2]);
  PERFORM public._auto_invoice_for_job(j);
  j := public._practice_job(_t, c_morgan, p_mcabin, s_res, d0 - 6, '13:00', 3, 21000, true, ARRAY[e3]);
  i_m2 := public._auto_invoice_for_job(j);
  UPDATE public.invoices SET archived_at = now() WHERE id = i_m2;

  -- 8. A finished cleaning with no invoice yet (shows under Ready to Invoice).
  PERFORM public._practice_job(_t, c_dana, p_dana, s_res, d0 - 2, '10:00', 2.5, 16000, true, ARRAY[e3]);

  -- 9. Commercial client billed once a month: last month sent, this month in progress.
  FOR k IN 0..3 LOOP
    j := public._practice_job(_t, c_north, p_north, s_com, lm + 3 + k * 7, '18:00', 3, 18000, true, ARRAY[e3]);
    i_n := public._auto_invoice_for_job(j);
  END LOOP;
  PERFORM public._practice_send(i_n, (lm + interval '1 month' - interval '1 day')::date);
  FOREACH dd IN ARRAY ARRAY[d0 - 8, d0 - 1] LOOP
    IF dd >= date_trunc('month', d0)::date THEN
      j := public._practice_job(_t, c_north, p_north, s_com, dd, '18:00', 3, 18000, true, ARRAY[e3]);
      PERFORM public._auto_invoice_for_job(j);
    END IF;
  END LOOP;

  -- 10. Upcoming cleanings on the schedule.
  PERFORM public._practice_job(_t, c_riley, p_loft, s_bnb, d0 + 2, '11:00', 2, 12000, false, ARRAY[e3]);
  PERFORM public._practice_job(_t, c_sam, p_sam, s_res, d0 + 3, '09:00', 2, 14000, false, ARRAY[e1]);
  PERFORM public._practice_job(_t, c_maple, p_maple, s_apt, d0 + 5, '09:00', 4, 28000, false, ARRAY[e1, e2], 'Apartment: 310');
  PERFORM public._practice_job(_t, c_north, p_north, s_com, d0 + 6, '18:00', 3, 18000, false, ARRAY[e3]);
  PERFORM public._practice_job(_t, c_harper, p_harper, s_res, d0 + 7, '09:00', 2, 0, false, ARRAY[e1, e2]);
  UPDATE public.jobs SET published_at = now() WHERE tenant_id = _t AND status = 'scheduled';
END $fn$;
REVOKE ALL ON FUNCTION public.practice_seed(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.practice_seed(uuid) TO service_role;

-- Creates (once) and returns the practice business that belongs to a real business. Server only.
CREATE OR REPLACE FUNCTION public.ensure_practice_tenant(_real uuid)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE _p uuid; r public.tenants%ROWTYPE;
BEGIN
  SELECT * INTO r FROM public.tenants WHERE id = _real FOR UPDATE;
  IF NOT FOUND OR r.is_practice THEN RAISE EXCEPTION 'A practice business needs a real business to belong to.'; END IF;
  SELECT id INTO _p FROM public.tenants WHERE practice_of = _real;
  IF _p IS NOT NULL THEN RETURN _p; END IF;
  INSERT INTO public.tenants (name, slug, plan_tier, onboarding_completed, business_email, business_phone, address, timezone, locale,
      is_practice, practice_of, hourly_rate_cents, payment_terms_days, invoicing_activation_date, invoicing_activation_set_at,
      card_surcharge_enabled, ai_assistant_enabled, track_gps, logo_url, legal_name, primary_color,
      invoice_message_default, invoice_terms_default, invoice_footer)
  VALUES ('PRACTICE – ' || r.name, 'practice-' || substr(md5(_real::text), 1, 12), r.plan_tier, true,
      'practice@practice.invalid', '(360) 555-0100', '100 Practice Way, Sampletown, WA 98000', r.timezone, r.locale,
      true, _real, r.hourly_rate_cents, r.payment_terms_days, DATE '2020-01-01', now(),
      false, false, false, r.logo_url, 'PRACTICE – ' || COALESCE(r.legal_name, r.name), r.primary_color,
      r.invoice_message_default, r.invoice_terms_default, r.invoice_footer)
  RETURNING id INTO _p;
  PERFORM public.practice_seed(_p);
  RETURN _p;
END $fn$;
REVOKE ALL ON FUNCTION public.ensure_practice_tenant(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ensure_practice_tenant(uuid) TO service_role;

-- "Reset Practice Data": only from inside practice mode, only by an owner or manager.
CREATE OR REPLACE FUNCTION public.reset_practice_data()
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE _t uuid := public.current_tenant_id();
BEGIN
  IF auth.uid() IS NULL OR _t IS NULL OR NOT public.is_owner_or_manager() OR NOT public.is_practice_tenant(_t) THEN
    RAISE EXCEPTION 'Practice data can only be reset from inside Practice Mode.' USING ERRCODE = '42501';
  END IF;
  PERFORM public._practice_wipe(_t);
  PERFORM public.practice_seed(_t);
  RETURN jsonb_build_object('ok', true,
    'clients', (SELECT count(*) FROM public.clients WHERE tenant_id = _t),
    'invoices', (SELECT count(*) FROM public.invoices WHERE tenant_id = _t));
END $fn$;
REVOKE ALL ON FUNCTION public.reset_practice_data() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reset_practice_data() TO authenticated, service_role;
