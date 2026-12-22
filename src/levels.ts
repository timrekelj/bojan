import { ContainerBuilder, MessageFlags, TextDisplayBuilder, type Client, type SendableChannels } from 'discord.js';
import type { BotDatabase, VoiceXpRow } from './db.js';
import { fmt, localParts } from './stats.js';
import { BLURPLE } from './weekly.js';
import { NO_MENTIONS } from './discord.js';

/** XP awarded per eligible message: a random 5–10. */
export const XP_MIN = 5;
export const XP_MAX = 10;

/** Minimum time between message XP awards for one member. */
export const MESSAGE_XP_COOLDOWN_MS = 60_000;

/** XP granted per already-recorded message by the one-time `/backfill xp`. */
export const XP_BACKFILL_PER_MESSAGE = 10;


/** XP multiplier applied on Saturdays and Sundays (guild-local). */
export const WEEKEND_XP_MULTIPLIER = 2;

/** Whether `date` falls on a Saturday or Sunday in `timeZone`. */
export function isWeekend(timeZone: string, date: Date = new Date()): boolean {
  const { weekday } = localParts(timeZone, date);
  return weekday === 0 || weekday === 6;
}

/** XP multiplier for an instant: `WEEKEND_XP_MULTIPLIER` on Sat/Sun, otherwise 1. */
export function weekendXpMultiplier(timeZone: string, ts: number): number {
  return isWeekend(timeZone, new Date(ts)) ? WEEKEND_XP_MULTIPLIER : 1;
}

/**
 * Random XP per message over `XP_MIN * multiplier`–`XP_MAX * multiplier`
 * inclusive, so the weekend multiplier gives 10–20. `rand` is injectable for
 * tests.
 */
export function rollXp(rand: () => number = Math.random, multiplier = 1): number {
  const min = XP_MIN * multiplier;
  const max = XP_MAX * multiplier;
  return min + Math.floor(rand() * (max - min + 1));
}

/** Levels per tier: each tier adds `LEVEL_TIER_STEP_XP` to the per-level cost. */
export const LEVEL_TIER_SIZE = 10;
/** XP added to the per-level cost for every tier. */
export const LEVEL_TIER_STEP_XP = 100;

/**
 * XP required to go from `level` to `level + 1`: 100 for levels 0–9, 200 for
 * 10–19, 300 for 20–29, and so on.
 */
export function xpForLevel(level: number): number {
  return (Math.floor(Math.max(0, level) / LEVEL_TIER_SIZE) + 1) * LEVEL_TIER_STEP_XP;
}

/**
 * Total XP required to reach `level` (level 0 needs none). Every level in a
 * 10-level tier costs the same; the cost rises by 100 XP per tier: L1=100,
 * L9=900, L10=1000, L11=1200, L20=3000, …
 */
export function totalXpForLevel(level: number): number {
  if (level <= 0) return 0;
  const q = Math.floor(level / LEVEL_TIER_SIZE);
  const r = level % LEVEL_TIER_SIZE;
  return 500 * q * (q + 1) + 100 * (q + 1) * r;
}

/** The level a member with a given total XP has reached. */
export function levelFromXp(xp: number): number {
  if (xp <= 0) return 0;
  // Solve 500*q*(q+1) <= xp for the tier q, then pick the level inside it.
  let q = Math.floor((Math.sqrt(1 + xp / 125) - 1) / 2);
  while (q > 0 && totalXpForLevel(q * LEVEL_TIER_SIZE) > xp) q--;
  while (totalXpForLevel((q + 1) * LEVEL_TIER_SIZE) <= xp) q++;
  const base = totalXpForLevel(q * LEVEL_TIER_SIZE);
  const r = Math.min(LEVEL_TIER_SIZE - 1, Math.floor((xp - base) / xpForLevel(q * LEVEL_TIER_SIZE)));
  return q * LEVEL_TIER_SIZE + r;
}

/**
 * Convert XP earned under the old quadratic curve (`total = 50*L*(L+1)`,
 * each level costing `100*(L+1)`) onto the tier curve, preserving the exact
 * level and proportional progress within it. One-time migration helper.
 */
export function convertLegacyXp(xp: number): number {
  if (xp <= 0) return 0;
  let level = Math.floor((Math.sqrt(1 + xp / 12.5) - 1) / 2);
  while (level > 0 && 50 * level * (level + 1) > xp) level--;
  while (50 * (level + 1) * (level + 2) <= xp) level++;
  const oldBase = 50 * level * (level + 1);
  const oldCost = 100 * (level + 1);
  const into = xp - oldBase;
  const newBase = totalXpForLevel(level);
  const newCost = xpForLevel(level);
  return newBase + Math.min(newCost - 1, Math.floor((into * newCost) / oldCost));
}

