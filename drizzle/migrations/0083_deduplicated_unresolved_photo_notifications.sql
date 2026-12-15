CREATE INDEX photo_sync_unresolved_idx ON public.photo_sync_status(job_id,employee_id) WHERE cardinality(pending_ids)>0 OR cardinality(failed_ids)>0;
CREATE FUNCTION public.enqueue_unresolved_photo_alerts() RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$ DECLARE n integer; BEGIN
WITH unresolved AS (
 SELECT s.tenant_id,s.job_id,s.employee_id,count(DISTINCT ids.photo_id) as photo_count,max(s.observed_at) as observed_at
 FROM public.photo_sync_status s JOIN public.jobs j ON j.id=s.job_id AND j.tenant_id=s.tenant_id
 CROSS JOIN LATERAL unnest(s.pending_ids||s.failed_ids) ids(photo_id)
 WHERE j.status='completed' AND coalesce(j.actual_end,j.updated_at)<=now()-interval '30 minutes'
 GROUP BY s.tenant_id,s.job_id,s.employee_id
), recipients AS (
 SELECT DISTINCT r.tenant_id,r.user_id FROM public.user_roles r JOIN public.profiles p ON p.id=r.user_id AND p.tenant_id=r.tenant_id WHERE r.role IN ('owner','manager') AND p.is_active
)
INSERT INTO public.notifications(id,tenant_id,recipient_type,recipient_id,channel,template_name,payload,scheduled_for,status)
SELECT md5('unresolved-photo:'||u.tenant_id::text||':'||u.job_id::text||':'||u.employee_id::text||':'||r.user_id::text)::uuid,u.tenant_id,'owner',r.user_id,'push','unresolved_job_photos',jsonb_build_object('job_id',u.job_id,'employee_id',u.employee_id,'photo_count',u.photo_count,'observed_at',u.observed_at),now(),'pending'
FROM unresolved u JOIN recipients r ON r.tenant_id=u.tenant_id ON CONFLICT(id) DO NOTHING;
GET DIAGNOSTICS n=ROW_COUNT; RETURN n; END $$;
REVOKE EXECUTE ON FUNCTION public.enqueue_unresolved_photo_alerts() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_unresolved_photo_alerts() TO service_role;