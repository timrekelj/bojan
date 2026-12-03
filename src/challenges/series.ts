import { DAY_MS } from './form.js';
import type { ChallengeAggregation } from './types.js';

/** One timestamped value of a member (a manual entry set, or a daily count). */
export interface DayPoint {
  userId: string;
  ts: number;
  value: number;
}

/** A session interval of a member (voice or activity time). */
export interface DayInterval {
  userId: string;
  start: number;
  end: number;
}

/** Per-member progress keyed by UTC day index (`Math.floor(ts / DAY_MS)`). */
export type DayBuckets = Record<string, Record<number, number>>;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** UTC day index of a timestamp. */
export function dayIndex(ts: number): number {
  return Math.floor(ts / DAY_MS);
}

/**
 * UTC day indexes of a challenge, from its start day through the last elapsed
 * day: the end day counts while the challenge is active, and once it ended the
 * whole end day is included. Empty before the start or for an empty window.
 */
export function challengeDays(startsAt: number, endsAt: number, now: number): number[] {
  if (!(endsAt > startsAt)) return [];
  const first = dayIndex(startsAt);
  const last = Math.min(dayIndex(endsAt - 1), dayIndex(now));
  if (last < first) return [];
  return Array.from({ length: last - first + 1 }, (_, i) => first + i);
}

/** Short UTC day label, e.g. `3 Dec`. */
export function dayLabel(day: number): string {
  const date = new Date(day * DAY_MS);
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}`;
}

/** Group timestamped values per member and UTC day, summing or keeping the best value. */
export function bucketPoints(points: readonly DayPoint[], aggregation: ChallengeAggregation): DayBuckets {
  const out: DayBuckets = {};
  for (const p of points) {
    const day = dayIndex(p.ts);
    const byDay = out[p.userId] ?? (out[p.userId] = {});
    const current = byDay[day];
    byDay[day] = current === undefined ? p.value : aggregation === 'max' ? Math.max(current, p.value) : current + p.value;
  }
  return out;
}

/** Split session intervals at UTC midnights and sum the milliseconds per member and day. */
export function intervalsToDaily(intervals: readonly DayInterval[], from: number, to: number): DayBuckets {
  const out: DayBuckets = {};
  for (const interval of intervals) {
    let start = Math.max(interval.start, from);
    const end = Math.min(interval.end, to);
    while (start < end) {
      const day = dayIndex(start);
      const sliceEnd = Math.min(end, (day + 1) * DAY_MS);
      const byDay = out[interval.userId] ?? (out[interval.userId] = {});
      byDay[day] = (byDay[day] ?? 0) + (sliceEnd - start);
      start = sliceEnd;
    }
  }
  return out;
}

/** Running sum (or running best) per member over `days`, aligned one value per day. */
export function cumulativeSeries(rows: Readonly<DayBuckets>, days: readonly number[], aggregation: ChallengeAggregation): Record<string, number[]> {
  const out: Record<string, number[]> = {};
  for (const userId of Object.keys(rows)) {
    const byDay = rows[userId] ?? {};
    let running = 0;
    out[userId] = days.map((day) => {
      const value = byDay[day] ?? 0;
      running = aggregation === 'max' ? Math.max(running, value) : running + value;
      return running;
    });
  }
  return out;
}

export interface ChartOptions {
  title: string;
  /** Target in storage units; 0 = no target line. */
  target: number;
  startLabel: string;
  endLabel: string;
  format: (value: number) => string;
}

const CHART_W = 300;
const CHART_H = 104;
const PAD_X = 10;
const PAD_TOP = 12;
const PAD_BOTTOM = 20;

const round = (n: number): string => String(Math.round(n * 100) / 100);

/** Inline SVG line chart of a cumulative series with an area fill and an optional dashed target line. */
export function progressChartSvg(values: readonly number[], o: ChartOptions): string {
  const plotW = CHART_W - PAD_X * 2;
  const plotH = CHART_H - PAD_TOP - PAD_BOTTOM;
  const target = o.target > 0 ? o.target : 0;
  const max = Math.max(target, ...values, 1);
  const x = (i: number): number => (values.length <= 1 ? PAD_X + plotW / 2 : PAD_X + (plotW * i) / (values.length - 1));
  const y = (v: number): number => PAD_TOP + plotH - (Math.max(0, v) / max) * plotH;
  const baseY = PAD_TOP + plotH;
  const points = values.map((v, i) => `${round(x(i))},${round(y(v))}`);
  const line = points.length > 0 ? `<polyline class="ch-line" points="${points.join(' ')}" fill="none" />` : '';
  const area =
    points.length > 0
      ? `<path class="ch-area" d="M${round(x(0))},${round(baseY)} L${points.join(' L')} L${round(x(points.length - 1))},${round(baseY)} Z" />`
      : '';
  const targetLine =
    target > 0 ? `<line class="ch-target" x1="${PAD_X}" y1="${round(y(target))}" x2="${CHART_W - PAD_X}" y2="${round(y(target))}" stroke-dasharray="5 4" />` : '';
  const final = values.length > 0 ? values[values.length - 1]! : 0;
  const label = `${o.title}: ${o.format(final)}${target > 0 ? ` / ${o.format(target)}` : ''}`;
  return `<figure class="chart"><svg viewBox="0 0 ${CHART_W} ${CHART_H}" role="img" aria-label="${esc(label)}" preserveAspectRatio="none">
      <title>${esc(label)}</title>
      <line class="ch-base" x1="${PAD_X}" y1="${round(baseY)}" x2="${CHART_W - PAD_X}" y2="${round(baseY)}" />
      ${area}${line}${targetLine}
      <text class="ch-axis" x="${PAD_X}" y="${CHART_H - 4}">${esc(o.startLabel)}</text>
      <text class="ch-axis" x="${CHART_W - PAD_X}" y="${CHART_H - 4}" text-anchor="end">${esc(o.endLabel)}</text>
    </svg>
    <figcaption>${esc(o.format(final))}${target > 0 ? ` / ${esc(o.format(target))}` : ''}</figcaption>
  </figure>`;
}
