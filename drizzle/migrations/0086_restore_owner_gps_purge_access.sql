-- purge_expired_gps raises unless has_role(auth.uid(),'owner') and _tenant = current_tenant_id(),
-- so it must run as the signed-in owner.
REVOKE EXECUTE ON FUNCTION public.purge_expired_gps(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.purge_expired_gps(uuid) TO authenticated;