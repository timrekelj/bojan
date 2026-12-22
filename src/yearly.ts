import {
  AttachmentBuilder,
  ContainerBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MessageFlags,
  SectionBuilder,
  TextDisplayBuilder,
  ThumbnailBuilder,
} from 'discord.js';
import { renderDailyChart, renderHeatmap } from './chart.js';
import type { DayCount, EmojiRow, MessageActivityRow, ReactionCountRow } from './db.js';
import { NO_MENTIONS } from './discord.js';
import type { MonthlyRecapData } from './monthly.js';
import { peakHoursText } from './monthly.js';
import { fmt, fmtHoursMinutes, leaderboardLines, localParts, yearLabel, type YearBounds } from './stats.js';
import { BLURPLE, divider, voiceRanked } from './weekly.js';

export const YEARLY_CHART_NAME = 'yearly-chart.png';
export const YEARLY_HEATMAP_NAME = 'yearly-heatmap.png';
export const YEARLY_TEXT_BUDGET = 3800;

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export interface PersonalYear {
  userId: string;
  messages: number;
  voiceMs: number;
  reactionsGiven: number;
  reactionsReceived: number;
  /** Distinct local days with at least one message. */
  activeDays: number;
  topChannel: { channelId: string; count: number } | null;
  /** 0 = Monday .. 6 = Sunday. */
  busiestWeekday: number | null;
  /** 0-23 local hour. */
  peakHour: number | null;
  /** Busiest local day, keyed YYYY-MM-DD. */
  topDay: { day: string; count: number } | null;
}

export interface YearlyRecapData extends Omit<MonthlyRecapData, 'month'> {
  year: YearBounds;
  months: { key: string; label: string; count: number }[];
  busiestDay: DayCount | null;
  busiestMonth: { key: string; label: string; count: number } | null;
  topEmoji: EmojiRow | null;
  activeDays: { userId: string; days: number }[];
  weekendWarriors: { userId: string; share: number; weekend: number; messages: number }[];
  personal?: PersonalYear;
}

/** The 12 calendar months of a year, with YYYY-MM keys and short labels. */
export function yearMonths(year: YearBounds): { key: string; label: string }[] {
  const base = Number(year.key);
  return MONTH_SHORT.map((label, i) => ({ key: `${base}-${String(i + 1).padStart(2, '0')}`, label }));
}

/** Sum per-day message counts into YYYY-MM buckets. */
export function monthlyTotals(perDay: DayCount[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const row of perDay) {
    const key = row.day.slice(0, 7);
    out.set(key, (out.get(key) ?? 0) + row.count);
  }
  return out;
}

/**
 * Selectable wrapped years: from the year of the first message through the current year,
 * newest first. Empty when there is no recorded message. Pure.
 */
export function wrappedYears(timeZone: string, firstTs: number | null | undefined, now: Date | number): number[] {
  if (firstTs === null || firstTs === undefined) return [];
  const firstYear = localParts(timeZone, new Date(firstTs)).y;
  const currentYear = localParts(timeZone, typeof now === 'number' ? new Date(now) : now).y;
  const out: number[] = [];
  for (let y = currentYear; y >= firstYear; y--) out.push(y);
  return out;
}

