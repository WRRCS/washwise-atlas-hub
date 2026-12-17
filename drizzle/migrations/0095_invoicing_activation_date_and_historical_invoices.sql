-- Official invoicing start date: historical invoices are flagged (never altered) and left out of
-- balances, receivables, dashboards, reports and the client portal; automatic invoices pause until a date is chosen.
ALTER TABLE public.tenants
  ADD COLUMN IF NOT EXISTS invoicing_activation_date date,
  ADD COLUMN IF NOT EXISTS invoicing_activation_set_at timestamptz,
  ADD COLUMN IF NOT EXISTS invoicing_activation_set_by uuid,
  ADD COLUMN IF NOT EXISTS historical_cleanup_at timestamptz,
  ADD COLUMN IF NOT EXISTS historical_cleanup_by uuid,
  ADD COLUMN IF NOT EXISTS historical_cleanup_count integer;
ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS is_historical boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS invoices_tenant_historical_idx ON public.invoices (tenant_id) WHERE is_historical;
COMMENT ON COLUMN public.invoices.is_historical IS 'True when the invoice covers a cleaning before the business''s official invoicing start date. A review flag only: amounts, status and payments are never changed by it.';

-- The earliest cleaning date an invoice covers (Pacific), else its issue date.
CREATE OR REPLACE FUNCTION public._invoice_service_date(_id uuid, _job uuid, _issue date, _created timestamptz)
 RETURNS date LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $fn$
  SELECT COALESCE(
    (SELECT min(d) FROM (
       SELECT (j.scheduled_start AT TIME ZONE 'America/Los_Angeles')::date AS d FROM public.jobs j WHERE j.id = _job
       UNION ALL
       SELECT COALESCE(l.service_date, (j.scheduled_start AT TIME ZONE 'America/Los_Angeles')::date)
         FROM public.invoice_line_items l LEFT JOIN public.jobs j ON j.id = l.job_id
        WHERE l.invoice_id = _id) s),
    _issue, (_created AT TIME ZONE 'America/Los_Angeles')::date);
$fn$;
REVOKE ALL ON FUNCTION public._invoice_service_date(uuid, uuid, date, timestamptz) FROM PUBLIC, anon, authenticated;

-- The current business's official invoicing start date (null = not chosen, automatic invoices paused).
CREATE OR REPLACE FUNCTION public.invoicing_activation_date()
 RETURNS date LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $fn$ SELECT t.invoicing_activation_date FROM public.tenants t WHERE t.id = public.current_tenant_id(); $fn$;
REVOKE ALL ON FUNCTION public.invoicing_activation_date() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.invoicing_activation_date() TO authenticated;

-- Creates the draft invoice (or month-end line) for one completed cleaning. Does nothing while no
-- official start date is chosen, for cleanings before that date, or when the cleaning is already invoiced.
CREATE OR REPLACE FUNCTION public._auto_invoice_for_job(_job_id uuid)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  _j public.jobs%ROWTYPE; _act date;
  _svc_name text; _invoice_id uuid; _number text; _svc_date date; _terms int;
  _monthly boolean; _month date; _sort int; _hourly boolean; _rate int; _unit int; _hrs numeric;
  _prop_label text; _prop_address text; _details text;
  _msg text; _terms_text text; _prop_rate int;
  _today date := (now() AT TIME ZONE 'America/Los_Angeles')::date; _combine boolean := true; _apt text;
