import { check, section, runChecks } from './helpers.js';
import { isWeeklyDue } from '../src/scheduler.js';
import { currentWeekBounds, lastWeekBounds, previousWeekBounds, startOfDay, weekKey, weekRangeLabel, zonedToUtcMs } from '../src/stats.js';

section("timezone math");
// timezone math: 2026-11-18 is a Wednesday; week key should be Monday 2026-11-16
const wk = weekKey('Europe/Ljubljana', new Date('2026-11-18T12:00:00Z'));
check('weekKey Ljubljana', wk === '2026-11-16', wk);
const lw = lastWeekBounds('Europe/Ljubljana', new Date('2026-11-18T12:00:00Z'));
check('lastWeek label', weekRangeLabel(lw, 'Europe/Ljubljana') === '9 Nov – 15 Nov 2026', weekRangeLabel(lw, 'Europe/Ljubljana'));
const pw = previousWeekBounds(lw);
check(
  'previousWeekBounds shifts back 7 days',
  pw.start === lw.start - 7 * 86_400_000 && pw.end === lw.start && pw.key === '2026-11-01' && new Date(pw.start).toISOString() === '2026-11-01T23:00:00.000Z' &&
    previousWeekBounds({ start: Date.UTC(2026, 10, 9), end: Date.UTC(2026, 10, 16), key: '2026-11-09' }).key === '2026-11-02',
  JSON.stringify(pw),
);
// Ljubljana is UTC+1 in November: Monday 2026-11-09 00:00 local == 2026-11-08 23:00 UTC
check('zonedToUtcMs', new Date(zonedToUtcMs('Europe/Ljubljana', 2026, 11, 9)).toISOString() === '2026-11-08T23:00:00.000Z', new Date(zonedToUtcMs('Europe/Ljubljana', 2026, 11, 9)).toISOString());
// summer: UTC+2
const summer = zonedToUtcMs('Europe/Ljubljana', 2026, 7, 1);
check('zonedToUtcMs DST', new Date(summer).toISOString() === '2026-06-30T22:00:00.000Z', new Date(summer).toISOString());
check('currentWeekBounds', currentWeekBounds('UTC', new Date('2026-11-18T12:00:00Z')).key === '2026-11-16');
// isWeeklyDue: Monday 10:00 Ljubljana (UTC+1 in Nov) == 09:00 UTC; weeklyDay 1 = Monday
{
  const tz = 'Europe/Ljubljana';
  const d = (s: string): Date => new Date(s);
  check('isWeeklyDue before time', !isWeeklyDue(tz, 1, 10, d('2026-11-23T08:59:00Z'), '2026-11-16'));
  check('isWeeklyDue at hour', isWeeklyDue(tz, 1, 10, d('2026-11-23T09:00:00Z'), '2026-11-16'));
  check('isWeeklyDue catch-up Wednesday', isWeeklyDue(tz, 1, 10, d('2026-11-25T15:00:00Z'), '2026-11-16'));
  check('isWeeklyDue already sent', !isWeeklyDue(tz, 1, 10, d('2026-11-25T15:00:00Z'), '2026-11-23'));
  check('isWeeklyDue never sent', isWeeklyDue(tz, 1, 10, d('2026-11-23T09:30:00Z'), null));
  // Sunday schedule: last day of the Monday-based week (2026-11-29 10:00 local == 09:00 UTC)
  check('isWeeklyDue Sunday before', !isWeeklyDue(tz, 0, 10, d('2026-11-29T08:59:00Z'), '2026-11-16'));
  check('isWeeklyDue Sunday mid-week not due', !isWeeklyDue(tz, 0, 10, d('2026-11-25T15:00:00Z'), '2026-11-16'));
  check('isWeeklyDue Sunday at hour', isWeeklyDue(tz, 0, 10, d('2026-11-29T09:00:00Z'), '2026-11-16'));
}
const sod = new Date(startOfDay('Europe/Ljubljana', new Date('2026-11-23T10:30:00Z'))).toISOString();
check('startOfDay Ljubljana', sod === '2026-11-22T23:00:00.000Z', sod);

runChecks("time and scheduling");
