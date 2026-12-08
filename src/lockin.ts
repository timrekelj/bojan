import type { GuildMember } from 'discord.js';

/** Default timeout used when /lock-in gets no explicit time. */
export const LOCK_IN_DEFAULT_MINUTES = 30;
export const LOCK_MIN_MINUTES = 1;
/** Discord caps timeouts at 28 days. */
export const LOCK_MAX_MINUTES = 40_320;

/** Parse a configured duration, falling back to `fallback` when the value is not a finite number. */
export function clampLockMinutes(value: unknown, fallback: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(LOCK_MAX_MINUTES, Math.max(LOCK_MIN_MINUTES, Math.trunc(n)));
}

export interface LockInRefusalInput {
  admin: boolean;
  targetId: string;
  selfId: string;
  botUserId: string;
  targetIsBot: boolean;
  targetIsOwner: boolean;
  /** Highest role position of the target. */
  targetTopRole: number;
  /** Highest role position of the bot itself. */
  botTopRole: number;
}

/** Why this lock-in must be refused, or null when it may proceed. */
export function lockInRefusal(input: LockInRefusalInput): string | null {
  if (!input.admin) return 'This command is admin-only.';
  if (input.targetId === input.selfId) return 'You cannot lock yourself in.';
  if (input.targetIsBot || input.targetId === input.botUserId) return 'Bots cannot be locked in.';
  if (input.targetIsOwner) return 'The server owner cannot be locked in.';
  if (input.targetTopRole >= input.botTopRole) return 'That member has a role at or above mine.';
  return null;
}

/** Ephemeral reply shown after a successful lock-in. */
export function lockInConfirmation(name: string, minutes: number, untilMs: number): string {
  return `🔒 Locked in **${name}** for ${minutes} minutes — messages, reactions and voice disabled (<t:${Math.floor(untilMs / 1000)}:R>).`;
}

/** Audit-log reason for the timeout and the voice disconnect. */
export function lockInReason(actor: string, minutes: number): string {
  return `Locked in by ${actor} for ${minutes} minute${minutes === 1 ? '' : 's'}`;
}

/**
 * Apply the timeout, then disconnect the member from voice. A failed disconnect never undoes
 * the timeout: the timeout already blocks messages, reactions and voice.
 */
export async function applyLockIn(member: GuildMember, minutes: number, reason: string): Promise<void> {
  await member.timeout(minutes * 60_000, reason);
  if (member.voice.channel) {
    try {
      await member.voice.disconnect(reason);
    } catch (err) {
      console.error(`[bot] lock-in voice disconnect failed for ${member.id}:`, err);
    }
  }
}