BEGIN
  SELECT * INTO _j FROM public.jobs WHERE id = _job_id;
  IF NOT FOUND OR _j.status <> 'completed' THEN RETURN NULL; END IF;
  SELECT t.invoicing_activation_date INTO _act FROM public.tenants t WHERE t.id = _j.tenant_id;
  IF _act IS NULL OR (_j.scheduled_start AT TIME ZONE 'America/Los_Angeles')::date < _act THEN RETURN NULL; END IF;
  IF EXISTS (SELECT 1 FROM public.invoices WHERE job_id = _j.id)
     OR EXISTS (SELECT 1 FROM public.invoice_line_items WHERE job_id = _j.id) THEN
    RETURN NULL;
  END IF;
  SELECT name INTO _svc_name FROM public.service_types WHERE id = _j.service_type_id;
  _svc_date := (_j.scheduled_start AT TIME ZONE 'America/Los_Angeles')::date;
  SELECT COALESCE((SELECT c.payment_terms_days FROM public.clients c WHERE c.id = _j.client_id),
           (SELECT t.payment_terms_days FROM public.tenants t WHERE t.id = _j.tenant_id), 14) INTO _terms;
  SELECT COALESCE(c.bill_monthly, false), COALESCE(c.combine_properties, true) INTO _monthly, _combine FROM public.clients c WHERE c.id = _j.client_id;
  _monthly := COALESCE(_monthly, false); _combine := COALESCE(_combine, true);
  _apt := NULLIF(btrim(substring(_j.notes from '(?in)^\s*Apartment:\s*([^\n]+?)\s*$')), '');
  SELECT t.invoice_message_default, t.invoice_terms_default INTO _msg, _terms_text
    FROM public.tenants t WHERE t.id = _j.tenant_id;
  IF _j.property_id IS NOT NULL THEN
    SELECT p.label, p.address, CASE WHEN p.pricing_type = 'hourly' AND COALESCE(p.price_cents,0) > 0 THEN p.price_cents END
      INTO _prop_label, _prop_address, _prop_rate
      FROM public.client_properties p
      WHERE p.id = _j.property_id AND p.client_id = _j.client_id AND p.tenant_id = _j.tenant_id;
  END IF;
  _details := NULLIF(trim(both ' ' from
    concat_ws(' — ', NULLIF(COALESCE(_prop_label, ''), ''), CASE WHEN _apt IS NOT NULL THEN 'Apt ' || _apt END, NULLIF(replace(COALESCE(_prop_address, ''), E'\n', ', '), ''))), '');
  _hourly := COALESCE(_j.price_cents, 0) = 0;
  SELECT COALESCE(hourly_rate_cents, 4500) INTO _rate FROM public.tenants WHERE id = _j.tenant_id;
  _rate := COALESCE(_prop_rate, _rate, 4500);
  _unit := CASE WHEN _hourly THEN _rate ELSE _j.price_cents END;
  _hrs := CASE WHEN _hourly THEN 0 ELSE NULL END;

  IF _monthly THEN
    _month := date_trunc('month', _svc_date)::date;
    SELECT id INTO _invoice_id FROM public.invoices
      WHERE client_id = _j.client_id AND bundle_month = _month AND status = 'draft' AND archived_at IS NULL AND NOT is_historical
        AND (_combine OR property_id IS NOT DISTINCT FROM _j.property_id) ORDER BY created_at LIMIT 1;
    IF _invoice_id IS NULL THEN
      _number := public.next_invoice_number(_j.tenant_id, (_month + interval '1 month' - interval '1 day')::date);
      INSERT INTO public.invoices (tenant_id, client_id, job_id, number, status, amount_cents, subtotal_cents, surcharge_cents, total_cents,
        currency, issue_date, due_date, payment_terms_days, cleanings_count, bundle_month,
        subject, client_message, terms_text, property_id)
      VALUES (_j.tenant_id, _j.client_id, NULL, _number, 'draft', 0, 0, 0, 0, 'usd',
        (_month + interval '1 month' - interval '1 day')::date,
        (_month + interval '1 month' - interval '1 day' + (_terms || ' days')::interval)::date, _terms, 0, _month,
        'Monthly cleaning services', _msg, _terms_text, _j.property_id)
      RETURNING id INTO _invoice_id;
    END IF;
    SELECT COALESCE(max(sort_order) + 1, 0) INTO _sort FROM public.invoice_line_items WHERE invoice_id = _invoice_id;
  ELSE
    _number := public.next_invoice_number(_j.tenant_id, _today);
    INSERT INTO public.invoices (tenant_id, client_id, job_id, number, status, amount_cents, subtotal_cents, surcharge_cents, total_cents,
      currency, issue_date, due_date, payment_terms_days,
      subject, property_id, client_message, terms_text)
    VALUES (_j.tenant_id, _j.client_id, _j.id, _number, 'draft', 0, 0, 0, 0, 'usd',
      _today, _today + _terms, _terms,
      COALESCE(_svc_name, 'For Services Rendered'), _j.property_id, _msg, _terms_text)
    RETURNING id INTO _invoice_id;
    _sort := 0;
  END IF;

  INSERT INTO public.invoice_line_items (invoice_id, tenant_id, job_id, description, details, quantity, unit_price_cents, line_total_cents, service_date, sort_order, hours)
  VALUES (_invoice_id, _j.tenant_id, _j.id,
    COALESCE(_svc_name, 'Cleaning') || ' — ' || to_char(_svc_date, 'FMMonth FMDD, YYYY'),
    _details,
    1, _unit, CASE WHEN _hourly THEN 0 ELSE _unit END, _svc_date, _sort, _hrs);
  IF _hourly THEN PERFORM public.recalc_job_hours(_j.id); END IF;
  PERFORM public.recalc_invoice_totals(_invoice_id);
  IF _monthly THEN
    UPDATE public.invoices SET cleanings_count = (SELECT count(*) FROM public.invoice_line_items WHERE invoice_id = _invoice_id) WHERE id = _invoice_id;
    -- The month-end invoice names its property only while every cleaning on it is at that property.
    UPDATE public.invoices SET property_id = NULL WHERE id = _invoice_id AND property_id IS DISTINCT FROM _j.property_id;
  END IF;
  RETURN _invoice_id;
