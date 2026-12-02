/** Inactivity nudges: pure state machine, parsing and message rendering. */

/** Passive-aggressive ping sent to a joined member whose challenge progress stalls. */
export const DEFAULT_NUDGE_TEXT =
  "Hey {user}, {challenge} called. Your progress ({goals}) hasn't moved in {hours}h — impressive commitment to doing nothing. Nudge #{count}. Prove me wrong.";

export const MAX_NUDGE_TEXT = 500;
export const MAX_RENDERED_NUDGE = 1900;
export const NUDGE_IDLE_MIN_HOURS = 1;
export const NUDGE_IDLE_MAX_HOURS = 168;
export const NUDGE_REPEAT_MIN_HOURS = 1;
export const NUDGE_REPEAT_MAX_HOURS = 24;
export const HOUR_MS = 3_600_000;

export interface NudgeSettings {
  enabled: boolean;
  idleHours: number;
  repeatHours: number;
  /** Template; empty means the default text. */
  text: string;
}

export const NUDGE_DEFAULTS: NudgeSettings = {
  enabled: true,
  idleHours: 24,
  repeatHours: 2,
  text: '',
};

/** Trimmed template, capped; blank (or not a string) falls back to the default text. */
export function parseNudgeText(raw: unknown): string {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!text) return DEFAULT_NUDGE_TEXT;
  return text.slice(0, MAX_NUDGE_TEXT);
}

function clampInt(raw: unknown, fallback: number, min: number, max: number): number {
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}

/** Nudge settings from loosely typed input (DB row or form values); out-of-range hours clamp. */
export function parseNudgeSettings(raw: { enabled?: unknown; idleHours?: unknown; repeatHours?: unknown; text?: unknown }, fallback: NudgeSettings = NUDGE_DEFAULTS): NudgeSettings {
  const enabled = raw.enabled === undefined ? fallback.enabled : raw.enabled === true || raw.enabled === 1 || raw.enabled === '1';
  const text = typeof raw.text === 'string' ? raw.text.trim().slice(0, MAX_NUDGE_TEXT) : fallback.text;
  return {
    enabled,
    idleHours: clampInt(raw.idleHours, fallback.idleHours, NUDGE_IDLE_MIN_HOURS, NUDGE_IDLE_MAX_HOURS),
    repeatHours: clampInt(raw.repeatHours, fallback.repeatHours, NUDGE_REPEAT_MIN_HOURS, NUDGE_REPEAT_MAX_HOURS),
    text,
  };
}

/** Per-goal progress (storage units), keyed by goal id. */
export type ProgressSnapshot = Record<number, number>;

/** Stored snapshot JSON -> numbers; malformed or unknown shapes become an empty snapshot. */
export function parseSnapshot(raw: string | null | undefined): ProgressSnapshot {
  if (!raw) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
  const out: ProgressSnapshot = {};
  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    const id = Number(key);
    if (!Number.isSafeInteger(id) || id <= 0) continue;
    if (typeof value !== 'number' || !Number.isFinite(value)) continue;
    out[id] = value;
  }
  return out;
}

/** True only when some goal gained progress; decreases and new empty goals do not count. */
export function snapshotMoved(prev: ProgressSnapshot, next: ProgressSnapshot): boolean {
  for (const [key, value] of Object.entries(next)) {
    const id = Number(key);
    if (value > (prev[id] ?? 0)) return true;
  }
  return false;
}

export interface NudgeState {
  lastActiveAt: number;
  lastNudgeAt: number | null;
  nudgeCount: number;
  snapshot: ProgressSnapshot;
}

export interface NudgeCheck {
  state: NudgeState;
  /** Set when a nudge is due now: how long the member has been stuck and which nudge this is. */
  nudge: { idleMs: number; count: number } | null;
}

/**
 * Advance a member's nudge state. No previous state = baseline at `now`;
 * progress resets the idle timer (and the nudge count); otherwise a nudge is
 * due once `idleHours` passed since the last progress and `repeatHours` since
 * the previous nudge (or there was none yet).
 */
export function nextNudge(prev: NudgeState | null, snapshot: ProgressSnapshot, now: number, settings: Pick<NudgeSettings, 'idleHours' | 'repeatHours'>): NudgeCheck {
  if (!prev) {
    return { state: { lastActiveAt: now, lastNudgeAt: null, nudgeCount: 0, snapshot }, nudge: null };
  }
  if (snapshotMoved(prev.snapshot, snapshot)) {
    return { state: { lastActiveAt: now, lastNudgeAt: null, nudgeCount: 0, snapshot }, nudge: null };
  }
  const idleMs = now - prev.lastActiveAt;
  const idleMsNeeded = settings.idleHours * HOUR_MS;
  const repeatMs = settings.repeatHours * HOUR_MS;
  const due = idleMs >= idleMsNeeded && (prev.lastNudgeAt === null || now - prev.lastNudgeAt >= repeatMs);
  if (!due) return { state: { ...prev, snapshot }, nudge: null };
  const count = prev.nudgeCount + 1;
  return { state: { lastActiveAt: prev.lastActiveAt, lastNudgeAt: now, nudgeCount: count, snapshot }, nudge: { idleMs, count } };
}

export interface NudgeTextData {
  userId: string;
  name: string;
  challenge: string;
  /** Short progress summary, e.g. "Push-ups 120, Messages 42". */
  goals: string;
  hours: number;
  count: number;
}

/** Fill the template; `{user}` becomes a real mention. Result is capped for a Discord message. */
export function renderNudgeText(template: string, d: NudgeTextData): string {
  const base = template.trim() || DEFAULT_NUDGE_TEXT;
  const text = base
    .replaceAll('{user}', `<@${d.userId}>`)
    .replaceAll('{name}', d.name)
    .replaceAll('{challenge}', d.challenge)
    .replaceAll('{goals}', d.goals)
    .replaceAll('{hours}', String(d.hours))
    .replaceAll('{count}', String(d.count));
  return text.slice(0, MAX_RENDERED_NUDGE);
}
