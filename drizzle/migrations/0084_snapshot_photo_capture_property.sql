ALTER TABLE public.job_photos ADD COLUMN captured_property_id uuid;
CREATE FUNCTION public.snapshot_photo_capture_property() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$ BEGIN
IF TG_OP='INSERT' THEN
 SELECT property_id INTO NEW.captured_property_id FROM public.jobs WHERE id=NEW.job_id AND tenant_id=NEW.tenant_id;
ELSIF NEW.captured_property_id IS DISTINCT FROM OLD.captured_property_id THEN
 RAISE EXCEPTION 'Original photo property cannot be changed';
END IF; RETURN NEW; END $$;
REVOKE EXECUTE ON FUNCTION public.snapshot_photo_capture_property() FROM PUBLIC,anon;
CREATE TRIGGER snapshot_job_photo_property BEFORE INSERT OR UPDATE ON public.job_photos FOR EACH ROW EXECUTE FUNCTION public.snapshot_photo_capture_property();