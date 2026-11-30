import { describe, expect, it } from 'vitest';
import { driveDuration, inputToInstant, localTimeInput, validateDriveEdit } from '../../src/lib/drive-time';
import { computeTotals, buildPayPeriod, type DayData } from '../../src/lib/pay-period';
import { payrollForRange } from '../../src/lib/payroll-calc';

const from = '2026-11-28T08:00:00.000Z', to = '2026-11-29T08:00:00.000Z';
const driveStart = '2026-11-28T17:00:00.000Z', driveEnd = '2026-11-28T17:30:00.000Z';
const workStart = driveEnd, workEnd = '2026-11-28T18:30:00.000Z';
const entry = (started_at: string, ended_at: string, category: string) => ({ employee_id: 'test', employee_name: 'Test', started_at, ended_at, category, activity_type: category === 'drive' ? 'drive' : 'work', job_id: 'test-job' });
const day = (driveMinutes: number): DayData => ({ from, to, adjusted: true, rows: [{employee_id:'test',employee_name:'Test',job_id:'test-job',client:'Test client',property:null,scheduled_start:workStart,scheduled_end:workEnd,arrived_at:workStart,left_at:workEnd,drive_min:driveMinutes}], entries:[entry(workStart,workEnd,'work'),...(driveMinutes ? [entry(driveStart,new Date(Date.parse(driveStart)+driveMinutes*60000).toISOString(),'drive')] : [])], clockRecords:[{employee_id:'test',employee_name:'Test',kind:'lunch',started_at:workEnd,ended_at:'2026-11-28T19:00:00.000Z'}] });

describe('Independent drive corrections',()=>{
  it('accepts a 30-minute entry corrected to 15 minutes',()=>{
    const end='2026-11-28T17:15:00.000Z';
    expect(()=>validateDriveEdit(driveStart,driveEnd,driveStart,end)).not.toThrow();
    expect(driveDuration(driveStart,end)).toBe(15);
  });
  it('allows zero without creating a zero-length paid interval',()=>{
    expect(()=>validateDriveEdit(driveStart,driveEnd,null,null)).not.toThrow();
    expect(driveDuration(null,null)).toBe(0);
  });
  it('cannot use a drive correction to remove worked time outside its original gap',()=>{
    expect(()=>validateDriveEdit(driveStart,driveEnd,driveStart,workEnd)).toThrow();
  });
  it('removing drive preserves 60 minutes of work and 30 minutes of unpaid lunch',()=>{
    const before=computeTotals(day(30))[0], edited=computeTotals(day(15))[0], removed=computeTotals(day(0))[0];
    expect(before?.total).toBe(90);expect(edited?.total).toBe(75);expect(removed?.total).toBe(60);
    expect(removed?.onSite).toBe(60);expect(removed?.drive).toBe(0);expect(removed?.unpaid).toBe(30);
  });
  it('weekly totals and $23/hour wages follow 30 → 15 → zero drive',()=>{
    expect(buildPayPeriod([day(30)],{test:2300})[0]?.cents).toBe(3450);
    expect(buildPayPeriod([day(15)],{test:2300})[0]?.cents).toBe(2875);
    expect(buildPayPeriod([day(0)],{test:2300})[0]?.cents).toBe(2300);
  });
  it('counts other work separately from on-site work without double counting lunch',()=>{
    const data=day(15);data.entries.push(entry('2026-11-28T19:00:00Z','2026-11-28T19:15:00Z','other'));
    expect(computeTotals(data)[0]?.total).toBe(90);expect(computeTotals(data)[0]?.drive).toBe(30);
  });
  it('does not revive fully excluded paid time through a legacy fallback',()=>{
    const data=day(30);data.adjustedEntries=[];
    expect(computeTotals(data)[0]?.total).toBe(0);
    expect(computeTotals(data)[0]?.unpaid).toBe(30);
    expect(buildPayPeriod([data],{test:2300})[0]?.paidMin).toBe(0);
  });
  it('preserves seconds and the Pacific date when editing overnight timestamps',()=>{
    const instant='2026-11-29T07:59:57.850Z';
    expect(localTimeInput(instant)).toBe('2026-11-28T23:59:57.850');
    expect(inputToInstant(localTimeInput(instant))).toBe(instant);
  });
  it('prices over 40 hours at 1.5× and includes prior work when the report starts midweek',()=>{
    expect(payrollForRange([{day:'2026-11-23',minutes:2400},{day:'2026-11-28',minutes:75}],'2026-11-28','2026-11-28',2300)).toEqual({regularMin:0,overtimeMin:75,cents:4313});
    expect(payrollForRange([{day:'2026-11-23',minutes:2400},{day:'2026-11-28',minutes:60}],'2026-11-28','2026-11-28',2300)).toEqual({regularMin:0,overtimeMin:60,cents:3450});
  });
});