-- Photo lookup indexes (non-unique; no effect on ownership or uniqueness rules)
CREATE INDEX IF NOT EXISTS job_photos_storage_path_uploader_idx ON public.job_photos (storage_path, uploaded_by);
CREATE INDEX IF NOT EXISTS job_photos_uploader_uploaded_at_idx ON public.job_photos (uploaded_by, uploaded_at DESC);

-- Same conditions as before; row-independent helpers evaluated once per statement.

-- jobs
ALTER POLICY "Assigned via job_employees read jobs" ON public.jobs
  USING ((tenant_id = (select public.current_tenant_id()))
    AND ((published_at IS NOT NULL) OR (status = ANY (ARRAY['in_progress'::job_status, 'completed'::job_status])))
    AND (EXISTS (SELECT 1 FROM public.job_employees je WHERE je.job_id = jobs.id AND je.employee_id = (select auth.uid()))));

ALTER POLICY "Assigned via job_employees update jobs" ON public.jobs
  USING ((tenant_id = (select public.current_tenant_id()))
    AND (EXISTS (SELECT 1 FROM public.job_employees je WHERE je.job_id = jobs.id AND je.employee_id = (select auth.uid()))))
  WITH CHECK ((tenant_id = (select public.current_tenant_id()))
    AND (EXISTS (SELECT 1 FROM public.job_employees je WHERE je.job_id = jobs.id AND je.employee_id = (select auth.uid()))));

ALTER POLICY "Employees read their jobs" ON public.jobs
  USING ((assigned_to = (select auth.uid())) AND (tenant_id = (select public.current_tenant_id()))
    AND ((published_at IS NOT NULL) OR (status = ANY (ARRAY['in_progress'::job_status, 'completed'::job_status]))));

ALTER POLICY "Employees update their jobs" ON public.jobs
  USING ((assigned_to = (select auth.uid())) AND (tenant_id = (select public.current_tenant_id())))
  WITH CHECK ((assigned_to = (select auth.uid())) AND (tenant_id = (select public.current_tenant_id())));

ALTER POLICY "Staff manage jobs" ON public.jobs
  USING ((select public.is_owner_or_manager()) AND (tenant_id = (select public.current_tenant_id())))
  WITH CHECK ((select public.is_owner_or_manager()) AND (tenant_id = (select public.current_tenant_id())));

ALTER POLICY "Staff read all jobs" ON public.jobs
  USING ((select public.is_owner_or_manager()) AND (tenant_id = (select public.current_tenant_id())));

ALTER POLICY "Tenant staff read published jobs" ON public.jobs
  USING ((tenant_id = (select public.current_tenant_id()))
    AND ((select public.is_owner_or_manager()) OR (published_at IS NOT NULL)
      OR (status = ANY (ARRAY['in_progress'::job_status, 'completed'::job_status]))));

-- job_employees
ALTER POLICY "Staff manage job_employees" ON public.job_employees
  USING ((tenant_id = (select public.current_tenant_id())) AND (select public.is_owner_or_manager()))
  WITH CHECK ((tenant_id = (select public.current_tenant_id())) AND (select public.is_owner_or_manager()));

-- job_visible_to_staff() already returns true for owners/managers, so the added OR changes nothing but cost.
ALTER POLICY "Tenant read visible job_employees" ON public.job_employees
  USING ((tenant_id = (select public.current_tenant_id()))
    AND ((select public.is_owner_or_manager()) OR public.job_visible_to_staff(job_id)));

-- job_photos
ALTER POLICY "Employees insert photos for their jobs" ON public.job_photos
  WITH CHECK ((tenant_id = (select public.current_tenant_id())) AND (uploaded_by = (select auth.uid()))
    AND (EXISTS (SELECT 1 FROM public.job_employees je WHERE je.job_id = job_photos.job_id AND je.employee_id = (select auth.uid()))));

ALTER POLICY "Employees view photos for their jobs" ON public.job_photos
  USING ((tenant_id = (select public.current_tenant_id())) AND (uploaded_by = (select auth.uid()))
    AND (EXISTS (SELECT 1 FROM public.job_employees je WHERE je.job_id = job_photos.job_id AND je.employee_id = (select auth.uid()))));

ALTER POLICY "Staff manage all job photos in tenant" ON public.job_photos
  USING ((select public.is_owner_or_manager()) AND (tenant_id = (select public.current_tenant_id())))
  WITH CHECK ((select public.is_owner_or_manager()) AND (tenant_id = (select public.current_tenant_id())));

ALTER POLICY "Uploader can delete own photo" ON public.job_photos
  USING ((uploaded_by = (select auth.uid())) AND (tenant_id = (select public.current_tenant_id())));