ALTER TABLE public.client_properties ADD COLUMN requires_turno_photo_upload boolean NOT NULL DEFAULT false;
UPDATE public.client_properties SET requires_turno_photo_upload=true WHERE id IN ('6ea6d261-bfa6-41c7-82e7-121735b3aa5f','dc754595-025f-4a86-9bac-d72ec7d1d3b8','79f8bf5a-aaf2-4ac0-8c53-4078bb3fd060','0dea9e6c-a030-4842-afdd-fe4a2dae0a4b');
ALTER TABLE public.jobs ADD COLUMN turno_photos_confirmed_at timestamptz, ADD COLUMN turno_photos_confirmed_by uuid, ADD COLUMN turno_photos_confirmed_ids uuid[] NOT NULL DEFAULT '{}';
CREATE FUNCTION public.guard_turno_photo_fields() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$ BEGIN
IF TG_TABLE_NAME='client_properties' THEN
 IF (TG_OP='INSERT' AND NEW.requires_turno_photo_upload) OR (TG_OP='UPDATE' AND NEW.requires_turno_photo_upload IS DISTINCT FROM OLD.requires_turno_photo_upload) THEN
  IF NOT (public.is_owner() OR public.is_super_admin()) THEN RAISE EXCEPTION 'Only owners and platform administrators can change Turno photo settings'; END IF;
 END IF;
ELSE
 IF TG_OP='UPDATE' AND (NEW.turno_photos_confirmed_at IS DISTINCT FROM OLD.turno_photos_confirmed_at OR NEW.turno_photos_confirmed_by IS DISTINCT FROM OLD.turno_photos_confirmed_by OR NEW.turno_photos_confirmed_ids IS DISTINCT FROM OLD.turno_photos_confirmed_ids) THEN
  IF NOT (public.is_owner() OR public.is_super_admin()) THEN RAISE EXCEPTION 'Only owners and platform administrators can confirm Turno uploads'; END IF;
 END IF;
END IF; RETURN NEW; END $$;
REVOKE EXECUTE ON FUNCTION public.guard_turno_photo_fields() FROM PUBLIC,anon;
CREATE TRIGGER guard_property_turno_photos BEFORE INSERT OR UPDATE ON public.client_properties FOR EACH ROW EXECUTE FUNCTION public.guard_turno_photo_fields();
CREATE TRIGGER guard_job_turno_photos BEFORE UPDATE ON public.jobs FOR EACH ROW EXECUTE FUNCTION public.guard_turno_photo_fields();
CREATE TABLE public.photo_sync_status (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES public.tenants(id), job_id uuid NOT NULL REFERENCES public.jobs(id) ON DELETE CASCADE,
 employee_id uuid NOT NULL REFERENCES public.profiles(id), device_id uuid NOT NULL, assignment_id uuid REFERENCES public.job_employees(id) ON DELETE SET NULL, property_id uuid REFERENCES public.client_properties(id) ON DELETE SET NULL,
 pending_ids text[] NOT NULL DEFAULT '{}', failed_ids text[] NOT NULL DEFAULT '{}', observed_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(job_id,employee_id,device_id)
);
CREATE INDEX photo_sync_tenant_idx ON public.photo_sync_status(tenant_id,observed_at);
CREATE INDEX photo_sync_employee_idx ON public.photo_sync_status(employee_id,observed_at DESC);
CREATE INDEX photo_sync_assignment_idx ON public.photo_sync_status(assignment_id);
CREATE INDEX photo_sync_property_idx ON public.photo_sync_status(property_id);
GRANT SELECT ON public.photo_sync_status TO authenticated;
GRANT ALL ON public.photo_sync_status TO service_role;
ALTER TABLE public.photo_sync_status ENABLE ROW LEVEL SECURITY;
CREATE POLICY photo_sync_read ON public.photo_sync_status FOR SELECT TO authenticated USING (tenant_id=(select public.current_tenant_id()) AND (employee_id=(select auth.uid()) OR (select public.is_owner_or_manager()) OR (select public.is_super_admin())));