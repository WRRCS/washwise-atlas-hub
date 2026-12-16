const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

function isoUtc(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** WRRCS payroll weeks run Monday through Sunday, independent of viewer timezone. */
export function payrollWeekStart(receivedDate: string): string {
  const match = ISO_DATE.exec(receivedDate);
  if (!match) throw new Error("Invalid payroll date");
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    throw new Error("Invalid payroll date");
  }
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
  return isoUtc(date);
}

export function payrollWeekEnd(weekStart: string): string {
  const start = payrollWeekStart(weekStart);
  const date = new Date(`${start}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + 6);
  return isoUtc(date);
}