/** One member's year in numbers, computed from their messages plus their pre-aggregated totals. */
export function personalYear(
  rows: MessageActivityRow[],
  timeZone: string,
  userId: string,
  totals: { messages: number; voiceMs: number; given: number; received: number },
): PersonalYear {
  const mine = rows.filter((r) => r.userId === userId);
  const days = new Set<string>();
  const channels = new Map<string, number>();
  const weekdays = new Array<number>(7).fill(0);
  const hours = new Array<number>(24).fill(0);
  const dayCounts = new Map<string, number>();
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    weekday: 'short',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit',
  });
  const weekdayIndex: Record<string, number> = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };
  for (const r of mine) {
    const parts: Record<string, string> = {};
    for (const p of dtf.formatToParts(new Date(r.ts))) parts[p.type] = p.value;
    const dayKey = `${parts.year}-${parts.month}-${parts.day}`;
    days.add(dayKey);
    dayCounts.set(dayKey, (dayCounts.get(dayKey) ?? 0) + 1);
    channels.set(r.channelId, (channels.get(r.channelId) ?? 0) + 1);
    const wd = weekdayIndex[parts.weekday ?? ''] ?? 0;
    weekdays[wd]!++;
    const hour = Number(parts.hour) % 24;
    hours[hour]!++;
  }
  let topChannel: PersonalYear['topChannel'] = null;
  for (const [channelId, count] of channels) {
    if (!topChannel || count > topChannel.count || (count === topChannel.count && channelId < topChannel.channelId)) topChannel = { channelId, count };
  }
  let topDay: PersonalYear['topDay'] = null;
  for (const [day, count] of dayCounts) {
    if (!topDay || count > topDay.count || (count === topDay.count && day < topDay.day)) topDay = { day, count };
  }
  let busiestWeekday: number | null = null;
  for (let d = 0; d < 7; d++) {
    if (weekdays[d]! > 0 && (busiestWeekday === null || weekdays[d]! > weekdays[busiestWeekday]!)) busiestWeekday = d;
  }
  let peakHour: number | null = null;
  for (let h = 0; h < 24; h++) {
    if (hours[h]! > 0 && (peakHour === null || hours[h]! > hours[peakHour]!)) peakHour = h;
  }
  return {
    userId,
    messages: totals.messages,
    voiceMs: totals.voiceMs,
    reactionsGiven: totals.given,
    reactionsReceived: totals.received,
    activeDays: days.size,
    topChannel,
    busiestWeekday,
    peakHour,
    topDay,
  };
}

const plural = (n: number, one: string, many: string): string => (n === 1 ? one : many);

function numbered(lines: string[]): string {
  return lines.length > 0 ? lines.map((l, i) => `${i + 1}. ${l}`).join('\n') : '—';
}

function textTotal(texts: string[]): number {
  return texts.reduce((n, t) => n + t.length, 0);
}

function fitBudget(steps: number[], build: (cap: number) => string[]): string[] {
  let texts: string[] = [];
  for (const cap of steps) {
    texts = build(cap);
    if (textTotal(texts) <= YEARLY_TEXT_BUDGET) return texts;
  }
  return texts;
}

function recapHeader(data: YearlyRecapData): string {
  return [
    '## 🎉 Yearly recap',
    `-# ${yearLabel(data.year.key)}`,
    '',
    `**${fmt(data.monthTotal)}** messages · **${fmt(data.monthReactions)}** reactions · **${fmt(data.activeMembers)}** active members · **${fmt(Math.floor(data.voiceMs / 3_600_000))}h** in voice`,
    `-# ${fmt(data.total)} messages all time`,
  ].join('\n');
}

/** Text blocks of the yearly recap message in order; `cap` limits every list. Index 0 is the header. */
function recapTexts(data: YearlyRecapData, cap: number): string[] {
  const n = (base: number): number => Math.min(base, cap);
  const ranked = (rows: ReactionCountRow[]): string => numbered(rows.slice(0, n(3)).map((r) => `<@${r.userId}> — **${fmt(r.count)}**`));
  const top = data.topMessagers.slice(0, n(5));
  const channels = numbered(data.topChannels.slice(0, n(5)).map((c) => `<#${c.channelId}> — **${fmt(c.count)}**`));
  return [
    recapHeader(data),
    ['### 🏆 Top messagers', ...(top.length > 0 ? leaderboardLines(top, data.monthTotal, data.xpByUser) : ['—'])].join('\n'),
    `### 💬 Most used channels\n${channels}`,
    ['### 😄 Reactions', '**Given**', ranked(data.topGiven), '', '**Received**', ranked(data.topReceived)].join('\n'),
    `### 🎙️ Voice time\n${voiceRanked(data.topVoice.slice(0, n(5)))}`,
    '### 📈 Messages per month',
    `### ⏰ Peak hours\n${peakHoursText(data.heatmap)}`,
  ];
}