END $function$;
REVOKE ALL ON FUNCTION public._auto_invoice_for_job(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.tg_auto_invoice_on_complete()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.status = 'completed' AND (OLD.status IS DISTINCT FROM 'completed') THEN
    PERFORM public._auto_invoice_for_job(NEW.id);
  END IF;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.uninvoiced_completed_jobs()
 RETURNS TABLE(job_id uuid, scheduled_start timestamp with time zone, client_id uuid, client_name text, property_label text, service_name text, price_cents integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
     AND (j.scheduled_start AT TIME ZONE 'America/Los_Angeles')::date >= public.invoicing_activation_date()
     AND NOT EXISTS (SELECT 1 FROM public.invoices i WHERE i.job_id = j.id)
     AND NOT EXISTS (SELECT 1 FROM public.invoice_line_items l WHERE l.job_id = j.id)
   ORDER BY j.scheduled_start DESC
   LIMIT 500;
END $function$;

CREATE OR REPLACE FUNCTION public.invoice_overview(_paid_from date, _paid_to date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
     WHERE i.tenant_id = _tid AND i.archived_at IS NULL AND NOT i.is_historical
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
     WHERE i.tenant_id = _tid AND i.status NOT IN ('cancelled','void') AND i.archived_at IS NULL AND NOT i.is_historical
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
   WHERE i.tenant_id = _tid AND i.archived_at IS NULL AND NOT i.is_historical AND i.issue_date BETWEEN _from AND _to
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
   WHERE i.tenant_id = _tid AND i.archived_at IS NULL AND NOT i.is_historical AND i.issue_date BETWEEN _from AND _to
  UNION ALL
  SELECT 'payment'::text, (p.processed_at AT TIME ZONE 'America/Los_Angeles')::date, i.client_id, public._client_name(i.client_id),
         i.id, i.number, i.job_id, p.provider::text, (-p.amount_cents)::bigint, p.status::text
    FROM public.payments p
    JOIN public.invoices i ON i.id = p.invoice_id
   WHERE p.tenant_id = _tid AND p.processed_at IS NOT NULL AND NOT i.is_historical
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
            FROM public.invoices i WHERE i.client_id = _c.id AND i.archived_at IS NULL AND NOT i.is_historical), '[]'::jsonb),
    'payments', COALESCE((SELECT jsonb_agg(jsonb_build_object(
              'id', p.id, 'provider', p.provider, 'amount_cents', p.amount_cents, 'status', p.status,
              'processed_at', p.processed_at, 'note', p.note, 'invoice_number', i.number
            ) ORDER BY p.processed_at DESC NULLS LAST)
            FROM public.payments p JOIN public.invoices i ON i.id = p.invoice_id
           WHERE i.client_id = _c.id AND NOT i.is_historical), '[]'::jsonb),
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
      'invoiced_cents', COALESCE((SELECT SUM(i.total_cents) FROM public.invoices i WHERE i.client_id = _c.id AND i.status NOT IN ('cancelled','void') AND i.archived_at IS NULL AND NOT i.is_historical), 0),
      'paid_cents', COALESCE((SELECT SUM(i.total_cents) FROM public.invoices i WHERE i.client_id = _c.id AND i.status = 'paid' AND NOT i.is_historical), 0),
      'outstanding_cents', COALESCE((SELECT SUM(i.total_cents) FROM public.invoices i WHERE i.client_id = _c.id AND i.status IN ('sent','overdue') AND i.archived_at IS NULL AND NOT i.is_historical), 0),
      'jobs_count', (SELECT COUNT(*) FROM public.jobs j WHERE j.client_id = _c.id)
    )
  );
