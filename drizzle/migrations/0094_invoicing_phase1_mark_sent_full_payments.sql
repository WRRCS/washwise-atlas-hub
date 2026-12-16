
-- ===== Columns =====
ALTER TABLE public.invoices
  ADD COLUMN archived_at timestamptz,
  ADD COLUMN archived_by uuid,
  ADD COLUMN sent_by uuid,
  ADD COLUMN sent_method text,
  ADD COLUMN paid_cents integer NOT NULL DEFAULT 0,
  ADD COLUMN balance_cents integer NOT NULL DEFAULT 0;
ALTER TABLE public.invoices
  ADD CONSTRAINT invoices_sent_method_check CHECK (sent_method IS NULL OR sent_method IN ('email','text','email_text','marked'));

ALTER TABLE public.payments
  ADD COLUMN method text,
  ADD COLUMN received_date date,
  ADD COLUMN reference text,
  ADD COLUMN tip_cents integer NOT NULL DEFAULT 0,
  ADD COLUMN needs_review boolean NOT NULL DEFAULT false,
  ADD COLUMN review_reason text,
  ADD COLUMN request_id uuid;
ALTER TABLE public.payments ADD CONSTRAINT payments_tip_cents_check CHECK (tip_cents >= 0);
CREATE UNIQUE INDEX payments_request_id_key ON public.payments(request_id) WHERE request_id IS NOT NULL;

ALTER TABLE public.clients
  ADD COLUMN preferred_payment_method text,
  ADD COLUMN preferred_delivery text,
  ADD COLUMN billing_email text,
  ADD COLUMN billing_phone text,
  ADD COLUMN combine_properties boolean NOT NULL DEFAULT true,
  ADD COLUMN invoice_reminders boolean NOT NULL DEFAULT false;
GRANT SELECT (preferred_payment_method, preferred_delivery, combine_properties, invoice_reminders) ON public.clients TO authenticated;
GRANT UPDATE (preferred_payment_method, preferred_delivery, billing_email, billing_phone, combine_properties, invoice_reminders) ON public.clients TO authenticated;

ALTER TABLE public.tenants
  ADD COLUMN card_surcharge_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN card_surcharge_bp integer NOT NULL DEFAULT 300;
ALTER TABLE public.tenants ADD CONSTRAINT tenants_card_surcharge_bp_check CHECK (card_surcharge_bp BETWEEN 0 AND 300);

CREATE INDEX invoices_tenant_status_idx ON public.invoices(tenant_id, status) WHERE archived_at IS NULL;
CREATE INDEX invoices_client_idx ON public.invoices(client_id);
CREATE INDEX invoices_job_idx ON public.invoices(job_id);

-- ===== Balance kept on the invoice =====
CREATE OR REPLACE FUNCTION public.tg_invoice_balance()
RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public' AS $fn$
BEGIN
  NEW.balance_cents := CASE WHEN NEW.status IN ('paid','cancelled','void') THEN 0
    ELSE GREATEST(COALESCE(NEW.total_cents, 0) - COALESCE(NEW.paid_cents, 0), 0) END;
  RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION public.tg_invoice_balance() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_0_invoice_balance BEFORE INSERT OR UPDATE ON public.invoices
  FOR EACH ROW EXECUTE FUNCTION public.tg_invoice_balance();

UPDATE public.invoices i SET paid_cents = CASE
    WHEN i.status = 'paid' THEN GREATEST(i.total_cents, COALESCE((SELECT sum(p.amount_cents) FROM public.payments p WHERE p.invoice_id = i.id AND p.status = 'succeeded'), 0))
    ELSE COALESCE((SELECT sum(p.amount_cents) FROM public.payments p WHERE p.invoice_id = i.id AND p.status = 'succeeded'), 0) END;
UPDATE public.payments SET received_date = (COALESCE(processed_at, created_at) AT TIME ZONE 'America/Los_Angeles')::date WHERE received_date IS NULL;

-- ===== "Invoice ready" phone notice: never automatic =====
CREATE OR REPLACE FUNCTION public.tg_enqueue_push_invoice()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
BEGIN
  -- Changing an invoice's status (including Mark as Sent) never contacts the client.
  RETURN NEW;
END $fn$;

-- ===== A payment only marks the invoice paid when it covers the full balance =====
CREATE OR REPLACE FUNCTION public.tg_payment_mark_invoice_paid()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE _paid bigint; _total int; _status public.invoice_status;
BEGIN
  SELECT total_cents, status INTO _total, _status FROM public.invoices WHERE id = NEW.invoice_id FOR UPDATE;
  IF NOT FOUND THEN RETURN NEW; END IF;
  SELECT COALESCE(sum(amount_cents), 0) INTO _paid FROM public.payments WHERE invoice_id = NEW.invoice_id AND status = 'succeeded';
  UPDATE public.invoices SET paid_cents = _paid WHERE id = NEW.invoice_id AND paid_cents IS DISTINCT FROM _paid AND status <> 'paid';
  IF NEW.status = 'succeeded' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'succeeded') THEN
    IF _status = 'paid' THEN
      UPDATE public.payments SET needs_review = true,
        review_reason = 'Payment received for an invoice that was already paid'
       WHERE id = NEW.id;
    ELSIF _paid >= COALESCE(_total, 0) THEN
      UPDATE public.invoices
         SET status = 'paid', paid_at = COALESCE(NEW.processed_at, now()), paid_cents = _paid
       WHERE id = NEW.invoice_id;
      IF _paid > COALESCE(_total, 0) THEN
        UPDATE public.payments SET needs_review = true,
          review_reason = 'Paid $' || to_char(_paid / 100.0, 'FM999999990.00') || ' against an invoice total of $' || to_char(_total / 100.0, 'FM999999990.00')
         WHERE id = NEW.id;
      END IF;
    ELSE
      UPDATE public.payments SET needs_review = true,
        review_reason = 'Paid $' || to_char(_paid / 100.0, 'FM999999990.00') || ' — less than the invoice total of $' || to_char(_total / 100.0, 'FM999999990.00') || '. Invoice left unpaid.'
       WHERE id = NEW.id;
    END IF;
  END IF;
  RETURN NEW;
