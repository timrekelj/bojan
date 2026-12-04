import { lastMonthBounds, lastWeekBounds, localParts, monthBounds, monthLabel, weekKey, weekRangeLabel, zonedToUtcMs, type MonthBounds, type WeekBounds } from './stats.js';

export type HistoryKind = 'week' | 'month';

export interface HistoryPeriod {
  key: string;
  start: number; // inclusive, UTC ms
  end: number; // exclusive, UTC ms
  /** Long label: "9 Nov – 15 Nov 2026" or "November 2026". */
  label: string;
  /** Compact label for charts: "9 Nov" or "Nov 26". */
  short: string;
}

const WEEK_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MONTH_RE = /^(\d{4})-(\d{2})$/;
const MAX_PERIODS = 2000;

const pad = (n: number): string => String(n).padStart(2, '0');

/** "9 Nov", in `timeZone`. */
function shortDate(ts: number, timeZone: string): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone, day: 'numeric', month: 'short' }).format(new Date(ts));
}

/** A completed week, keyed by its Monday. Bounds mirror `lastWeekBounds`: end at the next Monday's local midnight, start = end - 7 days. */
function weekPeriod(timeZone: string, key: string): HistoryPeriod | null {
  const m = WEEK_RE.exec(key);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  // Reject normalised dates (2026-02-30) and non-Mondays.
  const local = localParts(timeZone, new Date(zonedToUtcMs(timeZone, y, mo, d)));
  if (local.y !== y || local.mo !== mo || local.d !== d || local.weekday !== 1) return null;
  const next = new Date(Date.UTC(y, mo - 1, d + 7));
  const end = zonedToUtcMs(timeZone, next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate());
  const start = end - 7 * 86_400_000;
  const bounds: WeekBounds = { start, end, key };
  return { key, start, end, label: weekRangeLabel(bounds, timeZone), short: shortDate(start, timeZone) };
}

/** A calendar month, keyed by YYYY-MM. */
function monthPeriod(timeZone: string, key: string): HistoryPeriod | null {
  const m = MONTH_RE.exec(key);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  if (mo < 1 || mo > 12) return null;
  const bounds: MonthBounds = monthBounds(timeZone, y, mo);
  if (bounds.key !== key) return null;
  const mid = new Date((bounds.start + bounds.end) / 2);
  return {
    key,
    start: bounds.start,
    end: bounds.end,
    label: monthLabel(bounds, timeZone),
    short: new Intl.DateTimeFormat('en-GB', { timeZone, month: 'short', year: '2-digit' }).format(mid),
  };
}

function periodFor(kind: HistoryKind, timeZone: string, key: string): HistoryPeriod | null {
  return kind === 'week' ? weekPeriod(timeZone, key) : monthPeriod(timeZone, key);
}

function previousKey(kind: HistoryKind, key: string): string {
  if (kind === 'month') {
    const [y, mo] = key.split('-').map(Number) as [number, number];
    const prev = new Date(Date.UTC(y, mo - 2, 1));
    return `${prev.getUTCFullYear()}-${pad(prev.getUTCMonth() + 1)}`;
  }
  const [y, mo, d] = key.split('-').map(Number) as [number, number, number];
  const prev = new Date(Date.UTC(y, mo - 1, d - 7));
  return `${prev.getUTCFullYear()}-${pad(prev.getUTCMonth() + 1)}-${pad(prev.getUTCDate())}`;
}

function monthKey(timeZone: string, ts: number): string {
  const p = localParts(timeZone, new Date(ts));
  return `${p.y}-${pad(p.mo)}`;
}

/**
 * Completed periods of `kind` in `timeZone`, newest first. The oldest entry is the period
 * containing `firstTs` (possibly partial), so the list ends where message history starts.
 * Empty when there is no history or it all falls in the current, in-progress period.
 * Pure.
 */
export function historyPeriods(kind: HistoryKind, timeZone: string, firstTs: number | null | undefined, now: number): HistoryPeriod[] {
  if (firstTs === null || firstTs === undefined) return [];
  const newest = kind === 'week' ? lastWeekBounds(timeZone, new Date(now)).key : lastMonthBounds(timeZone, new Date(now)).key;
  const oldest = kind === 'week' ? weekKey(timeZone, new Date(firstTs)) : monthKey(timeZone, firstTs);
  const out: HistoryPeriod[] = [];
  let key = newest;
  for (let i = 0; i < MAX_PERIODS && key >= oldest; i++) {
    const period = periodFor(kind, timeZone, key);
    if (!period) break;
    out.push(period);
    key = previousKey(kind, key);
  }
  return out;
}

/**
 * One completed period for a `?key=` value, or null when the key is malformed, not aligned
 * to a real Monday/month, future or still in progress. Pure.
 */
export function historyPeriod(kind: HistoryKind, timeZone: string, key: string, now: number): HistoryPeriod | null {
  const period = periodFor(kind, timeZone, key);
  if (!period || period.end > now) return null;
  return period;
}

/** Percent change from `prev` to `cur`; null when there is no previous value to compare with. Pure. */
export function deltaPercent(cur: number, prev: number): number | null {
  if (prev === 0) return null;
  return ((cur - prev) / prev) * 100;
}