END $function$;

CREATE OR REPLACE FUNCTION public.get_revenue_by_month(_from date, _to date)
 RETURNS TABLE(month text, total_revenue_cents bigint, invoice_count bigint, avg_invoice_cents numeric, by_service_type jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _tid UUID := public.current_tenant_id();
BEGIN
  IF _tid IS NULL OR NOT public.is_owner_or_manager() THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;
  RETURN QUERY
  WITH paid AS (
    SELECT i.id, i.total_cents, i.paid_at, j.service_type_id
    FROM public.invoices i
    LEFT JOIN public.jobs j ON j.id = i.job_id
    WHERE i.tenant_id = _tid
      AND i.status = 'paid'
      AND NOT i.is_historical
      AND i.paid_at IS NOT NULL
      AND i.paid_at::date >= _from
      AND i.paid_at::date <= _to
  ),
  by_svc AS (
    SELECT to_char(date_trunc('month', p.paid_at), 'YYYY-MM') AS m,
           COALESCE(s.name, 'Uncategorized') AS svc_name,
           SUM(p.total_cents) AS rev
    FROM paid p LEFT JOIN public.service_types s ON s.id = p.service_type_id
    GROUP BY 1, 2
  ),
  svc_agg AS (
    SELECT m, jsonb_object_agg(svc_name, rev) AS by_service_type
    FROM by_svc GROUP BY m
  )
  SELECT to_char(date_trunc('month', p.paid_at), 'YYYY-MM') AS month,
         SUM(p.total_cents)::BIGINT AS total_revenue_cents,
         COUNT(*)::BIGINT AS invoice_count,
         AVG(p.total_cents)::NUMERIC AS avg_invoice_cents,
         COALESCE(sa.by_service_type, '{}'::jsonb) AS by_service_type
  FROM paid p
  LEFT JOIN svc_agg sa ON sa.m = to_char(date_trunc('month', p.paid_at), 'YYYY-MM')
  GROUP BY 1, sa.by_service_type
  ORDER BY 1;
END $function$;

CREATE OR REPLACE FUNCTION public.get_client_retention()
 RETURNS TABLE(client_id uuid, full_name text, first_service_date date, last_service_date date, total_jobs_count bigint, lifetime_revenue_cents bigint, is_recurring boolean, months_active_count bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _tid UUID := public.current_tenant_id();
BEGIN
  IF _tid IS NULL OR NOT public.is_owner_or_manager() THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;
  RETURN QUERY
  WITH job_agg AS (
    SELECT j.client_id,
           MIN(j.scheduled_start)::date AS first_d,
           MAX(j.scheduled_start)::date AS last_d,
           COUNT(*) FILTER (WHERE j.status = 'completed') AS jobs_done,
           COUNT(DISTINCT date_trunc('month', j.scheduled_start))::BIGINT AS months_active
    FROM public.jobs j
    WHERE j.tenant_id = _tid
    GROUP BY j.client_id
  ),
  rev AS (
    SELECT i.client_id, SUM(i.total_cents)::BIGINT AS total_rev
    FROM public.invoices i
    WHERE i.tenant_id = _tid AND i.status = 'paid' AND NOT i.is_historical
    GROUP BY i.client_id
  )
  SELECT c.id AS client_id,
         NULLIF(TRIM(COALESCE(c.first_name,'') || ' ' || COALESCE(c.last_name,'')), '') AS full_name,
         ja.first_d,
         ja.last_d,
         COALESCE(ja.jobs_done, 0)::BIGINT,
         COALESCE(r.total_rev, 0)::BIGINT,
         COALESCE(ja.jobs_done, 0) >= 2 AS is_recurring,
         COALESCE(ja.months_active, 0)::BIGINT
  FROM public.clients c
  LEFT JOIN job_agg ja ON ja.client_id = c.id
  LEFT JOIN rev r ON r.client_id = c.id
  WHERE c.tenant_id = _tid
  ORDER BY COALESCE(r.total_rev, 0) DESC;
END $function$;

CREATE OR REPLACE FUNCTION public.portal_get_data()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _email text; _client_ids uuid[];
BEGIN
  _email := public.portal_verified_email();
  IF _email IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  SELECT COALESCE(array_agg(id), '{}') INTO _client_ids
  FROM public.clients WHERE lower(email) = _email AND is_active = true;
  IF array_length(_client_ids, 1) IS NULL THEN
    RETURN jsonb_build_object('clients', '[]'::jsonb, 'jobs', '[]'::jsonb, 'invoices', '[]'::jsonb,
      'messages', '[]'::jsonb, 'requests', '[]'::jsonb, 'tenants', '[]'::jsonb);
  END IF;
  RETURN jsonb_build_object(
    'clients', COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'id', c.id, 'tenant_id', c.tenant_id, 'first_name', c.first_name, 'last_name', c.last_name,
        'email', c.email, 'phone', c.phone, 'service_address', c.service_address
      )) FROM public.clients c WHERE c.id = ANY(_client_ids)), '[]'::jsonb),
    'tenants', COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'id', t.id, 'name', t.name, 'business_email', t.business_email,
        'business_phone', t.business_phone, 'logo_url', t.logo_url, 'primary_color', t.primary_color
      )) FROM public.tenants t WHERE t.id IN (SELECT tenant_id FROM public.clients WHERE id = ANY(_client_ids))), '[]'::jsonb),
    'jobs', COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'id', j.id, 'client_id', j.client_id, 'status', j.status,
        'scheduled_start', j.scheduled_start, 'scheduled_end', j.scheduled_end, 'actual_end', j.actual_end,
        'service_name', st.name, 'price_cents', j.price_cents
      ) ORDER BY j.scheduled_start DESC)
      FROM public.jobs j LEFT JOIN public.service_types st ON st.id = j.service_type_id
      WHERE j.client_id = ANY(_client_ids)), '[]'::jsonb),
    'invoices', COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'id', i.id, 'number', i.number, 'status', i.status, 'total_cents', i.total_cents,
        'issue_date', i.issue_date, 'due_date', i.due_date, 'paid_at', i.paid_at,
        'pay_link', i.pay_link, 'pay_token', i.pay_token, 'client_id', i.client_id
      ) ORDER BY i.issue_date DESC)
      FROM public.invoices i WHERE i.client_id = ANY(_client_ids) AND i.status <> 'draft' AND i.archived_at IS NULL AND NOT i.is_historical), '[]'::jsonb),
    'messages', COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'id', m.id, 'client_id', m.client_id, 'sender_type', m.sender_type,
        'body', m.body, 'created_at', m.created_at, 'read_at', m.read_at
      ) ORDER BY m.created_at ASC)
      FROM public.client_messages m WHERE m.client_id = ANY(_client_ids) AND m.retracted_at IS NULL), '[]'::jsonb),
    'requests', COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'id', r.id, 'client_id', r.client_id, 'status', r.status, 'requested_date', r.requested_date,
        'notes', r.notes, 'service_type_id', r.service_type_id, 'created_at', r.created_at
      ) ORDER BY r.created_at DESC)
      FROM public.client_service_requests r WHERE r.client_id = ANY(_client_ids)), '[]'::jsonb)
  );
