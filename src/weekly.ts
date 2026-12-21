import {
  AttachmentBuilder,
  ContainerBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MessageFlags,
  SectionBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  TextDisplayBuilder,
  ThumbnailBuilder,
} from 'discord.js';
import { renderDailyChart } from './chart.js';
import type { ChannelRow, ReactionCountRow, UserRow } from './db.js';
import { daySeries, fmt, fmtHoursMinutes, leaderboardLines, weekRangeLabel, type AwardRow, type CrowdPleaserRow, type WeekBounds } from './stats.js';
import { NO_MENTIONS } from './discord.js';

export const WEEKLY_CHART_NAME = 'weekly-chart.png';
export const BLURPLE = 0x5865f2;
/** Same budget as the other Components V2 cards: Discord caps all TextDisplays of a message at 4000. */
export const WEEKLY_TEXT_BUDGET = 3800;

export interface WeeklyStatsData {
  week: WeekBounds;
  timeZone: string;
  weekTotal: number;
  weekReactions: number;
  activeMembers: number;
  total: number;
  topMessagers: UserRow[];
  /** All message authors this week; when present the messagers section lists all of them instead of `topMessagers`. */
  allMessagers?: UserRow[];
  /** Previous week's counts, for the comparison block. */
  prevWeekTotal?: number;
  prevWeekReactions?: number;
  prevActiveMembers?: number;
  /** Total XP per member, for level tags on the top-messager lines. */
  xpByUser?: Record<string, number>;
  /** Previous week's message counts per member, for week-over-week deltas. */
  prevMessagesByUser?: Record<string, number>;
  topChannels: ChannelRow[];
  topGiven: ReactionCountRow[];
  topReceived: ReactionCountRow[];
  perDay: { day: string; count: number }[];
  crowdPleasers?: CrowdPleaserRow[];
  silentSpectators?: AwardRow[];
  /** Most image attachments sent. */
  photographers?: { userId: string; count: number }[];
  /** Most social media links sent. */
  influencers?: { userId: string; count: number }[];
  /** Voice time per member (AFK excluded), most first. */
  topVoice?: { userId: string; ms: number }[];
  guildIconUrl?: string | null;
}

/** "1. <@id> — **12h 30m**" lines, or a dash when empty. */
export function voiceRanked(rows: { userId: string; ms: number }[]): string {
  return rows.length > 0 ? rows.map((r, i) => `${i + 1}. <@${r.userId}> — **${fmtHoursMinutes(r.ms)}**`).join('\n') : '—';
}

/** Coloured numeric delta for a Discord ANSI code block: green up, red down, grey unchanged. */
export function deltaAnsi(cur: number, prev: number): string {
  if (cur > prev) return `\u001b[32m+${fmt(cur - prev)}\u001b[0m`;
  if (cur < prev) return `\u001b[31m-${fmt(prev - cur)}\u001b[0m`;
  return '\u001b[90m±0\u001b[0m';
}

/** Comparison block against the previous week, or null when there is no previous-week data. */
export function previousWeekComparison(data: WeeklyStatsData): string | null {
  const { prevWeekTotal, prevWeekReactions, prevActiveMembers } = data;
  if (prevWeekTotal === undefined || prevWeekReactions === undefined || prevActiveMembers === undefined) return null;
  if (prevWeekTotal <= 0 && prevWeekReactions <= 0 && prevActiveMembers <= 0) return null;
  return [
    '-# vs previous week',
    '```ansi',
    `Messages        ${deltaAnsi(data.weekTotal, prevWeekTotal)}`,
    `Reactions       ${deltaAnsi(data.weekReactions, prevWeekReactions)}`,
    `Active members  ${deltaAnsi(data.activeMembers, prevActiveMembers)}`,
    '```',
  ].join('\n');
}

/**
 * Top-messagers section trimmed to fit `budget` chars (heading never trimmed). Shrinks from the
 * end and ends with `-# +N more` when rows are left out.
 */
export function messagerSection(
  rows: UserRow[],
  total: number,
  xpByUser: Record<string, number> | undefined,
  budget: number,
  prevByUser?: Record<string, number>,
): string {
  const heading = '### 🏆 Top messagers';
  if (rows.length === 0) return [heading, ...leaderboardLines(rows, total, xpByUser, prevByUser)].join('\n');
  const lines = leaderboardLines(rows, total, xpByUser, prevByUser);
  let acc = heading.length;
  let best = -1;
  for (let k = 0; k <= lines.length; k++) {
    if (k > 0) acc += 1 + lines[k - 1]!.length;
    const suffix = k < lines.length ? `\n-# +${fmt(lines.length - k)} more` : '';
    if (acc + suffix.length <= budget) best = k;
    else break;
  }
  if (best < 0) return heading;
  const suffix = best < lines.length ? `\n-# +${fmt(lines.length - best)} more` : '';
  return [heading, ...lines.slice(0, best)].join('\n') + suffix;
}

