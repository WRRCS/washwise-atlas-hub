import { ownerGrantedAccess, PAYROLL_ONLY_MESSAGE } from "@/lib/finance-access";

/** Owner, or a manager an owner gave "View wages" to. Checked as the signed-in caller. */
export async function hasPayrollAccess(sb: any, userId: string): Promise<boolean> {
  const [{ data: isOwner }, { data: isManager }, { data: granted }] = await Promise.all([
    sb.rpc("is_owner"),
    sb.rpc("has_role", { _user_id: userId, _role: "manager" }),
    sb.rpc("has_employee_permission", { _flag: "can_view_wages" }),
  ]);
  return ownerGrantedAccess({ isOwner: !!isOwner, isManager: !!isManager, granted: !!granted });
}

export async function requirePayrollAccess(sb: any, userId: string): Promise<void> {
  if (!(await hasPayrollAccess(sb, userId))) throw new Error(PAYROLL_ONLY_MESSAGE);
}
