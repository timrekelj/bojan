import { check, section, runChecks } from './helpers.js';
import { isWeeklyDue } from '../src/scheduler.js';
import { historyPeriods } from '../src/history.js';
import { currentWeekBounds, lastWeekBounds, previousWeekBounds, startOfDay, weekKey, weekRangeLabel, zonedToUtcMs } from '../src/stats.js';

section("timezone math");
// timezone math: 2026-11-18 is a Wednesday; week key should be Monday 2026-11-16
const wk = weekKey('Europe/Ljubljana', new Date('2026-11-18T12:00:00Z'));
check('weekKey Ljubljana', wk === '2026-11-16', wk);
const lw = lastWeekBounds('Europe/Ljubljana', new Date('2026-11-18T12:00:00Z'));
check('lastWeek label', weekRangeLabel(lw, 'Europe/Ljubljana') === '9 Nov – 15 Nov 2026', weekRangeLabel(lw, 'Europe/Ljubljana'));
check('lastWeekBounds key is the local Monday east of UTC', lw.key === '2026-11-09' && new Date(lw.start).toISOString() === '2026-11-08T23:00:00.000Z', JSON.stringify(lw));
const pw = previousWeekBounds(lw, 'Europe/Ljubljana');
check(
  'previousWeekBounds shifts back 7 days',
  pw.start === lw.start - 7 * 86_400_000 && pw.end === lw.start && pw.key === '2026-11-02' && new Date(pw.start).toISOString() === '2026-11-01T23:00:00.000Z' &&
    previousWeekBounds({ start: Date.UTC(2026, 10, 9), end: Date.UTC(2026, 10, 16), key: '2026-11-09' }, 'UTC').key === '2026-11-02',
  JSON.stringify(pw),
);
// DST: Ljubljana falls back on Sunday 2026-10-25, so that week is 169 hours, and both ends are local midnights.
{
  const fall = lastWeekBounds('Europe/Ljubljana', new Date('2026-10-28T12:00:00Z'));
  check(
    'lastWeekBounds across fall-back DST',
    fall.key === '2026-10-19' && new Date(fall.start).toISOString() === '2026-10-18T22:00:00.000Z' && new Date(fall.end).toISOString() === '2026-10-25T23:00:00.000Z',
    JSON.stringify(fall),
  );
  const prevOfNext = previousWeekBounds(lastWeekBounds('Europe/Ljubljana', new Date('2026-11-04T12:00:00Z')), 'Europe/Ljubljana');
  check('previousWeekBounds across DST matches lastWeekBounds', prevOfNext.start === fall.start && prevOfNext.end === fall.end && prevOfNext.key === fall.key, JSON.stringify(prevOfNext));
  check('historyPeriods weeks non-empty east of UTC', historyPeriods('week', 'Europe/Ljubljana', Date.parse('2026-09-01T00:00:00Z'), Date.parse('2026-11-18T12:00:00Z')).length > 0);
}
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
