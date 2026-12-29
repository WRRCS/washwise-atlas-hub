import { describe, expect, it } from 'vitest';
import { canRemindPhotoEmployee, PHOTO_MONITOR_QUERY_KEY, readPhotoMonitor } from '../../src/lib/photo-monitor-contract';
const time = '2026-12-29T08:00:00Z';
export const fixture = { employee_id:'fictional', name:'Fictional cleaner', appointments:1, pending:2, failed:1, review:0,
 oldest_date:time, last_report:time, bytes:null, jobs:[{job_id:'fictional-job',label:'Fictional home',date:time,status:'completed',pending:2,failed:1,review:0,last_report:time}],
 last_success_at:null,last_attempt_at:null,last_error:null,retry_attempts:0,compression:'unknown',compression_reason:null,
 server_uploaded:0,server_last_upload:null,alerts:[] };
describe('dashboard photo report compatibility',()=>{
 it('versions the read cache without clearing any outbox',()=> expect(PHOTO_MONITOR_QUERY_KEY).toEqual(['photo-upload-monitor','reminders-v2']));
 it('retains old pending/failed counts but does not invent reminder history',()=>{
  const result=readPhotoMonitor({employees:[{...fixture,push_available:true}]});
  expect(result.unavailable).toBe(false); expect(result.employees[0]?.pending).toBe(2);
  expect(result.employees[0]?.failed).toBe(1); expect(result.employees[0]?.reminders).toEqual([]);
  expect(result.employees[0]?.reminder_history_available).toBe(false);
  expect(canRemindPhotoEmployee(result.employees[0]!)).toBe(false);
 });
 it('handles null legacy history and unknown push availability safely',()=>{
  const e=readPhotoMonitor({employees:[{...fixture,reminders:null}]}).employees[0]!;
  expect(e.push_available).toBe(null);expect(canRemindPhotoEmployee(e)).toBe(false);
 });
 it('permits reminders only with confirmed history and a registered push device',()=>{
  const e=readPhotoMonitor({employees:[{...fixture,reminders:[],push_available:true}]}).employees[0]!;
  expect(canRemindPhotoEmployee(e)).toBe(true);
  expect(canRemindPhotoEmployee({...e,push_available:false})).toBe(false);
 });
 it('preserves the fifteen minute spacing',()=>{
  const e=readPhotoMonitor({employees:[{...fixture,reminders:[{kind:'manual',claimed_at:time,status:'accepted'}],push_available:true}]}).employees[0]!;
  expect(canRemindPhotoEmployee(e,Date.parse(time)+14*60_000)).toBe(false);
  expect(canRemindPhotoEmployee(e,Date.parse(time)+15*60_000)).toBe(true);
 });
 it.each([undefined,null,{}, {employees:null}, {employees:'bad'}])('never treats unavailable reports as an empty queue: %j',value=>{
  expect(readPhotoMonitor(value)).toEqual({employees:[],unavailable:true});
 });
 it('recognizes a genuinely empty response',()=>expect(readPhotoMonitor({employees:[]})).toEqual({employees:[],unavailable:false}));
 it.each([{pending:undefined},{failed:null},{pending:-1},{pending:'2'},{jobs:null},{last_report:'invalid'},{reminders:{}}])('flags invalid data instead of inaccurate counts: %j',bad=>{
  const result=readPhotoMonitor({employees:[{...fixture,...bad},fixture]});
  expect(result.unavailable).toBe(true); expect(result.employees).toHaveLength(1);
 });
});
