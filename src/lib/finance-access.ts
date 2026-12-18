/**
 * Who may see money. Financial information (invoices, customer payments, revenue reports,
 * processing fees, admin tips) and payroll (other people's wages, the Payroll Summary and
 * payroll exports) belong to owners; a manager gets each only when an owner switched it on
 * for them. Cleaners never get either, whatever switches their row holds.
 */
export type AccessFacts = { isOwner: boolean; isManager: boolean; granted: boolean };

export function ownerGrantedAccess({ isOwner, isManager, granted }: AccessFacts): boolean {
  return isOwner || (isManager && granted);
}

export const FINANCE_ONLY_MESSAGE = "Only owners and people an owner has given financial access can view this.";
export const PAYROLL_ONLY_MESSAGE = "Only owners and people an owner has given wage access can view payroll.";
