DO $$ DECLARE def text; BEGIN SELECT pg_get_functiondef('public.timesheet_paid_segments(timestamptz,timestamptz,boolean)'::regprocedure) INTO def;def:=replace(def,'CASE WHEN _apply THEN coalesce','CASE WHEN _apply AND b.category<>''work'' THEN coalesce');EXECUTE def;END $$;
CREATE OR REPLACE FUNCTION public.report_timesheets(_from date,_to date) RETURNS TABLE(entry_id uuid,user_id uuid,full_name text,work_date date,started_at timestamptz,ended_at timestamptz,hours numeric,job_id uuid,job_label text,note text) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
BEGIN
PERFORM public._reports_guard();
RETURN QUERY WITH days AS (SELECT d::date AS dt FROM generate_series(_from::timestamp,_to::timestamp,'1 day') d)
SELECT e.source_id,e.user_id,p.full_name,d.dt,e.started_at,e.ended_at,(extract(epoch FROM(e.ended_at-e.started_at))/3600)::numeric,e.job_id,CASE WHEN e.category='drive' THEN 'Drive / calculated other' WHEN e.category='other' THEN 'Other work' ELSE coalesce(st.name,'Job')||' — '||public._client_name(j.client_id) END,e.origin
FROM days d CROSS JOIN LATERAL public.timesheet_paid_segments(d.dt::timestamp AT TIME ZONE 'America/Los_Angeles',(d.dt+1)::timestamp AT TIME ZONE 'America/Los_Angeles',true) e
LEFT JOIN public.profiles p ON p.id=e.user_id LEFT JOIN public.jobs j ON j.id=e.job_id LEFT JOIN public.service_types st ON st.id=j.service_type_id ORDER BY p.full_name,d.dt,e.started_at;
END;$$;
DO $$ DECLARE def text; BEGIN SELECT pg_get_functiondef('public.get_employee_productivity(date,date)'::regprocedure) INTO def;
def:=replace(def,'FROM (SELECT user_id,tenant_id,started_at,ended_at FROM public.time_entries UNION ALL SELECT user_id,tenant_id,started_at,ended_at FROM public.work_clock_entries WHERE kind=''work'') te','FROM public.timesheet_paid_segments(_from::timestamp AT TIME ZONE ''America/Los_Angeles'',(_to+1)::timestamp AT TIME ZONE ''America/Los_Angeles'',true) te');
def:=replace(def,'WHERE te.tenant_id = _tid','WHERE true');def:=replace(def,'AND te.ended_at::date >= _from AND te.ended_at::date <= _to','');EXECUTE def;END $$;