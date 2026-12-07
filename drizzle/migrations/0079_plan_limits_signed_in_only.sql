DROP POLICY IF EXISTS "Anyone can read plan limits" ON public.plan_limits;
REVOKE ALL ON public.plan_limits FROM anon;
GRANT SELECT ON public.plan_limits TO authenticated;
GRANT ALL ON public.plan_limits TO service_role;
CREATE POLICY "Signed-in users can read plan limits" ON public.plan_limits FOR SELECT TO authenticated USING (auth.uid() IS NOT NULL);