END $function$;

-- A cleaning from before the start date can never be put on a new (non-historical) invoice.
CREATE OR REPLACE FUNCTION public.tg_block_pre_activation_billing()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _act date; _hist boolean; _d date;
BEGIN
  IF NEW.job_id IS NULL THEN RETURN NEW; END IF;
  SELECT t.invoicing_activation_date INTO _act FROM public.tenants t WHERE t.id = NEW.tenant_id;
  IF _act IS NULL THEN RETURN NEW; END IF;
  SELECT i.is_historical INTO _hist FROM public.invoices i WHERE i.id = NEW.invoice_id;
  IF COALESCE(_hist, false) THEN RETURN NEW; END IF;
  SELECT (j.scheduled_start AT TIME ZONE 'America/Los_Angeles')::date INTO _d FROM public.jobs j WHERE j.id = NEW.job_id;
  IF _d IS NOT NULL AND _d < _act THEN
    RAISE EXCEPTION 'This cleaning is from before your invoicing start date (%), so it cannot be added to a new invoice.', to_char(_act, 'FMMonth FMDD, YYYY');
  END IF;
  RETURN NEW;
END $function$;
DROP TRIGGER IF EXISTS trg_block_pre_activation_billing ON public.invoice_line_items;
CREATE TRIGGER trg_block_pre_activation_billing BEFORE INSERT ON public.invoice_line_items
  FOR EACH ROW EXECUTE FUNCTION public.tg_block_pre_activation_billing();

