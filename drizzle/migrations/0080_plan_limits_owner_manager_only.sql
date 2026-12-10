DROP POLICY IF EXISTS "Signed-in users can read plan limits" ON public.plan_limits;
CREATE POLICY "Owners, managers and platform admins can read plan limits" ON public.plan_limits
  FOR SELECT TO authenticated
  USING (public.is_owner_or_manager() OR public.is_super_admin());