-- Drive-time regression (Dec 7 2026): run timesheet_paid_segments as an owner for the LA day.
-- Expected for 2026-12-07 08:00Z..2026-12-08 08:00Z:
--   Alina: one drive segment 12:55-13:15 = 20 min (Leaving -> Arrived)
--   Nataliia: one drive segment 12:55-13:19 = 24 min; NO 00:00-10:00 segment from her Dec 5 clock left open
-- Rule: drive = left_at -> next arrived_at on the same LA date; clock time on later days outside visits/drives is unpaid until reviewed.
select category, started_at, ended_at from public.timesheet_paid_segments('2026-12-07 08:00+00','2026-12-08 08:00+00') where category <> 'work' order by user_id, started_at;
