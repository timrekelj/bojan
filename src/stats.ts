import type { UserRow } from './db.js';
import { levelTag } from './levels.js';

// ---- timezone helpers ---------------------------------------------------

/** Offset of `timeZone` from UTC, in ms, at the given instant. */
export function tzOffsetMs(timeZone: string, date: Date): number {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour12: false,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
  const parts: Record<string, string> = {};
  for (const p of dtf.formatToParts(date)) parts[p.type] = p.value;
  const asUtc = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour) % 24, Number(parts.minute), Number(parts.second));
  return asUtc - date.getTime();
}

/** UTC timestamp of local wall-clock time in `timeZone`. */
export function zonedToUtcMs(timeZone: string, y: number, mo: number, d: number, h = 0, mi = 0): number {
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  let ts = guess - tzOffsetMs(timeZone, new Date(guess));
  ts = guess - tzOffsetMs(timeZone, new Date(ts)); // refine across DST edge
  return ts;
}

const WEEKDAY_INDEX: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/** Local (in `timeZone`) calendar date parts + weekday of an instant. */
export function localParts(timeZone: string, date: Date): { y: number; mo: number; d: number; weekday: number } {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone, weekday: 'short',
    year: 'numeric', month: '2-digit', day: '2-digit',
  });
  const parts: Record<string, string> = {};
  for (const p of dtf.formatToParts(date)) parts[p.type] = p.value;
  return { y: Number(parts.year), mo: Number(parts.month), d: Number(parts.day), weekday: WEEKDAY_INDEX[parts.weekday ?? ''] ?? 0 };
}

/** Monday (YYYY-MM-DD) of the week containing `date`, in `timeZone`. Weeks start Monday. */
export function weekKey(timeZone: string, date: Date): string {
  const { y, mo, d, weekday } = localParts(timeZone, date);
  const daysSinceMonday = (weekday + 6) % 7;
  const mondayUtc = Date.UTC(y, mo - 1, d - daysSinceMonday);
  const m = new Date(mondayUtc);
  return `${m.getUTCFullYear()}-${String(m.getUTCMonth() + 1).padStart(2, '0')}-${String(m.getUTCDate()).padStart(2, '0')}`;
}

export interface WeekBounds {
  start: number; // inclusive, UTC ms
  end: number; // exclusive, UTC ms
  key: string; // YYYY-MM-DD of week start (local)
}

/** UTC ms of local midnight (start of the calendar day containing `now`) in `timeZone`. */
export function startOfDay(timeZone: string, now = new Date()): number {
  const { y, mo, d } = localParts(timeZone, now);
  return zonedToUtcMs(timeZone, y, mo, d);
}

/** The most recently completed Monday-Sunday week in `timeZone`. */
export function lastWeekBounds(timeZone: string, now = new Date()): WeekBounds {
  const thisMonday = weekKey(timeZone, now);
  const [y, mo, d] = thisMonday.split('-').map(Number) as [number, number, number];
  const start = zonedToUtcMs(timeZone, y, mo, d) - 7 * 86_400_000;
  const end = zonedToUtcMs(timeZone, y, mo, d);
  const prev = new Date(start);
  const key = `${prev.getUTCFullYear()}-${String(prev.getUTCMonth() + 1).padStart(2, '0')}-${String(prev.getUTCDate()).padStart(2, '0')}`;
  return { start, end, key };
}

/** Monday-start bounds for a `YYYY-MM-DD` week key (the Monday's local date); null when the key is not a real Monday. */
export function weekBoundsForKey(timeZone: string, key: string): WeekBounds | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const date = new Date(Date.UTC(y, mo - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() + 1 !== mo || date.getUTCDate() !== d || date.getUTCDay() !== 1) return null;
  const next = new Date(Date.UTC(y, mo - 1, d + 7));
  return {
    start: zonedToUtcMs(timeZone, y, mo, d),
    end: zonedToUtcMs(timeZone, next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate()),
    key,
  };
}

/** The week `delta` weeks away from a `YYYY-MM-DD` Monday key (invalid keys are returned unchanged). */
export function shiftWeekKey(key: string, delta: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!m) return key;
  const date = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + delta * 7));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
}

/** The current, in-progress week. */
export function currentWeekBounds(timeZone: string, now = new Date()): WeekBounds {
  const key = weekKey(timeZone, now);
  const [y, mo, d] = key.split('-').map(Number) as [number, number, number];
  const start = zonedToUtcMs(timeZone, y, mo, d);
  return { start, end: start + 7 * 86_400_000, key };
}

// ---- months -------------------------------------------------------------

export interface MonthBounds {
  start: number; // inclusive, UTC ms (local midnight of day 1)
  end: number; // exclusive, UTC ms (local midnight of day 1 of the next month)
  key: string; // YYYY-MM
}

