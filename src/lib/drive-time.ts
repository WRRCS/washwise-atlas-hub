import { dayKeyTZ, hourMinuteTZ, zonedToUTCISO } from '@/lib/tz';

export const TIMESHEET_TZ = 'America/Los_Angeles';
export function localTimeInput(value: string) {
  const { hour, minute } = hourMinuteTZ(value, TIMESHEET_TZ);
  const date = new Date(value);
  return `${dayKeyTZ(value, TIMESHEET_TZ)}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:${String(date.getUTCSeconds()).padStart(2, '0')}.${String(date.getUTCMilliseconds()).padStart(3, '0')}`;
}
export function inputToInstant(value: string) {
  const [day, time] = value.split('T');
  if (!day || !time) throw new Error('Select a start and end date and time');
  const seconds = Number(time.split(':')[2] ?? 0);
  return new Date(Date.parse(zonedToUTCISO(day, time, TIMESHEET_TZ)) + seconds * 1000).toISOString();
}
export function driveDuration(start: string | null, end: string | null) {
  return start && end ? Math.max(0, (Date.parse(end) - Date.parse(start)) / 60000) : 0;
}
export function validateDriveEdit(originalStart: string, originalEnd: string, start: string | null, end: string | null) {
  if (start === null && end === null) return;
  if (!start || !end || !Number.isFinite(Date.parse(start)) || !Number.isFinite(Date.parse(end)) || Date.parse(start) < Date.parse(originalStart) || Date.parse(end) > Date.parse(originalEnd) || Date.parse(end) <= Date.parse(start)) {
    throw new Error('Corrected time must stay within this entry; zero excludes only this entry');
  }
}