/** Pure builder: the first yearly message (stats, monthly chart, heatmap). */
export function buildYearlyRecapMessage(data: YearlyRecapData) {
  const texts = fitBudget([Infinity, 3, 2, 1], (cap) => recapTexts(data, cap));
  const text = (i: number): TextDisplayBuilder => new TextDisplayBuilder().setContent(texts[i]!);

  const chart = renderDailyChart(data.months.map((m) => ({ label: m.label, count: m.count })), { title: 'Messages per month' });
  const heatmap = renderHeatmap(data.heatmap);

  const container = new ContainerBuilder().setAccentColor(BLURPLE);
  if (data.guildIconUrl) {
    container.addSectionComponents(new SectionBuilder().addTextDisplayComponents(text(0)).setThumbnailAccessory(new ThumbnailBuilder().setURL(data.guildIconUrl)));
  } else {
    container.addTextDisplayComponents(text(0));
  }
  container
    .addSeparatorComponents(divider())
    .addTextDisplayComponents(text(1))
    .addSeparatorComponents(divider())
    .addTextDisplayComponents(text(2))
    .addSeparatorComponents(divider())
    .addTextDisplayComponents(text(3))
    .addSeparatorComponents(divider())
    .addTextDisplayComponents(text(4))
    .addSeparatorComponents(divider())
    .addTextDisplayComponents(text(5))
    .addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(`attachment://${YEARLY_CHART_NAME}`)))
    .addSeparatorComponents(divider())
    .addTextDisplayComponents(text(6))
    .addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(`attachment://${YEARLY_HEATMAP_NAME}`)));

  return {
    flags: MessageFlags.IsComponentsV2 as const,
    components: [container],
    files: [new AttachmentBuilder(chart, { name: YEARLY_CHART_NAME }), new AttachmentBuilder(heatmap, { name: YEARLY_HEATMAP_NAME })],
    allowedMentions: NO_MENTIONS,
  };
}

/** One award: bold title, `·` subtitle, then up to `cap` numbered lines (a dash when empty). */
function award(title: string, subtitle: string, lines: string[], cap: number, plain = false): string {
  const body = plain ? (lines[0] ?? '—') : numbered(lines.slice(0, cap));
  return `**${title}** · ${subtitle}\n${body}`;
}