END $fn$;

-- ===== Mark as Sent: no client contact of any kind =====
CREATE OR REPLACE FUNCTION public.mark_invoice_sent(_invoice uuid, _issue_date date DEFAULT NULL, _terms_days integer DEFAULT NULL, _due_date date DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE inv public.invoices%ROWTYPE; _issue date; _terms int; _due date;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_owner_or_manager() THEN
    RAISE EXCEPTION 'Only owners and managers can mark invoices as sent.' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO inv FROM public.invoices WHERE id = _invoice AND tenant_id = public.current_tenant_id() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Invoice not found'; END IF;
  IF inv.archived_at IS NOT NULL THEN RAISE EXCEPTION 'This draft is archived. Restore it first.'; END IF;
  IF inv.status <> 'draft' THEN RAISE EXCEPTION 'Only a draft invoice can be marked as sent.'; END IF;
  IF COALESCE(inv.total_cents, 0) <= 0 THEN RAISE EXCEPTION 'This invoice has no amount yet. Add a price before marking it as sent.'; END IF;
  _issue := COALESCE(_issue_date, (now() AT TIME ZONE 'America/Los_Angeles')::date);
  _terms := COALESCE(_terms_days, inv.payment_terms_days, 14);
  IF _terms < 0 OR _terms > 365 THEN RAISE EXCEPTION 'Payment terms must be between 0 and 365 days.'; END IF;
  _due := COALESCE(_due_date, _issue + _terms);
  IF _due < _issue THEN RAISE EXCEPTION 'The due date cannot be before the issue date.'; END IF;
  UPDATE public.invoices
     SET status = 'sent', sent_at = now(), sent_by = auth.uid(), sent_method = 'marked',
         issue_date = _issue, due_date = _due,
         payment_terms_days = CASE WHEN _due = _issue + _terms THEN _terms ELSE NULL END
   WHERE id = inv.id;
  INSERT INTO public.activity_log (tenant_id, actor_id, action_type, entity_type, entity_id, description)
  VALUES (inv.tenant_id, auth.uid(), 'invoice_marked_sent', 'invoice', inv.id,
    'Invoice ' || inv.number || ' marked as sent for ' || public._client_name(inv.client_id) || ' — nothing was sent to the client');
  RETURN jsonb_build_object('ok', true, 'issue_date', _issue, 'due_date', _due);
END $fn$;
REVOKE ALL ON FUNCTION public.mark_invoice_sent(uuid, date, integer, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_invoice_sent(uuid, date, integer, date) TO authenticated, service_role;

-- ===== Record a full payment (never partial), with an optional separate tip =====
CREATE OR REPLACE FUNCTION public.record_invoice_payment(_invoice uuid, _amount_cents integer, _method text, _received date,
  _reference text DEFAULT NULL, _note text DEFAULT NULL, _tip_cents integer DEFAULT 0, _request_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE inv public.invoices%ROWTYPE; _bal int; _pid uuid; _today date := (now() AT TIME ZONE 'America/Los_Angeles')::date;
  _tip int := COALESCE(_tip_cents, 0); _when timestamptz; _prop text; _clean date;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_owner_or_manager() THEN
    RAISE EXCEPTION 'Only owners and managers can record payments.' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO inv FROM public.invoices WHERE id = _invoice AND tenant_id = public.current_tenant_id() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Invoice not found'; END IF;
  IF _request_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.payments WHERE request_id = _request_id) THEN
    RETURN jsonb_build_object('ok', true, 'duplicate', true);
  END IF;
  IF inv.archived_at IS NOT NULL THEN RAISE EXCEPTION 'This draft is archived. Restore it first.'; END IF;
  IF inv.status = 'paid' THEN RAISE EXCEPTION 'This invoice is already paid. No second payment was recorded.'; END IF;
  IF inv.status IN ('cancelled', 'void') THEN RAISE EXCEPTION 'This invoice was voided and cannot take a payment.'; END IF;
  IF _method IS NULL OR _method NOT IN ('venmo','check','cash','credit_card_external','debit_card_external','bank_transfer','other') THEN
    RAISE EXCEPTION 'Choose a payment method.';
  END IF;
  IF _received IS NULL OR _received > _today THEN RAISE EXCEPTION 'The payment date cannot be in the future.'; END IF;
  IF _tip < 0 THEN RAISE EXCEPTION 'The tip cannot be negative.'; END IF;
  -- The card surcharge only applies to cards charged through the app.
  IF COALESCE(inv.surcharge_cents, 0) > 0 THEN
    UPDATE public.invoices
       SET total_cents = total_cents - surcharge_cents, amount_cents = total_cents - surcharge_cents,
           surcharge_cents = 0, card_surcharge = false
     WHERE id = inv.id
     RETURNING * INTO inv;
  END IF;
  _bal := GREATEST(COALESCE(inv.total_cents, 0) - COALESCE(inv.paid_cents, 0), 0);
  IF _bal <= 0 THEN RAISE EXCEPTION 'This invoice has no balance to pay.'; END IF;
  IF _amount_cents IS NULL OR _amount_cents < _bal THEN
    RAISE EXCEPTION 'Partial payments are not accepted. The full balance of $% must be recorded.', to_char(_bal / 100.0, 'FM999999990.00');
  END IF;
  IF _amount_cents > _bal THEN
    RAISE EXCEPTION 'The payment is more than the balance of $%. Enter anything extra in the Tip box.', to_char(_bal / 100.0, 'FM999999990.00');
  END IF;
  _when := CASE WHEN _received = _today THEN now()
                ELSE (_received::timestamp + time '12:00') AT TIME ZONE 'America/Los_Angeles' END;
  INSERT INTO public.payments (tenant_id, invoice_id, provider, amount_cents, surcharge_cents, net_to_business_cents, status,
      processed_at, note, recorded_by, method, received_date, reference, tip_cents, request_id)
  VALUES (inv.tenant_id, inv.id, CASE WHEN _method = 'venmo' THEN 'venmo'::public.payment_provider ELSE 'manual'::public.payment_provider END,
      _amount_cents, 0, _amount_cents, 'succeeded', _when, NULLIF(btrim(COALESCE(_note, '')), ''), auth.uid(),
      _method, _received, NULLIF(btrim(COALESCE(_reference, '')), ''), _tip, _request_id)
  RETURNING id INTO _pid;
  IF _tip > 0 THEN
    SELECT COALESCE(cp.label, j.service_location_label), (j.scheduled_start AT TIME ZONE 'America/Los_Angeles')::date
      INTO _prop, _clean
      FROM public.jobs j LEFT JOIN public.client_properties cp ON cp.id = j.property_id
     WHERE j.id = inv.job_id;
    -- Held for the office: never split, never shown to cleaners, never revenue.
    INSERT INTO public.tips (tenant_id, payment_id, invoice_id, job_id, client_id, employee_id, amount_cents,
        total_tip_cents, eligible_employee_ids, property_name, payment_method, clean_date, received_date,
        employee_released, distribution_status, source, note)
    VALUES (inv.tenant_id, _pid, inv.id, inv.job_id, inv.client_id, NULL, _tip, _tip, '{}', _prop, _method, _clean, _received,
        false, 'needs_review', 'payment_tip', 'Tip recorded with the payment — assign manually');
  END IF;
  RETURN jsonb_build_object('ok', true, 'payment_id', _pid, 'applied_cents', _amount_cents, 'tip_cents', _tip);
END $fn$;
REVOKE ALL ON FUNCTION public.record_invoice_payment(uuid, integer, text, date, text, text, integer, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_invoice_payment(uuid, integer, text, date, text, text, integer, uuid) TO authenticated, service_role;

-- ===== One-time clean-up of old drafts (reversible) =====
CREATE OR REPLACE FUNCTION public.archive_draft_invoices(_cutoff date, _expected_count integer DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE _tid uuid := public.current_tenant_id(); _n int; _cents bigint;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_owner() THEN
    RAISE EXCEPTION 'Only an owner can archive draft invoices.' USING ERRCODE = '42501';
  END IF;
  IF _cutoff IS NULL THEN RAISE EXCEPTION 'Choose a cutoff date.'; END IF;
  SELECT count(*), COALESCE(sum(total_cents), 0) INTO _n, _cents FROM (
    SELECT i.total_cents FROM public.invoices i
     WHERE i.tenant_id = _tid AND i.status = 'draft' AND i.archived_at IS NULL AND i.paid_cents = 0
       AND i.issue_date <= _cutoff
       AND NOT EXISTS (SELECT 1 FROM public.payments p WHERE p.invoice_id = i.id AND p.status = 'succeeded')
     FOR UPDATE) x;
  IF _expected_count IS NOT NULL AND _expected_count <> _n THEN
    RAISE EXCEPTION 'The list of drafts changed since you reviewed it (% now). Review it again before archiving.', _n;
  END IF;
  UPDATE public.invoices i SET archived_at = now(), archived_by = auth.uid()
   WHERE i.tenant_id = _tid AND i.status = 'draft' AND i.archived_at IS NULL AND i.paid_cents = 0
     AND i.issue_date <= _cutoff
     AND NOT EXISTS (SELECT 1 FROM public.payments p WHERE p.invoice_id = i.id AND p.status = 'succeeded');
  IF _n > 0 THEN
    INSERT INTO public.activity_log (tenant_id, actor_id, action_type, entity_type, entity_id, description)
    VALUES (_tid, auth.uid(), 'invoice_drafts_archived', 'invoice', NULL,
      _n || ' draft invoice' || CASE WHEN _n = 1 THEN '' ELSE 's' END || ' dated through ' || to_char(_cutoff, 'FMMonth FMDD, YYYY') || ' archived');
  END IF;
  RETURN jsonb_build_object('count', _n, 'cents', _cents);
END $fn$;
REVOKE ALL ON FUNCTION public.archive_draft_invoices(date, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.archive_draft_invoices(date, integer) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.restore_archived_invoices(_ids uuid[] DEFAULT NULL)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE _n int;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_owner_or_manager() THEN
    RAISE EXCEPTION 'Only owners and managers can restore invoices.' USING ERRCODE = '42501';
  END IF;
  UPDATE public.invoices SET archived_at = NULL, archived_by = NULL
   WHERE tenant_id = public.current_tenant_id() AND archived_at IS NOT NULL AND (_ids IS NULL OR id = ANY(_ids));
  GET DIAGNOSTICS _n = ROW_COUNT;
  RETURN _n;
END $fn$;
REVOKE ALL ON FUNCTION public.restore_archived_invoices(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.restore_archived_invoices(uuid[]) TO authenticated, service_role;

-- ===== Completed cleanings that never got an invoice (review only) =====
CREATE OR REPLACE FUNCTION public.uninvoiced_completed_jobs()
RETURNS TABLE(job_id uuid, scheduled_start timestamptz, client_id uuid, client_name text, property_label text, service_name text, price_cents integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $fn$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_owner_or_manager() THEN
    RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT j.id, j.scheduled_start, j.client_id, public._client_name(j.client_id),
         COALESCE(cp.label, j.service_location_label), s.name, j.price_cents
    FROM public.jobs j
    LEFT JOIN public.client_properties cp ON cp.id = j.property_id
    LEFT JOIN public.service_types s ON s.id = j.service_type_id
   WHERE j.tenant_id = public.current_tenant_id() AND j.status = 'completed'
     AND NOT EXISTS (SELECT 1 FROM public.invoices i WHERE i.job_id = j.id)
     AND NOT EXISTS (SELECT 1 FROM public.invoice_line_items l WHERE l.job_id = j.id)
   ORDER BY j.scheduled_start DESC
   LIMIT 500;
END $fn$;
REVOKE ALL ON FUNCTION public.uninvoiced_completed_jobs() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.uninvoiced_completed_jobs() TO authenticated, service_role;

-- ===== Billing contact (owners and managers only) =====
CREATE OR REPLACE FUNCTION public.client_billing_contact(_client uuid)
RETURNS TABLE(billing_email text, billing_phone text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $fn$
  SELECT c.billing_email, c.billing_phone FROM public.clients c
   WHERE c.id = _client AND c.tenant_id = public.current_tenant_id() AND public.is_owner_or_manager();
$fn$;
REVOKE ALL ON FUNCTION public.client_billing_contact(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.client_billing_contact(uuid) TO authenticated, service_role;

-- ===== Invoice overview figures =====
CREATE OR REPLACE FUNCTION public.invoice_overview(_paid_from date, _paid_to date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE _tid uuid := public.current_tenant_id(); _today date := (now() AT TIME ZONE 'America/Los_Angeles')::date; _out jsonb;
BEGIN
  IF auth.uid() IS NULL OR _tid IS NULL OR NOT public.is_owner_or_manager() THEN
    RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
  END IF;
  WITH inv AS (
    SELECT i.status, i.total_cents, i.balance_cents, i.issue_date, i.due_date,
           (i.paid_at AT TIME ZONE 'America/Los_Angeles')::date AS paid_on,
           (NULLIF(btrim(COALESCE(c.company_name, '')), '') IS NOT NULL
             OR EXISTS (SELECT 1 FROM public.client_properties p WHERE p.client_id = i.client_id
                         AND p.property_type ~* 'commerc|commerical|office|laundry|storage|apartment')) AS commercial
      FROM public.invoices i LEFT JOIN public.clients c ON c.id = i.client_id
     WHERE i.tenant_id = _tid AND i.archived_at IS NULL
  )
  SELECT jsonb_build_object(
    'today', _today,
    'past_due', jsonb_build_object('count', count(*) FILTER (WHERE status IN ('sent','overdue') AND due_date < _today),
       'cents', COALESCE(sum(balance_cents) FILTER (WHERE status IN ('sent','overdue') AND due_date < _today), 0)),
    'not_due', jsonb_build_object('count', count(*) FILTER (WHERE status IN ('sent','overdue') AND (due_date IS NULL OR due_date >= _today)),
       'cents', COALESCE(sum(balance_cents) FILTER (WHERE status IN ('sent','overdue') AND (due_date IS NULL OR due_date >= _today)), 0)),
    'draft', jsonb_build_object('count', count(*) FILTER (WHERE status = 'draft'),
       'cents', COALESCE(sum(total_cents) FILTER (WHERE status = 'draft'), 0)),
    'paid', jsonb_build_object('count', count(*) FILTER (WHERE status = 'paid' AND paid_on BETWEEN _paid_from AND _paid_to),
       'cents', COALESCE(sum(total_cents) FILTER (WHERE status = 'paid' AND paid_on BETWEEN _paid_from AND _paid_to), 0)),
    'issued_30', jsonb_build_object('count', count(*) FILTER (WHERE status IN ('sent','overdue','paid') AND issue_date > _today - 30 AND issue_date <= _today),
       'cents', COALESCE(sum(total_cents) FILTER (WHERE status IN ('sent','overdue','paid') AND issue_date > _today - 30 AND issue_date <= _today), 0)),
    'avg_days_residential', round(avg(GREATEST(paid_on - issue_date, 0)) FILTER (WHERE status = 'paid' AND paid_on IS NOT NULL AND NOT commercial), 1),
    'avg_days_commercial', round(avg(GREATEST(paid_on - issue_date, 0)) FILTER (WHERE status = 'paid' AND paid_on IS NOT NULL AND commercial), 1)
  ) INTO _out FROM inv;
  RETURN _out;
END $fn$;
REVOKE ALL ON FUNCTION public.invoice_overview(date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.invoice_overview(date, date) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.tg_auto_invoice_on_complete()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _svc_name text; _invoice_id uuid; _number text; _svc_date date; _terms int;
  _monthly boolean; _month date; _sort int; _hourly boolean; _rate int; _unit int; _hrs numeric;
  _prop_label text; _prop_address text; _details text;
  _msg text; _terms_text text; _prop_rate int;
  _today date := (now() AT TIME ZONE 'America/Los_Angeles')::date; _combine boolean := true; _apt text;
BEGIN
  IF NEW.status = 'completed' AND (OLD.status IS DISTINCT FROM 'completed') THEN
    IF EXISTS (SELECT 1 FROM public.invoices WHERE job_id = NEW.id)
       OR EXISTS (SELECT 1 FROM public.invoice_line_items WHERE job_id = NEW.id) THEN
      RETURN NEW;
    END IF;
    SELECT name INTO _svc_name FROM public.service_types WHERE id = NEW.service_type_id;
    _svc_date := (NEW.scheduled_start AT TIME ZONE 'America/Los_Angeles')::date;
    SELECT COALESCE((SELECT c.payment_terms_days FROM public.clients c WHERE c.id = NEW.client_id),
             (SELECT t.payment_terms_days FROM public.tenants t WHERE t.id = NEW.tenant_id), 14) INTO _terms;
    SELECT COALESCE(c.bill_monthly, false), COALESCE(c.combine_properties, true) INTO _monthly, _combine FROM public.clients c WHERE c.id = NEW.client_id;
    _monthly := COALESCE(_monthly, false); _combine := COALESCE(_combine, true);
    _apt := NULLIF(btrim(substring(NEW.notes from '(?in)^\s*Apartment:\s*([^\n]+?)\s*$')), '');
    SELECT t.invoice_message_default, t.invoice_terms_default INTO _msg, _terms_text
      FROM public.tenants t WHERE t.id = NEW.tenant_id;
    IF NEW.property_id IS NOT NULL THEN
      SELECT p.label, p.address, CASE WHEN p.pricing_type = 'hourly' AND COALESCE(p.price_cents,0) > 0 THEN p.price_cents END
        INTO _prop_label, _prop_address, _prop_rate
        FROM public.client_properties p
        WHERE p.id = NEW.property_id AND p.client_id = NEW.client_id AND p.tenant_id = NEW.tenant_id;
    END IF;
    _details := NULLIF(trim(both ' ' from
      concat_ws(' — ', NULLIF(COALESCE(_prop_label, ''), ''), CASE WHEN _apt IS NOT NULL THEN 'Apt ' || _apt END, NULLIF(replace(COALESCE(_prop_address, ''), E'\n', ', '), ''))), '');
    _hourly := COALESCE(NEW.price_cents, 0) = 0;
    SELECT COALESCE(hourly_rate_cents, 4500) INTO _rate FROM public.tenants WHERE id = NEW.tenant_id;
    _rate := COALESCE(_prop_rate, _rate, 4500);
    _unit := CASE WHEN _hourly THEN _rate ELSE NEW.price_cents END;
    _hrs := CASE WHEN _hourly THEN 0 ELSE NULL END;

    IF _monthly THEN
      _month := date_trunc('month', _svc_date)::date;
      SELECT id INTO _invoice_id FROM public.invoices
        WHERE client_id = NEW.client_id AND bundle_month = _month AND status = 'draft' AND archived_at IS NULL
          AND (_combine OR property_id IS NOT DISTINCT FROM NEW.property_id) ORDER BY created_at LIMIT 1;
      IF _invoice_id IS NULL THEN
        _number := public.next_invoice_number(NEW.tenant_id, (_month + interval '1 month' - interval '1 day')::date);
        INSERT INTO public.invoices (tenant_id, client_id, job_id, number, status, amount_cents, subtotal_cents, surcharge_cents, total_cents,
          currency, issue_date, due_date, payment_terms_days, cleanings_count, bundle_month,
          subject, client_message, terms_text, property_id)
        VALUES (NEW.tenant_id, NEW.client_id, NULL, _number, 'draft', 0, 0, 0, 0, 'usd',
          (_month + interval '1 month' - interval '1 day')::date,
          (_month + interval '1 month' - interval '1 day' + (_terms || ' days')::interval)::date, _terms, 0, _month,
          'Monthly cleaning services', _msg, _terms_text, NEW.property_id)
        RETURNING id INTO _invoice_id;
      END IF;
      SELECT COALESCE(max(sort_order) + 1, 0) INTO _sort FROM public.invoice_line_items WHERE invoice_id = _invoice_id;
    ELSE
      _number := public.next_invoice_number(NEW.tenant_id, _today);
      INSERT INTO public.invoices (tenant_id, client_id, job_id, number, status, amount_cents, subtotal_cents, surcharge_cents, total_cents,
        currency, issue_date, due_date, payment_terms_days,
        subject, property_id, client_message, terms_text)
      VALUES (NEW.tenant_id, NEW.client_id, NEW.id, _number, 'draft', 0, 0, 0, 0, 'usd',
        _today, _today + _terms, _terms,
        COALESCE(_svc_name, 'For Services Rendered'), NEW.property_id, _msg, _terms_text)
      RETURNING id INTO _invoice_id;
      _sort := 0;
    END IF;

    INSERT INTO public.invoice_line_items (invoice_id, tenant_id, job_id, description, details, quantity, unit_price_cents, line_total_cents, service_date, sort_order, hours)
    VALUES (_invoice_id, NEW.tenant_id, NEW.id,
      COALESCE(_svc_name, 'Cleaning') || ' — ' || to_char(_svc_date, 'FMMonth FMDD, YYYY'),
      _details,
      1, _unit, CASE WHEN _hourly THEN 0 ELSE _unit END, _svc_date, _sort, _hrs);
    IF _hourly THEN PERFORM public.recalc_job_hours(NEW.id); END IF;
    PERFORM public.recalc_invoice_totals(_invoice_id);
    IF _monthly THEN
      UPDATE public.invoices SET cleanings_count = (SELECT count(*) FROM public.invoice_line_items WHERE invoice_id = _invoice_id) WHERE id = _invoice_id;
      -- The month-end invoice names its property only while every cleaning on it is at that property.
      UPDATE public.invoices SET property_id = NULL WHERE id = _invoice_id AND property_id IS DISTINCT FROM NEW.property_id;
    END IF;
  END IF;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.report_client_balances()
 RETURNS TABLE(client_id uuid, client_name text, email text, phone text, invoiced_cents bigint, paid_cents bigint, balance_cents bigint, late_balance_cents bigint, invoice_count bigint, last_invoice_date date, last_paid_at timestamp with time zone, avg_payment_days numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _tid uuid; _cpni boolean;
BEGIN
  PERFORM public._reports_guard();
  _tid := public.current_tenant_id();
  _cpni := public._reports_can_cpni();
  RETURN QUERY
  WITH inv AS (
    SELECT i.client_id,
           SUM(i.total_cents)::bigint AS invoiced,
           SUM(CASE WHEN i.status = 'paid' THEN i.total_cents ELSE 0 END)::bigint AS paid,
           SUM(CASE WHEN i.status IN ('sent','overdue') THEN i.total_cents ELSE 0 END)::bigint AS outstanding,
           SUM(CASE WHEN i.status = 'overdue' OR (i.status = 'sent' AND i.due_date < (now() AT TIME ZONE 'America/Los_Angeles')::date)
                    THEN i.total_cents ELSE 0 END)::bigint AS late,
           COUNT(*)::bigint AS cnt,
           MAX(i.issue_date) AS last_inv,
           MAX(i.paid_at) AS last_paid,
           AVG(CASE WHEN i.paid_at IS NOT NULL
                    THEN EXTRACT(EPOCH FROM (i.paid_at - i.issue_date::timestamptz)) / 86400.0 END)::numeric AS avg_days
      FROM public.invoices i
     WHERE i.tenant_id = _tid AND i.status NOT IN ('cancelled','void') AND i.archived_at IS NULL
     GROUP BY i.client_id
  )
  SELECT c.id,
         COALESCE(NULLIF(TRIM(COALESCE(c.first_name,'') || ' ' || COALESCE(c.last_name,'')), ''), 'Unknown'),
         CASE WHEN _cpni THEN c.email END,
         CASE WHEN _cpni THEN c.phone END,
         COALESCE(inv.invoiced,0), COALESCE(inv.paid,0),
         COALESCE(inv.outstanding,0), COALESCE(inv.late,0),
         COALESCE(inv.cnt,0), inv.last_inv, inv.last_paid, ROUND(COALESCE(inv.avg_days,0), 1)
    FROM public.clients c
    LEFT JOIN inv ON inv.client_id = c.id
   WHERE c.tenant_id = _tid
   ORDER BY COALESCE(inv.outstanding,0) DESC, 2;
END $function$;

CREATE OR REPLACE FUNCTION public.report_invoices(_from date, _to date)
 RETURNS TABLE(id uuid, number text, client_id uuid, client_name text, client_email text, client_phone text, billing_address text, status text, subtotal_cents bigint, total_cents bigint, paid_cents bigint, issue_date date, due_date date, sent_at timestamp with time zone, paid_at timestamp with time zone, job_id uuid)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _tid uuid; _cpni boolean;
BEGIN
  PERFORM public._reports_guard();
  _tid := public.current_tenant_id();
  _cpni := public._reports_can_cpni();
  RETURN QUERY
  SELECT i.id, i.number, i.client_id, public._client_name(i.client_id),
         CASE WHEN _cpni THEN c.email END,
         CASE WHEN _cpni THEN c.phone END,
         CASE WHEN _cpni THEN c.billing_address END,
         i.status::text, i.subtotal_cents::bigint, i.total_cents::bigint,
         COALESCE((SELECT SUM(p.amount_cents) FROM public.payments p
                    WHERE p.invoice_id = i.id AND p.status = 'succeeded'), 0)::bigint,
         i.issue_date, i.due_date, i.sent_at, i.paid_at, i.job_id
    FROM public.invoices i
    LEFT JOIN public.clients c ON c.id = i.client_id
   WHERE i.tenant_id = _tid AND i.archived_at IS NULL AND i.issue_date BETWEEN _from AND _to
   ORDER BY i.issue_date DESC, i.created_at DESC;
END $function$;

CREATE OR REPLACE FUNCTION public.report_transactions(_from date, _to date)
 RETURNS TABLE(kind text, occurred_on date, client_id uuid, client_name text, invoice_id uuid, invoice_number text, job_id uuid, method text, amount_cents bigint, status text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _tid uuid;
BEGIN
  PERFORM public._reports_guard();
  _tid := public.current_tenant_id();
  RETURN QUERY
  SELECT 'invoice'::text, i.issue_date, i.client_id, public._client_name(i.client_id),
         i.id, i.number, i.job_id, NULL::text, i.total_cents::bigint, i.status::text
    FROM public.invoices i
   WHERE i.tenant_id = _tid AND i.archived_at IS NULL AND i.issue_date BETWEEN _from AND _to
  UNION ALL
  SELECT 'payment'::text, (p.processed_at AT TIME ZONE 'America/Los_Angeles')::date, i.client_id, public._client_name(i.client_id),
         i.id, i.number, i.job_id, p.provider::text, (-p.amount_cents)::bigint, p.status::text
    FROM public.payments p
    JOIN public.invoices i ON i.id = p.invoice_id
   WHERE p.tenant_id = _tid AND p.processed_at IS NOT NULL
     AND (p.processed_at AT TIME ZONE 'America/Los_Angeles')::date BETWEEN _from AND _to
   ORDER BY 2 DESC;
END $function$;

CREATE OR REPLACE FUNCTION public.report_client_account(_client_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _tid uuid; _cpni boolean; _c public.clients%ROWTYPE;
BEGIN
  PERFORM public._reports_guard();
  _tid := public.current_tenant_id();
  _cpni := public._reports_can_cpni();
  SELECT * INTO _c FROM public.clients WHERE id = _client_id AND tenant_id = _tid;
  IF NOT FOUND THEN RAISE EXCEPTION 'Client not found'; END IF;

  RETURN jsonb_build_object(
    'client', jsonb_build_object(
      'id', _c.id,
      'name', COALESCE(NULLIF(TRIM(COALESCE(_c.first_name,'') || ' ' || COALESCE(_c.last_name,'')), ''), 'Unknown'),
      'first_name', _c.first_name, 'last_name', _c.last_name,
      'service_address', _c.service_address,
      'is_active', _c.is_active, 'is_airbnb_host', _c.is_airbnb_host,
      'created_at', _c.created_at,
      'email', CASE WHEN _cpni THEN _c.email END,
      'phone', CASE WHEN _cpni THEN _c.phone END,
      'billing_address', CASE WHEN _cpni THEN _c.billing_address END,
      'cpni_visible', _cpni
    ),
    'sop', _c.client_sop,
    'specs', COALESCE((SELECT to_jsonb(ps.*) FROM public.property_specs ps WHERE ps.client_id = _c.id LIMIT 1), 'null'::jsonb),
    'properties', COALESCE((SELECT jsonb_agg(to_jsonb(cp.*) ORDER BY cp.is_primary DESC, cp.label)
                              FROM public.client_properties cp WHERE cp.client_id = _c.id), '[]'::jsonb),
    'notes', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', cn.id, 'note', cn.note, 'created_at', cn.created_at) ORDER BY cn.created_at DESC)
                         FROM public.client_notes cn WHERE cn.client_id = _c.id), '[]'::jsonb),
    'jobs', COALESCE((SELECT jsonb_agg(jsonb_build_object(
              'id', j.id, 'status', j.status, 'scheduled_start', j.scheduled_start, 'scheduled_end', j.scheduled_end,
              'actual_start', j.actual_start, 'actual_end', j.actual_end,
              'service_name', st.name, 'price_cents', j.price_cents,
              'crew', COALESCE((SELECT string_agg(pr.full_name, ', ') FROM public.job_employees je
                                  JOIN public.profiles pr ON pr.id = je.employee_id WHERE je.job_id = j.id), '')
            ) ORDER BY j.scheduled_start DESC)
            FROM public.jobs j LEFT JOIN public.service_types st ON st.id = j.service_type_id
           WHERE j.client_id = _c.id), '[]'::jsonb),
    'invoices', COALESCE((SELECT jsonb_agg(jsonb_build_object(
              'id', i.id, 'number', i.number, 'status', i.status, 'total_cents', i.total_cents,
              'issue_date', i.issue_date, 'due_date', i.due_date, 'paid_at', i.paid_at
            ) ORDER BY i.issue_date DESC)
            FROM public.invoices i WHERE i.client_id = _c.id AND i.archived_at IS NULL), '[]'::jsonb),
    'payments', COALESCE((SELECT jsonb_agg(jsonb_build_object(
              'id', p.id, 'provider', p.provider, 'amount_cents', p.amount_cents, 'status', p.status,
              'processed_at', p.processed_at, 'note', p.note, 'invoice_number', i.number
            ) ORDER BY p.processed_at DESC NULLS LAST)
            FROM public.payments p JOIN public.invoices i ON i.id = p.invoice_id
           WHERE i.client_id = _c.id), '[]'::jsonb),
    'communications', COALESCE((SELECT jsonb_agg(x ORDER BY x->>'at' DESC) FROM (
              SELECT jsonb_build_object('at', COALESCE(n.sent_at, n.scheduled_for), 'channel', n.channel::text,
                                        'direction', 'out', 'subject', COALESCE(n.payload->>'subject', n.template_name),
                                        'status', n.status::text) AS x
                FROM public.notifications n
               WHERE n.tenant_id = _tid AND n.recipient_type = 'client' AND n.recipient_id = _c.id
               UNION ALL
              SELECT jsonb_build_object('at', s.created_at, 'channel', 'sms', 'direction', s.direction,
                                        'subject', LEFT(COALESCE(s.body,''), 140), 'status', COALESCE(s.status,''))
                FROM public.sms_messages s WHERE s.client_id = _c.id
               UNION ALL
              SELECT jsonb_build_object('at', m.created_at, 'channel', 'portal',
                                        'direction', CASE WHEN m.sender_type='client' THEN 'in' ELSE 'out' END,
                                        'subject', LEFT(COALESCE(m.body,''), 140),
                                        'status', CASE WHEN m.read_at IS NULL THEN 'unread' ELSE 'read' END)
                FROM public.client_messages m WHERE m.client_id = _c.id
            ) q), '[]'::jsonb),
    'totals', jsonb_build_object(
      'invoiced_cents', COALESCE((SELECT SUM(i.total_cents) FROM public.invoices i WHERE i.client_id = _c.id AND i.status NOT IN ('cancelled','void') AND i.archived_at IS NULL), 0),
      'paid_cents', COALESCE((SELECT SUM(i.total_cents) FROM public.invoices i WHERE i.client_id = _c.id AND i.status = 'paid'), 0),
      'outstanding_cents', COALESCE((SELECT SUM(i.total_cents) FROM public.invoices i WHERE i.client_id = _c.id AND i.status IN ('sent','overdue')), 0),
      'jobs_count', (SELECT COUNT(*) FROM public.jobs j WHERE j.client_id = _c.id)
    )
  );
END $function$;

CREATE OR REPLACE FUNCTION public.tg_record_tip_from_payment()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  inv record;
  paid bigint;
  already bigint;
  extra bigint;
  n int;
  share int;
  remainder int;
  emp record;
  i int := 0;
  eligible uuid[];
  received date;
BEGIN
  IF NEW.status <> 'succeeded' OR NEW.invoice_id IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND OLD.status = 'succeeded' THEN RETURN NEW; END IF;
  SELECT i.id, i.tenant_id, i.client_id, i.job_id,
         COALESCE(i.total_cents, i.amount_cents, 0) AS total,
         j.scheduled_start, COALESCE(cp.label, j.service_location_label) AS property_name
    INTO inv
    FROM public.invoices i
    LEFT JOIN public.jobs j ON j.id = i.job_id
    LEFT JOIN public.client_properties cp ON cp.id = j.property_id
   WHERE i.id = NEW.invoice_id;
  IF inv.id IS NULL THEN RETURN NEW; END IF;
  SELECT COALESCE(sum(amount_cents),0) INTO paid FROM public.payments WHERE invoice_id = inv.id AND status = 'succeeded';
  SELECT COALESCE(sum(amount_cents),0) INTO already FROM public.tips WHERE invoice_id = inv.id AND source = 'overpayment';
  extra := paid - inv.total - already;
  IF extra <= 0 THEN RETURN NEW; END IF;
  received := (COALESCE(NEW.processed_at, NEW.created_at) AT TIME ZONE 'America/Los_Angeles')::date;
  WITH recorded AS (
    SELECT v.employee_id AS id FROM public.job_visits v
     WHERE v.job_id = inv.job_id AND (v.arrived_at IS NOT NULL OR v.left_at IS NOT NULL)
    UNION
    SELECT te.user_id FROM public.time_entries te WHERE te.job_id = inv.job_id AND te.started_at IS NOT NULL
    UNION
    SELECT wc.user_id FROM public.work_clock_entries wc
     WHERE wc.job_id = inv.job_id AND wc.kind = 'work' AND wc.activity_type = 'work' AND wc.started_at IS NOT NULL
  ), eligible_workers AS (
    SELECT r.id FROM recorded r
     WHERE NOT EXISTS (
       SELECT 1 FROM public.user_roles ur WHERE ur.user_id = r.id AND ur.role IN ('owner', 'manager', 'super_admin')
     )
  )
  SELECT COALESCE(array_agg(e.id ORDER BY e.id) FILTER (WHERE e.id IS NOT NULL), '{}')
    INTO eligible FROM eligible_workers e;
  n := COALESCE(array_length(eligible, 1), 0);
  -- Tips are held for the office to assign by hand; nothing is split automatically.
  IF true THEN
    INSERT INTO public.tips(tenant_id, payment_id, invoice_id, job_id, client_id, employee_id, amount_cents,
      total_tip_cents, eligible_employee_ids, property_name, payment_method, clean_date, received_date,
      employee_released, distribution_status, note)
    VALUES (inv.tenant_id, NEW.id, inv.id, inv.job_id, inv.client_id, NULL, extra,
      extra, eligible, inv.property_name, NEW.provider::text,
      CASE WHEN inv.scheduled_start IS NULL THEN NULL ELSE (inv.scheduled_start AT TIME ZONE 'America/Los_Angeles')::date END,
      received, false, 'needs_review', 'Paid above the invoice total — assign manually');
    RETURN NEW;
  END IF;
  RETURN NEW;
END
$function$;

