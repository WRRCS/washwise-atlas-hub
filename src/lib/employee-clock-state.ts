export type EmployeeClockShift = { kind: string };

/** Lunch must be ended explicitly; every other active shift can end from the schedule. */
export function canClockOutForDay(shift: EmployeeClockShift | null | undefined): boolean {
  return !!shift && shift.kind !== "lunch";
}