-- What choosing a start date would do, and where things stand now. Reads only.
CREATE OR REPLACE FUNCTION public.preview_invoicing_activation(_date date)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _tid uuid := public.current_tenant_id(); _t public.tenants%ROWTYPE; _out jsonb; _jobs jsonb;
BEGIN
  IF auth.uid() IS NULL OR _tid IS NULL OR NOT public.is_owner_or_manager() THEN
    RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO _t FROM public.tenants WHERE id = _tid;
  WITH inv AS (
    SELECT i.id, i.status, i.total_cents, i.balance_cents, i.paid_cents, i.archived_at,
           (_date IS NOT NULL AND public._invoice_service_date(i.id, i.job_id, i.issue_date, i.created_at) < _date) AS hist,
           EXISTS (SELECT 1 FROM public.invoice_line_items l LEFT JOIN public.jobs j ON j.id = l.job_id
                    WHERE l.invoice_id = i.id
                      AND COALESCE(l.service_date, (j.scheduled_start AT TIME ZONE 'America/Los_Angeles')::date) >= _date) AS has_later,
           EXISTS (SELECT 1 FROM public.payments p WHERE p.invoice_id = i.id AND p.status = 'succeeded') AS has_payment
      FROM public.invoices i WHERE i.tenant_id = _tid
  )
  SELECT jsonb_build_object(
    'drafts', jsonb_build_object(
       'count', count(*) FILTER (WHERE hist AND status = 'draft' AND archived_at IS NULL AND paid_cents = 0 AND NOT has_payment),
       'cents', COALESCE(sum(total_cents) FILTER (WHERE hist AND status = 'draft' AND archived_at IS NULL AND paid_cents = 0 AND NOT has_payment), 0)),
    'already_archived', count(*) FILTER (WHERE hist AND archived_at IS NOT NULL),
    'sent', jsonb_build_object('count', count(*) FILTER (WHERE hist AND status IN ('sent','overdue') AND archived_at IS NULL),
       'cents', COALESCE(sum(balance_cents) FILTER (WHERE hist AND status IN ('sent','overdue') AND archived_at IS NULL), 0)),
    'paid', jsonb_build_object('count', count(*) FILTER (WHERE hist AND status = 'paid'),
       'cents', COALESCE(sum(total_cents) FILTER (WHERE hist AND status = 'paid'), 0)),
    'voided', count(*) FILTER (WHERE hist AND status IN ('void','cancelled')),
    'mixed', count(*) FILTER (WHERE hist AND has_later),
    'kept_active', count(*) FILTER (WHERE NOT hist AND archived_at IS NULL)
  ) INTO _out FROM inv;
  SELECT jsonb_build_object(
    'uninvoiced_before', count(*) FILTER (WHERE _date IS NULL OR d < _date),
    'to_generate', count(*) FILTER (WHERE _date IS NOT NULL AND d >= _date)
  ) INTO _jobs FROM (
    SELECT (j.scheduled_start AT TIME ZONE 'America/Los_Angeles')::date AS d FROM public.jobs j
     WHERE j.tenant_id = _tid AND j.status = 'completed'
       AND NOT EXISTS (SELECT 1 FROM public.invoices i WHERE i.job_id = j.id)
       AND NOT EXISTS (SELECT 1 FROM public.invoice_line_items l WHERE l.job_id = j.id)) x;
  RETURN _out || _jobs || jsonb_build_object(
    'date', _date,
    'today', (now() AT TIME ZONE 'America/Los_Angeles')::date,
    'active_date', _t.invoicing_activation_date,
    'set_at', _t.invoicing_activation_set_at,
    'cleanup_at', _t.historical_cleanup_at,
    'cleanup_count', _t.historical_cleanup_count,
    'payments', (SELECT count(*) FROM public.payments p WHERE p.tenant_id = _tid),
    'tips', (SELECT count(*) FROM public.tips tp WHERE tp.tenant_id = _tid));