/** Text blocks of the yearly awards message; `cap` limits every list. Index 0 is the header, the rest are groups. */
function awardsTexts(data: YearlyRecapData, cap: number): string[] {
  const m = data.topMessage;
  const message = m
    ? [`<@${m.authorId}> in <#${m.channelId}> — **${fmt(m.count)}** ${plural(m.count, 'reaction', 'reactions')} · [Jump](https://discord.com/channels/${data.guildId}/${m.channelId}/${m.messageId})`]
    : [];
  const jm = data.jokeMessage;
  const joke = jm
    ? [`<@${jm.authorId}> — **${fmt(jm.count)}** ${plural(jm.count, 'reaction', 'reactions')} · [Jump](https://discord.com/channels/${data.guildId}/${jm.channelId}/${jm.messageId})`]
    : [];
  const count = (c: number, one: string, many: string): string => `**${fmt(c)}** ${plural(c, one, many)}`;
  const pct = (share: number): string => `**${Math.round(share * 100)}%** one-word`;
  const pair = (a: string, b: string, tail: string): string => `<@${a}> & <@${b}> — ${tail}`;
  const member = data.topMessagers.slice(0, 1).map((r) => `<@${r.userId}> — ${count(r.messages, 'msg', 'msgs')}`);
  const emoji = data.topEmoji ? [`${data.topEmoji.emojiLabel} — ${count(data.topEmoji.count, 'use', 'uses')}`] : [];

  return [
    `## 🏆 Yearly awards · ${yearLabel(data.year.key)}`,
    [
      award('🏆 Member of the year', 'most messages', member, 1, true),
      '',
      award('⭐ Message of the year', 'most reactions on one message', message, 1, true),
      ...(data.jokeChannelId
        ? ['', award('😂 Joke of the year', `most reactions in <#${data.jokeChannelId}>`, joke, 1, true)]
        : []),
      '',
      award('🎭 Crowd pleaser of the year', 'most reactions per message', data.crowdPleasers.map((r) => `<@${r.userId}> — **${r.ratio.toFixed(1)}** per msg`), cap),
      '',
      award('👀 Silent spectator of the year', 'reacts a lot, barely talks', data.silentSpectators.map((r) => `<@${r.userId}> — ${count(r.given, 'reaction', 'reactions')}`), cap),
      '',
      award('💞 Biggest fan of the year', 'reacted most to one person', data.biggestFans.map((r) => `<@${r.reactorId}> → <@${r.authorId}> — **${fmt(r.count)}**`), cap),
    ].join('\n'),
    [
      award('🦉 Night owl of the year', 'midnight–5am', data.nightOwls.map((r) => `<@${r.userId}> — ${count(r.count, 'msg', 'msgs')}`), cap),
      '',
      award('🐓 Early bird of the year', '5–8am', data.earlyBirds.map((r) => `<@${r.userId}> — ${count(r.count, 'msg', 'msgs')}`), cap),
      '',
      award('🗣️ Conversation starter of the year', 'first message after 1h+ of silence', data.starters.map((r) => `<@${r.userId}> — ${count(r.count, 'start', 'starts')}`), cap),
      '',
      award('🔥 Streak of the year', 'most days in a row', data.streaks.map((r) => `<@${r.userId}> — ${count(r.days, 'day', 'days')}`), cap),
    ].join('\n'),
    award('🤝 Voice buddies of the year', 'most time in a call together', data.buddies.map((r) => pair(r.a, r.b, `**${fmtHoursMinutes(r.ms)}**`)), cap),
    [
      award('✍️ Novelist of the year', 'longest messages', data.novelists.map((r) => `<@${r.userId}> — **${r.avgWords.toFixed(1)}** words/msg`), cap),
      '',
      award('🤏 One-word replier of the year', 'shortest replies', data.oneWorders.map((r) => `<@${r.userId}> — ${pct(r.share)}`), cap),
      '',
      award('✏️ Typo king of the year', 'edits & deletes per message', data.typoKings.map((r) => `<@${r.userId}> — **${Math.round(r.rate * 100)}%** edited · ${count(r.edits, 'edit', 'edits')} · ${count(r.deletes, 'delete', 'deletes')}`), cap),
      '',
      award('📸 Photographer of the year', 'most images sent', (data.photographers ?? []).map((r) => `<@${r.userId}> — ${count(r.count, 'image', 'images')}`), cap),
      '',
      award('📣 Influencer of the year', 'most social links', (data.influencers ?? []).map((r) => `<@${r.userId}> — ${count(r.count, 'link', 'links')}`), cap),
    ].join('\n'),
    [
      award('📅 Most active days', 'most days with a message', data.activeDays.map((r) => `<@${r.userId}> — ${count(r.days, 'day', 'days')}`), cap),
      '',
      award('🏖️ Weekend warrior', 'highest share of weekend messages', data.weekendWarriors.map((r) => `<@${r.userId}> — **${Math.round(r.share * 100)}%** weekend · ${count(r.weekend, 'msg', 'msgs')}`), cap),
      '',
      award('😍 Emoji of the year', 'most used reaction', emoji, 1, true),
    ].join('\n'),
  ];
}

/** Pure builder: the second yearly message (awards). */
export function buildYearlyAwardsMessage(data: YearlyRecapData) {
  const texts = fitBudget([3, 2, 1, 0], (cap) => awardsTexts(data, cap));
  const container = new ContainerBuilder().setAccentColor(0xf1c40f);
  texts.forEach((t, i) => {
    if (i > 0) container.addSeparatorComponents(divider());
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(t));
  });
  return {
    flags: MessageFlags.IsComponentsV2 as const,
    components: [container],
    allowedMentions: NO_MENTIONS,
  };
}
