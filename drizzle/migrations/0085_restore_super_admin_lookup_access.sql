-- Each function raises 'Forbidden' unless has_role(auth.uid(), 'super_admin'), and admin_get_tenant
-- records the signed-in actor, so they must run as the signed-in admin rather than the service role.
REVOKE EXECUTE ON FUNCTION public.admin_list_tenants() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.admin_platform_stats() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.admin_get_tenant(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_tenants() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_platform_stats() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_get_tenant(uuid) TO authenticated;