export interface LevelProgress {
  level: number;
  /** XP earned within the current level. */
  intoLevel: number;
  /** XP still needed to reach the next level. */
  needed: number;
  /** Total XP required for the next level. */
  nextLevelXp: number;
}

export function levelProgress(xp: number): LevelProgress {
  const level = levelFromXp(xp);
  const nextLevelXp = totalXpForLevel(level + 1);
  return { level, intoLevel: xp - totalXpForLevel(level), needed: nextLevelXp - xp, nextLevelXp };
}

/**
 * Compact level + progress tag for stat displays, e.g. "lvl 12 · 450/700":
 * XP earned within the current level (restarts at 0 on level-up) over the
 * full cost of the next level. `null` when the member has no XP row at all.
 */
export function levelTag(xp: number | null): string | null {
  if (xp === null) return null;
  const { level, intoLevel, needed } = levelProgress(xp);
  return `lvl ${level} · ${fmt(intoLevel)}/${fmt(intoLevel + needed)}`;
}

/**
 * Steam's level-badge colours: the same 10-colour cycle repeats in every
 * 100-level band (x0…x90). Colours sampled from Steam's badge sheet.
 */
export const STEAM_LEVEL_BANDS: readonly { from: string; to: string }[] = [
  { from: '#9aa0a8', to: '#565c66' }, // 0  grey
  { from: '#a3474a', to: '#6d2a2d' }, // 10 dark red
  { from: '#c45555', to: '#8c3030' }, // 20 red
  { from: '#c9a227', to: '#8a6a12' }, // 30 amber
  { from: '#6f9b45', to: '#456427' }, // 40 green
  { from: '#4f86c6', to: '#2f5a93' }, // 50 blue
  { from: '#7d5fb8', to: '#4f3a86' }, // 60 purple
  { from: '#b3529a', to: '#7a2f66' }, // 70 magenta
  { from: '#8a4650', to: '#57303a' }, // 80 maroon
  { from: '#a89536', to: '#6f6120' }, // 90 olive-gold
];

/** Badge gradient for a level: the 10-colour cycle repeats every 100 levels. */
export function steamLevelColors(level: number): { from: string; to: string } {
  const safe = Number.isFinite(level) ? Math.floor(level) : 0;
  const band = Math.floor((Math.max(0, safe) % 100) / 10);
  return STEAM_LEVEL_BANDS[band] ?? STEAM_LEVEL_BANDS[0]!;
}

/**
 * Badge shapes in 100-level steps, mirroring Steam's badge sheet
 * (CSS approximations, not pixel copies). 900+ keeps the last shape.
 */
export const STEAM_LEVEL_SHAPES: readonly string[] = [
  'circle', 'hex', 'squircle', 'shield', 'diamond', 'octagon', 'hexflat', 'pentagon', 'bevel',
];

/** Badge shape for a level: changes every 100 levels and caps at the last one. */
export function steamLevelShape(level: number): string {
  const safe = Number.isFinite(level) ? Math.floor(level) : 0;
  const index = Math.min(STEAM_LEVEL_SHAPES.length - 1, Math.floor(Math.max(0, safe) / 100));
  return STEAM_LEVEL_SHAPES[index] ?? 'circle';
}

export interface BadgeOutline {
  tag: 'circle' | 'rect' | 'polygon';
  attrs: string;
}

/**
 * Outline geometry for the hollow dashboard badge, in a 52×52 viewBox inset
 * ~2.5px so a 3px stroke is not clipped. Keyed by the `STEAM_LEVEL_SHAPES` names.
 */
export const STEAM_LEVEL_OUTLINES: Record<string, BadgeOutline> = {
  circle: { tag: 'circle', attrs: 'cx="26" cy="26" r="22.5"' },
  squircle: { tag: 'rect', attrs: 'x="3" y="3" width="46" height="46" rx="13"' },
  hex: { tag: 'polygon', attrs: 'points="26,2.5 47.5,14.5 47.5,37.5 26,49.5 4.5,37.5 4.5,14.5"' },
  shield: { tag: 'polygon', attrs: 'points="2.5,2.5 49.5,2.5 49.5,32 26,49.5 2.5,32"' },
  diamond: { tag: 'polygon', attrs: 'points="26,2.5 49.5,26 26,49.5 2.5,26"' },
  octagon: { tag: 'polygon', attrs: 'points="15,2.5 37,2.5 49.5,15 49.5,37 37,49.5 15,49.5 2.5,37 2.5,15"' },
  hexflat: { tag: 'polygon', attrs: 'points="13,2.5 39,2.5 49.5,26 39,49.5 13,49.5 2.5,26"' },
  pentagon: { tag: 'polygon', attrs: 'points="26,2.5 49.5,20 41,49.5 11,49.5 2.5,20"' },
  bevel: { tag: 'polygon', attrs: 'points="8,2.5 44,2.5 49.5,8 49.5,44 44,49.5 8,49.5 2.5,44 2.5,8"' },
};