function ranked(rows: ReactionCountRow[]): string {
  return rows.length > 0 ? rows.map((r, i) => `${i + 1}. <@${r.userId}> — **${fmt(r.count)}**`).join('\n') : '—';
}

/** Text of the "Awards" section of the weekly message. */
export function awardsText(
  crowd: CrowdPleaserRow[],
  spectators: AwardRow[],
  photographers: { userId: string; count: number }[] = [],
  influencers: { userId: string; count: number }[] = [],
): string {
  const crowdLines =
    crowd.length > 0 ? crowd.map((r, i) => `${i + 1}. <@${r.userId}> — **${r.ratio.toFixed(1)}** per msg`).join('\n') : '—';
  const spectatorLines =
    spectators.length > 0
      ? spectators.map((r, i) => `${i + 1}. <@${r.userId}> — **${fmt(r.given)}** ${r.given === 1 ? 'reaction' : 'reactions'}`).join('\n')
      : '—';
  const photographerLines = photographers.length > 0 ? photographers.map((r) => `<@${r.userId}> — **${fmt(r.count)}**`).join('\n') : '—';
  const influencerLines = influencers.length > 0 ? influencers.map((r) => `<@${r.userId}> — **${fmt(r.count)}**`).join('\n') : '—';
  return [
    '### 🏅 Awards',
    '**🎭 Crowd pleaser** · most reactions per message',
    crowdLines,
    '',
    '**👀 Silent spectator** · reacts a lot, barely talks',
    spectatorLines,
    '',
    '**📸 Photographer** · most images sent',
    photographerLines,
    '',
    '**📣 Influencer** · most social links',
    influencerLines,
  ].join('\n');
}

export function divider(): SeparatorBuilder {
  return new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small);
}

/** Pure builder: turns already-queried weekly data into a Components V2 message payload. */
export function buildWeeklyStatsMessage(data: WeeklyStatsData) {
  const counts = new Map(data.perDay.map((d) => [d.day, d.count]));
  const chart = renderDailyChart(daySeries(data.week, data.timeZone).map((d) => ({ label: d.label, count: counts.get(d.key) ?? 0 })));

  const headerText = [
    '## 📊 Weekly stats',
    `-# ${weekRangeLabel(data.week, data.timeZone)}`,
    '',
    `**${fmt(data.weekTotal)}** messages · **${fmt(data.weekReactions)}** reactions · **${fmt(data.activeMembers)}** active members`,
    `-# ${fmt(data.total)} messages all time`,
  ].join('\n');
  const comparison = previousWeekComparison(data);
  const header = new TextDisplayBuilder().setContent(headerText);

  const container = new ContainerBuilder().setAccentColor(BLURPLE);
  if (data.guildIconUrl) {
    container.addSectionComponents(
      new SectionBuilder().addTextDisplayComponents(header).setThumbnailAccessory(new ThumbnailBuilder().setURL(data.guildIconUrl)),
    );
  } else {
    container.addTextDisplayComponents(header);
  }
  if (comparison !== null) {
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(comparison));
  }

  const channels =
    data.topChannels.length > 0
      ? data.topChannels.map((c, i) => `${i + 1}. <#${c.channelId}> — **${fmt(c.count)}**`).join('\n')
      : '—';
  const channelsText = `### 💬 Most used channels\n${channels}`;
  const reactionsText = ['### 😄 Reactions', '**Given**', ranked(data.topGiven), '', '**Received**', ranked(data.topReceived)].join('\n');
  const voiceText = `### 🎙️ Voice time\n${voiceRanked(data.topVoice ?? [])}`;
  const awards = awardsText(data.crowdPleasers ?? [], data.silentSpectators ?? [], data.photographers ?? [], data.influencers ?? []);
  const perDayText = '### 📈 Messages per day';

  const fixedTotal = [headerText, comparison ?? '', channelsText, reactionsText, voiceText, awards, perDayText].reduce((n, t) => n + t.length, 0);
  const messagersText = messagerSection(
    data.allMessagers ?? data.topMessagers,
    data.weekTotal,
    data.xpByUser,
    WEEKLY_TEXT_BUDGET - fixedTotal,
    data.prevMessagesByUser,
  );

  container
    .addSeparatorComponents(divider())
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(messagersText))
    .addSeparatorComponents(divider())
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(channelsText))
    .addSeparatorComponents(divider())
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(reactionsText))
    .addSeparatorComponents(divider())
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(voiceText))
    .addSeparatorComponents(divider())
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(awards))
    .addSeparatorComponents(divider())
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(perDayText))
    .addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(`attachment://${WEEKLY_CHART_NAME}`)));

  return {
    flags: MessageFlags.IsComponentsV2 as const,
    components: [container],
    files: [new AttachmentBuilder(chart, { name: WEEKLY_CHART_NAME })],
    allowedMentions: NO_MENTIONS,
  };
}
