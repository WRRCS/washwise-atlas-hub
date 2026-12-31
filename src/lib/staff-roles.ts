const ROLE_PRIORITY: Record<string, number> = {
  super_admin: 0,
  employee: 1,
  manager: 2,
  owner: 3,
};

/**
 * A person can hold more than one role. The staff directory has one display
 * role, so a platform administrator role must not hide their business role.
 */
export function preferredStaffRole(roles: readonly string[]): string {
  let best = roles[0] ?? "employee";
  for (const role of roles.slice(1)) {
    if ((ROLE_PRIORITY[role] ?? -1) > (ROLE_PRIORITY[best] ?? -1)) best = role;
  }
  return best;
}