/** Hollow badge outline for a level: the shape follows `steamLevelShape`. */
export function steamLevelOutline(level: number): BadgeOutline {
  return STEAM_LEVEL_OUTLINES[steamLevelShape(level)] ?? STEAM_LEVEL_OUTLINES['circle']!;
}

export interface XpAwardResult {
  /** XP gained from this message (5–10) or reaction received (10). */
  xpGained: number;
  /** The member's new total XP. */
  xp: number;
  newLevel: number;
  leveledUp: boolean;
}

/**
 * Award a random 5–10 XP (10–20 on weekends) for one eligible message. Each
 * member can earn at most once per `MESSAGE_XP_COOLDOWN_MS` (per guild);
 * returns null while still on cooldown. Reactions, voice and backfill never
 * touch the message cooldown. `timeZone` selects the guild-local weekend; null
 * disables the weekend bonus. XP is stored permanently in the `user_xp` table.
 */
export function awardMessageXp(db: BotDatabase, guildId: string, userId: string, ts: number, timeZone: string | null = null): XpAwardResult | null {
  const row = db.getUserXp(guildId, userId);
  if (row && row.lastMessageXpAt > 0 && ts - row.lastMessageXpAt < MESSAGE_XP_COOLDOWN_MS) return null;
  const before = levelFromXp(row?.xp ?? 0);
  const multiplier = timeZone ? weekendXpMultiplier(timeZone, ts) : 1;
  const xpGained = rollXp(Math.random, multiplier);
  const xp = db.addMessageXp(guildId, userId, xpGained, ts);
  const newLevel = levelFromXp(xp);
  return { xpGained, xp, newLevel, leveledUp: newLevel > before };
}

/**
 * The member who earns XP for a reaction: the author of the reacted-to message,
 * unless the reactor reacted to their own message (self-farming) or the author
 * is unknown. Returns null when nothing should be awarded.
 */
export function reactionXpTarget(authorId: string | null | undefined, reactorId: string): string | null {
  if (!authorId || authorId === reactorId) return null;
  return authorId;
}

/**
 * Award 10 XP for one reaction on the member's message; every reaction earns,
 * doubled on weekends (see `timeZone`). XP is stored permanently in the
 * `user_xp` table.
 */
export function awardReactionXp(db: BotDatabase, guildId: string, userId: string, ts: number, timeZone: string | null = null): XpAwardResult {
  const row = db.getUserXp(guildId, userId);
  const before = levelFromXp(row?.xp ?? 0);
  const multiplier = timeZone ? weekendXpMultiplier(timeZone, ts) : 1;
  const xpGained = REACTION_XP * multiplier;
  const xp = db.addUserXp(guildId, userId, xpGained, ts);
  const newLevel = levelFromXp(xp);
  return { xpGained, xp, newLevel, leveledUp: newLevel > before };
}

/** Flat XP bonus for the winner of a challenge. */
export const CHALLENGE_WINNER_XP = 100;

/**
 * Award the flat `CHALLENGE_WINNER_XP` bonus to a challenge winner. No
 * weekend multiplier or message cooldown; XP is stored permanently in the
 * `user_xp` table.
 */
export function awardChallengeXp(db: BotDatabase, guildId: string, userId: string, ts: number): XpAwardResult {
  const row = db.getUserXp(guildId, userId);
  const before = levelFromXp(row?.xp ?? 0);
  const xp = db.addUserXp(guildId, userId, CHALLENGE_WINNER_XP, ts);
  const newLevel = levelFromXp(xp);
  return { xpGained: CHALLENGE_WINNER_XP, xp, newLevel, leveledUp: newLevel > before };
}

/** Length of one voice XP block. */
export const VOICE_XP_BLOCK_MS = 600_000;
/** Base XP granted per completed voice block. */
export const VOICE_XP_PER_BLOCK = 10;
/** Extra XP added each time the voice XP tier rises. */
export const VOICE_XP_STEP = 5;
/** Blocks per extra voice XP tier above the base hours. */
export const VOICE_XP_STEP_BLOCKS = 3;
/** Voice blocks that keep the base XP rate (first hour). */
export const VOICE_XP_BASE_BLOCKS = 6;
/** XP awarded per reaction on a member's message. */
export const REACTION_XP = 10;
/** A channel needs at least this many non-bot members for voice XP to accrue. */
export const VOICE_XP_MIN_MEMBERS = 2;