END $function$;
REVOKE ALL ON FUNCTION public.preview_invoicing_activation(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.preview_invoicing_activation(date) TO authenticated;

-- Choose, change or clear the official start date. Flags historical invoices (no amounts, statuses or
-- payments change, nothing is archived, nobody is contacted) and creates the missing drafts for
-- completed cleanings on or after the date.
CREATE OR REPLACE FUNCTION public.set_invoicing_activation_date(_date date)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _tid uuid := public.current_tenant_id(); _flagged int; _made int := 0; _r record;
BEGIN
  IF auth.uid() IS NULL OR _tid IS NULL OR NOT public.is_owner() THEN
    RAISE EXCEPTION 'Only an owner can choose the invoicing start date.' USING ERRCODE = '42501';
  END IF;
  IF _date IS NOT NULL AND (_date < DATE '2020-01-01' OR _date > (now() AT TIME ZONE 'America/Los_Angeles')::date + 366) THEN
    RAISE EXCEPTION 'Choose a start date within the next year.';
  END IF;
  PERFORM 1 FROM public.tenants WHERE id = _tid FOR UPDATE;
  UPDATE public.tenants SET invoicing_activation_date = _date, invoicing_activation_set_at = now(), invoicing_activation_set_by = auth.uid()
   WHERE id = _tid;
  UPDATE public.invoices i SET is_historical = x.h
    FROM (SELECT i2.id, (_date IS NOT NULL AND public._invoice_service_date(i2.id, i2.job_id, i2.issue_date, i2.created_at) < _date) AS h
            FROM public.invoices i2 WHERE i2.tenant_id = _tid) x
   WHERE i.id = x.id AND i.is_historical IS DISTINCT FROM x.h;
  IF _date IS NOT NULL THEN
    FOR _r IN SELECT j.id FROM public.jobs j
               WHERE j.tenant_id = _tid AND j.status = 'completed'
                 AND (j.scheduled_start AT TIME ZONE 'America/Los_Angeles')::date >= _date
                 AND NOT EXISTS (SELECT 1 FROM public.invoices i WHERE i.job_id = j.id)
                 AND NOT EXISTS (SELECT 1 FROM public.invoice_line_items l WHERE l.job_id = j.id)
               ORDER BY j.scheduled_start
    LOOP
      IF public._auto_invoice_for_job(_r.id) IS NOT NULL THEN _made := _made + 1; END IF;
    END LOOP;
  END IF;
  SELECT count(*) INTO _flagged FROM public.invoices WHERE tenant_id = _tid AND is_historical;
  INSERT INTO public.activity_log (tenant_id, actor_id, action_type, entity_type, entity_id, description)
  VALUES (_tid, auth.uid(), 'invoicing_start_date_set', 'tenant', _tid,
    CASE WHEN _date IS NULL THEN 'Invoicing start date cleared; automatic invoices paused'
         ELSE 'Invoicing start date set to ' || to_char(_date, 'FMMonth FMDD, YYYY') || '; ' || _flagged || ' earlier invoices flagged as historical' END);
  RETURN jsonb_build_object('date', _date, 'flagged', _flagged, 'created', _made);
END $function$;
REVOKE ALL ON FUNCTION public.set_invoicing_activation_date(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_invoicing_activation_date(date) TO authenticated;

-- The one-time clean-up: archives unsent, unpaid historical drafts only. Restorable; nothing is deleted.
CREATE OR REPLACE FUNCTION public.archive_historical_drafts(_expected_count integer)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _tid uuid := public.current_tenant_id(); _act date; _n int; _cents bigint;
BEGIN
  IF auth.uid() IS NULL OR _tid IS NULL OR NOT public.is_owner() THEN
    RAISE EXCEPTION 'Only an owner can archive historical draft invoices.' USING ERRCODE = '42501';
  END IF;
  SELECT invoicing_activation_date INTO _act FROM public.tenants WHERE id = _tid FOR UPDATE;
  IF _act IS NULL THEN RAISE EXCEPTION 'Choose your invoicing start date first.'; END IF;
  SELECT count(*), COALESCE(sum(total_cents), 0) INTO _n, _cents FROM (
    SELECT i.total_cents FROM public.invoices i
     WHERE i.tenant_id = _tid AND i.is_historical AND i.status = 'draft' AND i.archived_at IS NULL AND i.paid_cents = 0
       AND NOT EXISTS (SELECT 1 FROM public.payments p WHERE p.invoice_id = i.id AND p.status = 'succeeded')
     FOR UPDATE) x;
  IF _expected_count IS NULL OR _expected_count <> _n THEN
    RAISE EXCEPTION 'The list of drafts changed since you reviewed it (% now). Review it again before archiving.', _n;
  END IF;
  UPDATE public.invoices i SET archived_at = now(), archived_by = auth.uid()
   WHERE i.tenant_id = _tid AND i.is_historical AND i.status = 'draft' AND i.archived_at IS NULL AND i.paid_cents = 0
     AND NOT EXISTS (SELECT 1 FROM public.payments p WHERE p.invoice_id = i.id AND p.status = 'succeeded');
  IF _n > 0 THEN
    UPDATE public.tenants SET historical_cleanup_at = now(), historical_cleanup_by = auth.uid(),
           historical_cleanup_count = COALESCE(historical_cleanup_count, 0) + _n WHERE id = _tid;
    INSERT INTO public.activity_log (tenant_id, actor_id, action_type, entity_type, entity_id, description)
    VALUES (_tid, auth.uid(), 'invoice_drafts_archived', 'invoice', NULL,
      _n || ' historical draft invoice' || CASE WHEN _n = 1 THEN '' ELSE 's' END || ' from before ' || to_char(_act, 'FMMonth FMDD, YYYY') || ' archived');
  END IF;
  RETURN jsonb_build_object('count', _n, 'cents', _cents);
END $function$;
REVOKE ALL ON FUNCTION public.archive_historical_drafts(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.archive_historical_drafts(integer) TO authenticated;