function monthBoundsFor(timeZone: string, y: number, mo: number): MonthBounds {
  // Normalise month overflow/underflow (0 -> December of the previous year, 13 -> January).
  const first = new Date(Date.UTC(y, mo - 1, 1));
  const fy = first.getUTCFullYear();
  const fm = first.getUTCMonth() + 1;
  const next = new Date(Date.UTC(fy, fm, 1));
  return {
    start: zonedToUtcMs(timeZone, fy, fm, 1),
    end: zonedToUtcMs(timeZone, next.getUTCFullYear(), next.getUTCMonth() + 1, 1),
    key: `${fy}-${String(fm).padStart(2, '0')}`,
  };
}

/** The current, in-progress calendar month in `timeZone`. */
export function currentMonthBounds(timeZone: string, now = new Date()): MonthBounds {
  const { y, mo } = localParts(timeZone, now);
  return monthBoundsFor(timeZone, y, mo);
}

/** The most recently completed calendar month in `timeZone`. */
export function lastMonthBounds(timeZone: string, now = new Date()): MonthBounds {
  const { y, mo } = localParts(timeZone, now);
  return monthBoundsFor(timeZone, y, mo - 1);
}

/** Bounds for a `YYYY-MM` month key; null when the key is not a real month. */
export function monthBoundsForKey(timeZone: string, key: string): MonthBounds | null {
  const m = /^(\d{4})-(\d{2})$/.exec(key);
  if (!m) return null;
  const mo = Number(m[2]);
  if (mo < 1 || mo > 12) return null;
  return monthBoundsFor(timeZone, Number(m[1]), mo);
}