/** Whether a voice channel with `memberCount` non-bot members earns voice XP. */
export function voiceXpEligible(memberCount: number): boolean {
  return memberCount >= VOICE_XP_MIN_MEMBERS;
}

/** Whole voice blocks in an elapsed time; partial blocks are dropped. */
export function voiceXpBlocks(elapsedMs: number): number {
  return Math.max(0, Math.floor(elapsedMs / VOICE_XP_BLOCK_MS));
}

/**
 * XP paid for one voice block (1-based index). Blocks 1–6 pay 10 XP, then
 * every 3 blocks add 5 XP: 7–9 = 15, 10–12 = 20, 13–15 = 25, …
 */
export function voiceXpPerBlock(blockIndex: number): number {
  if (blockIndex <= 0) return 0;
  if (blockIndex <= VOICE_XP_BASE_BLOCKS) return VOICE_XP_PER_BLOCK;
  const tiers = Math.ceil((blockIndex - VOICE_XP_BASE_BLOCKS) / VOICE_XP_STEP_BLOCKS);
  return VOICE_XP_PER_BLOCK + VOICE_XP_STEP * tiers;
}

/** Total voice XP for blocks `fromBlock + 1` through `toBlock` inclusive. */
export function voiceXpForBlocks(fromBlock: number, toBlock: number): number {
  if (toBlock <= fromBlock) return 0;
  let total = 0;
  for (let b = Math.max(1, fromBlock + 1); b <= toBlock; b++) total += voiceXpPerBlock(b);
  return total;
}

/**
 * Award progressive XP for every newly completed voice block of one open
 * session. Returns null when no block has completed since the last award, so
 * the ticker can call it freely; XP is stored permanently in `user_xp`.
 * When `eligible` is false (too few non-bot members in the channel), completed
 * blocks are skipped without XP, so solo time is never banked.
 */
export function awardVoiceXp(
  db: BotDatabase,
  guildId: string,
  userId: string,
  row: VoiceXpRow,
  now: number,
  eligible = true,
): XpAwardResult | null {
  const blocks = voiceXpBlocks(now - row.startedAt);
  const delta = blocks - row.awardedBlocks;
  if (delta <= 0) return null;
  if (!eligible) {
    db.skipVoiceXpBlocks(row.id, blocks);
    return null;
  }
  const xpGained = voiceXpForBlocks(row.awardedBlocks, blocks);
  const xp = db.awardVoiceXp(guildId, userId, row.id, blocks, xpGained, now);
  const newLevel = levelFromXp(xp);
  const leveledUp = newLevel > levelFromXp(xp - xpGained);
  return { xpGained, xp, newLevel, leveledUp };
}

export interface LevelUpData {
  userId: string;
  username: string;
  level: number;
  xp: number;
  nextLevelXp: number;
}

/** Text of the level-up card (exported so smoke tests can budget-check it). */
export function levelUpText(data: LevelUpData): string {
  const needed = Math.max(0, data.nextLevelXp - data.xp);
  return [
    '## 🎉 Level up!',
    `<@${data.userId}> just reached **level ${data.level}**!`,
    `-# ${data.username} · ${fmt(needed)} XP to level ${data.level + 1}`,
  ].join('\n');
}

/** Level-up announcement: a small Components V2 card that never pings. */
export function buildLevelUpMessage(data: LevelUpData) {
  const container = new ContainerBuilder().setAccentColor(BLURPLE);
  container.addTextDisplayComponents(new TextDisplayBuilder().setContent(levelUpText(data)));
  return {
    flags: MessageFlags.IsComponentsV2 as const,
    components: [container],
    allowedMentions: NO_MENTIONS,
  };
}

/**
 * Post the level-up announcement in the configured channel. Best-effort: a
 * failed announcement never breaks XP tracking.
 */
export async function announceLevelUp(
  client: Client,
  guildId: string,
  levelupChannelId: string,
  data: { userId: string; username: string; level: number; xp: number },
): Promise<void> {
  try {
    const guild = client.guilds.cache.get(guildId) ?? (await client.guilds.fetch(guildId));
    const channel = await guild.channels.fetch(levelupChannelId).catch(() => null);
    if (!channel || !channel.isSendable()) {
      console.error(`[levels] level-up channel ${levelupChannelId} unavailable in guild ${guildId}`);
      return;
    }
    await (channel as SendableChannels).send(
      buildLevelUpMessage({ ...data, nextLevelXp: levelProgress(data.xp).nextLevelXp }),
    );
    console.log(`[levels] ${data.userId} reached level ${data.level} in guild ${guildId}`);
  } catch (err) {
    console.error(`[levels] level-up announcement failed in guild ${guildId}:`, err);
  }
}