/** The month `delta` months away from a `YYYY-MM` key (invalid keys are returned unchanged). */
export function shiftMonthKey(key: string, delta: number): string {
  const m = /^(\d{4})-(\d{2})$/.exec(key);
  if (!m) return key;
  const mo = Number(m[2]);
  if (mo < 1 || mo > 12) return key;
  const date = new Date(Date.UTC(Number(m[1]), mo - 1 + delta, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** e.g. "November 2026". */
export function monthLabel(b: MonthBounds, timeZone: string): string {
  // Format the middle of the month so DST/offset edges can't tip it into a neighbour.
  return new Intl.DateTimeFormat('en-GB', { timeZone, month: 'long', year: 'numeric' }).format(new Date((b.start + b.end) / 2));
}

/** Every local day of the month with a YYYY-MM-DD key (as `messageCountsPerDay`) and a day-number label. */
export function monthDaySeries(b: MonthBounds): { key: string; label: string }[] {
  const [y, mo] = b.key.split('-').map(Number) as [number, number];
  const days = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  const out: { key: string; label: string }[] = [];
  for (let d = 1; d <= days; d++) {
    out.push({ key: `${b.key}-${String(d).padStart(2, '0')}`, label: String(d) });
  }
  return out;
}

/**
 * True when the monthly recap is due: `now` is at or after day 1 of the current
 * local month at `hour`:00 and that month's key was not already sent. The caller
 * handles first-run seeding.
 */
export function isMonthlyDue(timeZone: string, hour: number, now: Date, lastSentKey: string | null | undefined): boolean {
  const month = currentMonthBounds(timeZone, now);
  if (lastSentKey === month.key) return false;
  const [y, mo] = month.key.split('-').map(Number) as [number, number];
  return now.getTime() >= zonedToUtcMs(timeZone, y, mo, 1, hour);
}

// ---- awards -------------------------------------------------------------

/** Members need at least this many messages in the week to compete for "Crowd pleaser". */
export const AWARD_MIN_MESSAGES = 5;
/** Members need at least this many reactions given in the week to compete for "Silent spectator". */
export const AWARD_MIN_REACTIONS = 5;

export interface AwardRow {
  userId: string;
  messages: number;
  received: number;
  given: number;
}

export type CrowdPleaserRow = AwardRow & { ratio: number };

export function crowdPleasers(rows: AwardRow[], limit: number): CrowdPleaserRow[] {
  return rows
    .filter((r) => r.messages >= AWARD_MIN_MESSAGES && r.received > 0)
    .map((r) => ({ ...r, ratio: r.received / r.messages }))
    .sort((a, b) => b.ratio - a.ratio || b.received - a.received || (a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0))
    .slice(0, limit);
}

/** Reacts a lot, talks little: lowest (messages + 1) / reactions given. */
export function silentSpectators(rows: AwardRow[], limit: number): AwardRow[] {
  return rows
    .filter((r) => r.given >= AWARD_MIN_REACTIONS)
    .sort(
      (a, b) =>
        (a.messages + 1) / a.given - (b.messages + 1) / b.given ||
        b.given - a.given ||
        (a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0),
    )
    .slice(0, limit);
}

// ---- formatting ---------------------------------------------------------

/** Words in a message: runs of non-whitespace characters (0 for empty or attachment-only text). */
export function countWords(text: string): number {
  return text.split(/\s+/).filter((w) => w.length > 0).length;
}

/** Image attachments (mime type starts with `image/`). */
export function countImageAttachments(attachments: readonly { contentType: string | null }[]): number {
  let n = 0;
  for (const a of attachments) {
    if ((a.contentType ?? '').split(';')[0]!.trim().toLowerCase().startsWith('image/')) n++;
  }
  return n;
}

/** Hosts (and their subdomains) that count as social media links. */
export const SOCIAL_HOSTS = [
  'twitter.com', 'x.com', 'youtube.com', 'youtu.be', 'instagram.com', 'reddit.com', 'tiktok.com', 'twitch.tv',
  'facebook.com', 'threads.net', 'bsky.app', 'linkedin.com', 'pinterest.com', 'snapchat.com',
] as const;

/** Social media links in the content (bare, `www.`/`m.` and subdomain hosts all count). */
export function countSocialLinks(content: string): number {
  let n = 0;
  for (const match of content.match(/https?:\/\/[^\s<>()]+/gi) ?? []) {
    let host: string;
    try {
      host = new URL(match.replace(/[.,;:!?'"]+$/, '')).hostname.toLowerCase();
    } catch {
      continue;
    }
    host = host.replace(/^(?:www\.|m\.)/, '');
    if (SOCIAL_HOSTS.some((d) => host === d || host.endsWith(`.${d}`))) n++;
  }
  return n;
}

export function fmt(n: number): string {
  return n.toLocaleString('en-US');
}

export function fmtDate(ts: number | null, timeZone: string): string {
  if (ts === null) return '—';
  return new Intl.DateTimeFormat('en-GB', { timeZone, dateStyle: 'medium', timeStyle: 'short' }).format(new Date(ts));
}

/** Human duration for a millisecond span: "2d 4h", "3h 12m", "45m", "<1m". */
export function fmtDuration(ms: number): string {
  const totalMin = Math.floor(ms / 60_000);
  if (totalMin < 1) return '<1m';
  const days = Math.floor(totalMin / (60 * 24));
  const hours = Math.floor((totalMin % (60 * 24)) / 60);
  const mins = totalMin % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
  return `${mins}m`;
}

/** Voice time as hours and minutes, never days: "12h 30m", "5h", "45m", "<1m". */
export function fmtHoursMinutes(ms: number): string {
  const totalMin = Math.floor(ms / 60_000);
  if (totalMin < 1) return '<1m';
  const hours = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  if (hours > 0) return mins > 0 ? `${fmt(hours)}h ${mins}m` : `${fmt(hours)}h`;
  return `${mins}m`;
}

/** Label + emoji for a discord.js ActivityType (0=Playing … 5=Competing). */
export function activityTypeLabel(type: number): string {
  switch (type) {
    case 0: return '🎮 Playing';
    case 1: return '📺 Streaming';
    case 2: return '🎧 Listening to';
    case 3: return '👀 Watching';
    case 4: return '💬';
    case 5: return '🏆 Competing in';
    default: return '📱';
  }
}

export function weekRangeLabel(b: WeekBounds, timeZone: string): string {
  const opts: Intl.DateTimeFormatOptions = { timeZone, month: 'short', day: 'numeric' };
  const a = new Intl.DateTimeFormat('en-GB', opts).format(new Date(b.start));
  const endMinus1 = new Date(b.end - 1);
  const bb = new Intl.DateTimeFormat('en-GB', { ...opts, year: 'numeric' }).format(endMinus1);
  return `${a} – ${bb}`;
}

/** The 7 local days of a week (Mon..Sun) with a YYYY-MM-DD key and a short label. */
export function daySeries(week: WeekBounds, timeZone: string): { key: string; label: string }[] {
  const out: { key: string; label: string }[] = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(week.start + i * 86_400_000);
    const p = localParts(timeZone, d);
    const key = `${p.y}-${String(p.mo).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`;
    const label = new Intl.DateTimeFormat('en-GB', { timeZone, weekday: 'short', day: 'numeric' }).format(d);
    out.push({ key, label });
  }
  return out;
}

/** Leaderboard lines, e.g. "**1.** <@123> — **1,234** (35.5%) · lvl 12 · 450/700". */
export function leaderboardLines(rows: UserRow[], total: number, xpByUser?: Record<string, number>): string[] {
  if (rows.length === 0) return ['No messages recorded yet.'];
  const medals = ['🥇', '🥈', '🥉'];
  return rows.map((r, i) => {
    const medal = medals[i] ?? `**${i + 1}.**`;
    const share = total > 0 ? ` (${((r.messages / total) * 100).toFixed(1)}%)` : '';
    const tag = levelTag(xpByUser?.[r.userId] ?? null);
    return `${medal} <@${r.userId}> — **${fmt(r.messages)}**${share}${tag ? ` · ${tag}` : ''}`;
  });
}
