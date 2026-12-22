import { check, section, runChecks, tempDir } from './helpers.js';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { MessageFlags } from 'discord.js';
import { BotDatabase } from '../src/db.js';
import { currentYearBounds, isYearlyDue, lastYearBounds, yearBounds, yearLabel, zonedToUtcMs } from '../src/stats.js';
import { mostActiveDays, weekendWarriors } from '../src/recap.js';
import { buildYearlyAwardsMessage, buildYearlyRecapMessage, monthlyTotals, personalYear, wrappedYears, yearMonths, type YearlyRecapData } from '../src/yearly.js';
import { gatherYearlyData, postYearlyRecap, yearlyAction } from '../src/scheduler.js';

const textsOf = (components: { toJSON(): unknown }[]): string[] => {
  const out: string[] = [];
  const walk = (x: unknown): void => {
    if (Array.isArray(x)) x.forEach(walk);
    else if (x && typeof x === 'object') {
      const o = x as Record<string, unknown>;
      if (o.type === 10 && typeof o.content === 'string') out.push(o.content);
      Object.values(o).forEach(walk);
    }
  };
  walk(components.map((c) => c.toJSON()));
  return out;
};

const HR = 3_600_000;
const MIN = 60_000;
const len = (t: string[]): number => t.reduce((n, s) => n + s.length, 0);

section('yearly bounds and schedule');
{
  const utc = yearBounds('UTC', 2026);
  const lj = yearBounds('Europe/Ljubljana', 2026);
  check(
    'yearBounds: local midnight start/end, key YYYY, timezone offset',
    utc.key === '2026' && utc.start === Date.UTC(2026, 0, 1) && utc.end === Date.UTC(2027, 0, 1) &&
      lj.start === Date.UTC(2025, 11, 31, 23) && lj.end === Date.UTC(2026, 11, 31, 23) && lj.key === '2026',
    JSON.stringify({ utc, lj }),
  );
  const dec31 = new Date('2026-12-31T23:30:00Z');
  check(
    'currentYearBounds/lastYearBounds: timezone decides the year at New Year',
    currentYearBounds('UTC', dec31).key === '2026' && lastYearBounds('UTC', dec31).key === '2025' &&
      currentYearBounds('Europe/Ljubljana', dec31).key === '2027' && lastYearBounds('Europe/Ljubljana', dec31).key === '2026',
  );
  check('yearLabel: string form', yearLabel(2026) === '2026' && yearLabel('2026') === '2026');

  // Europe/Ljubljana: 1 Jan 2027 00:00 local = 2026-12-31T23:00Z, 00:01 = 23:01Z
  const tz = 'Europe/Ljubljana';
  const before = new Date('2026-12-31T23:00:00Z');
  const due = new Date('2026-12-31T23:01:00Z');
  check(
    'isYearlyDue: 1 Jan 00:01 local boundary, timezone aware',
    isYearlyDue(tz, before, '2026') === false && isYearlyDue(tz, due, '2026') === true &&
      isYearlyDue(tz, new Date('2026-12-31T22:59:59Z'), '2026') === false &&
      isYearlyDue('UTC', new Date('2027-01-01T00:00:00Z'), '2026') === false &&
      isYearlyDue('UTC', new Date('2027-01-01T00:01:00Z'), '2026') === true,
    `${zonedToUtcMs(tz, 2027, 1, 1, 0, 1)} ${before.getTime()}`,
  );
  check(
    'isYearlyDue: never again once the current year key is stored; catches up later in the year',
    isYearlyDue(tz, due, '2027') === false && isYearlyDue(tz, new Date('2027-06-15T12:00:00Z'), '2026') === true &&
      isYearlyDue(tz, new Date('2027-06-15T12:00:00Z'), '2027') === false,
  );
  check(
    'yearlyAction: seeds without posting, posts when due, stays quiet after',
    yearlyAction(null, tz, before) === 'seed' && yearlyAction(undefined, tz, due) === 'seed' &&
      yearlyAction('2026', tz, before) === 'none' && yearlyAction('2026', tz, due) === 'post' &&
      yearlyAction('2027', tz, due) === 'none' && yearlyAction('2026', tz, new Date('2027-08-01T00:00:00Z')) === 'post',
  );
}

section('yearly pure helpers');
{
  const y = yearBounds('UTC', 2026);
  const months = yearMonths(y);
  check(
    'yearMonths: 12 months with YYYY-MM keys and short labels',
    months.length === 12 && months[0]!.key === '2026-01' && months[0]!.label === 'Jan' && months[11]!.key === '2026-12' && months[11]!.label === 'Dec',
  );
  const totals = monthlyTotals([
    { day: '2026-01-02', count: 3 },
    { day: '2026-01-31', count: 2 },
    { day: '2026-03-01', count: 5 },
  ]);
  check('monthlyTotals: sums days into months', totals.get('2026-01') === 5 && totals.get('2026-03') === 5 && (totals.get('2026-02') ?? 0) === 0 && totals.size === 2);

  check(
    'wrappedYears: first message year..current, newest first, timezone aware, empty without history',
    wrappedYears('UTC', Date.UTC(2024, 5, 1), new Date(Date.UTC(2026, 11, 1))).join() === '2026,2025,2024' &&
      wrappedYears('UTC', null, new Date(Date.UTC(2026, 11, 1))).length === 0 &&
      wrappedYears('Europe/Ljubljana', Date.UTC(2023, 11, 31, 23, 30), new Date(Date.UTC(2026, 11, 1))).join() === '2026,2025,2024',
  );

  // local day/weekday helpers with UTC timestamps
  const row = (userId: string, ts: number) => ({ userId, channelId: 'c1', ts, words: 1, images: 0, socialLinks: 0 });
  const activeRows = [
    row('a', Date.UTC(2026, 0, 1, 10)), row('a', Date.UTC(2026, 0, 1, 11)), row('a', Date.UTC(2026, 0, 2, 10)),
    row('a', Date.UTC(2026, 0, 4, 10)),
    row('b', Date.UTC(2026, 0, 1, 10)), row('b', Date.UTC(2026, 0, 3, 10)),
    row('c', Date.UTC(2026, 0, 1, 10)),
  ];
  check(
    'mostActiveDays: distinct local days per user, ranked desc then user id',
    JSON.stringify(mostActiveDays(activeRows, 'UTC', 2)) === JSON.stringify([{ userId: 'a', days: 3 }, { userId: 'b', days: 2 }]) &&
      mostActiveDays(activeRows, 'UTC', 3)[2]?.userId === 'c',
  );

  // 2026-01-03 Sat, 2026-01-04 Sun, 2026-01-05 Mon
  const wkRows = [
    row('a', Date.UTC(2026, 0, 3, 10)), row('a', Date.UTC(2026, 0, 3, 11)), row('a', Date.UTC(2026, 0, 4, 10)), row('a', Date.UTC(2026, 0, 5, 10)),
    row('b', Date.UTC(2026, 0, 3, 10)), row('b', Date.UTC(2026, 0, 4, 10)), row('b', Date.UTC(2026, 0, 5, 10)), row('b', Date.UTC(2026, 0, 5, 11)),
    row('c', Date.UTC(2026, 0, 3, 10)),
    row('d', Date.UTC(2026, 0, 5, 10)), row('d', Date.UTC(2026, 0, 5, 11)),
  ];
  const ww = weekendWarriors(wkRows, 'UTC', 5, 2);
  check(
    'weekendWarriors: Sat/Sun share with min messages, shared ties by weekend count then user id',
    ww.length === 2 && ww[0]!.userId === 'a' && ww[0]!.share === 0.75 && ww[0]!.weekend === 3 && ww[0]!.messages === 4 &&
      ww[1]!.userId === 'b' && ww[1]!.share === 0.5 && ww[1]!.weekend === 2 && !ww.some((r) => r.userId === 'c' || r.userId === 'd'),
    JSON.stringify(ww),
  );

  const pRows = [
    row('a', Date.UTC(2026, 0, 5, 10)), // Mon
    row('a', Date.UTC(2026, 0, 5, 11)),
    { ...row('a', Date.UTC(2026, 0, 6, 10)), channelId: 'c2' }, // Tue
    row('a', Date.UTC(2026, 0, 12, 9)), // Mon
    row('b', Date.UTC(2026, 0, 7, 12)),
  ];
  const p = personalYear(pRows, 'UTC', 'a', { messages: 4, voiceMs: 2 * HR, given: 7, received: 9 });
  check(
    'personalYear: only the user, active days, top channel/day, busiest weekday and peak hour',
    p.userId === 'a' && p.messages === 4 && p.voiceMs === 2 * HR && p.reactionsGiven === 7 && p.reactionsReceived === 9 &&
      p.activeDays === 3 && p.topChannel?.channelId === 'c1' && p.topChannel.count === 3 &&
      p.busiestWeekday === 0 && p.peakHour === 10 && p.topDay?.day === '2026-01-05' && p.topDay.count === 2,
    JSON.stringify(p),
  );
  check(
    'personalYear: empty user has zeroed stats and null picks',
    JSON.stringify(personalYear(pRows, 'UTC', 'nobody', { messages: 0, voiceMs: 0, given: 0, received: 0 })) ===
      JSON.stringify({ userId: 'nobody', messages: 0, voiceMs: 0, reactionsGiven: 0, reactionsReceived: 0, activeDays: 0, topChannel: null, busiestWeekday: null, peakHour: null, topDay: null }),
  );
}

section('yearly message builders');
{
  const Y = yearBounds('UTC', 2026);
  const emptyGrid = Array.from({ length: 7 }, () => new Array<number>(24).fill(0));
  const emptyYearly: YearlyRecapData = {
    guildId: 'g1', year: Y, timeZone: 'UTC', monthTotal: 0, monthReactions: 0, activeMembers: 0, voiceMs: 0, total: 0,
    topMessagers: [], topChannels: [], topGiven: [], topReceived: [], topVoice: [], perDay: [], heatmap: emptyGrid, topMessage: null,
    crowdPleasers: [], silentSpectators: [], biggestFans: [], nightOwls: [], earlyBirds: [], starters: [], streaks: [], buddies: [],
    novelists: [], oneWorders: [], typoKings: [], months: yearMonths(Y).map((m) => ({ ...m, count: 0 })),
    busiestDay: null, busiestMonth: null, topEmoji: null, activeDays: [], weekendWarriors: [],
  };
  const grid = emptyGrid.map((r) => [...r]);
  grid[5]![22] = 123;
  grid[5]![21] = 50;
  grid[1]![21] = 100;
  const months = yearMonths(Y).map((m, i) => ({ ...m, count: i === 0 ? 400 : i === 1 ? 50 : 0 }));
  const fullYearly: YearlyRecapData = {
    ...emptyYearly,
    monthTotal: 12345, monthReactions: 678, activeMembers: 15, voiceMs: 245 * HR + 10 * MIN, total: 99999,
    topMessagers: [{ userId: 'u1', messages: 900 }, { userId: 'u2', messages: 500 }, { userId: 'u3', messages: 100 }, { userId: 'u4', messages: 50 }, { userId: 'u5', messages: 10 }, { userId: 'u6', messages: 1 }],
    xpByUser: { u1: 650 },
    topChannels: [{ channelId: 'c1', count: 9000 }, { channelId: 'c2', count: 100 }],
    topGiven: [{ userId: 'u2', count: 200 }], topReceived: [{ userId: 'u1', count: 300 }],
    topVoice: [{ userId: 'v1', ms: 40 * HR + 30 * MIN }, { userId: 'v2', ms: 2 * HR }],
    perDay: [{ day: '2026-01-03', count: 400 }, { day: '2026-02-04', count: 50 }],
    heatmap: grid,
    topMessage: { messageId: 'm1', channelId: 'c1', authorId: 'u1', count: 23 },
    jokeChannelId: 'c-joke',
    jokeMessage: { messageId: 'm-joke', channelId: 'c-joke', authorId: 'u8', count: 3 },
    crowdPleasers: [{ userId: 'u1', messages: 10, received: 24, given: 0, ratio: 2.4 }],
    silentSpectators: [{ userId: 'u9', messages: 0, received: 0, given: 42 }, { userId: 'u8', messages: 0, received: 0, given: 1 }],
    biggestFans: [{ reactorId: 'u2', authorId: 'u1', count: 42 }],
    nightOwls: [{ userId: 'u3', count: 42 }, { userId: 'u4', count: 1 }],
    earlyBirds: [{ userId: 'u5', count: 7 }],
    starters: [{ userId: 'u2', count: 12 }, { userId: 'u3', count: 1 }],
    streaks: [{ userId: 'u1', days: 21 }, { userId: 'u2', days: 1 }],
    buddies: [{ a: 'v1', b: 'v2', ms: 8 * HR + 10 * MIN }],
    novelists: [{ userId: 'u7', avgWords: 18.24, messages: 30 }],
    oneWorders: [{ userId: 'u6', share: 0.64, oneWord: 32, messages: 50 }],
    typoKings: [{ userId: 'u4', edits: 31, deletes: 4, messages: 100, rate: 0.35 }, { userId: 'u5', edits: 1, deletes: 1, messages: 50, rate: 0.04 }],
    months,
    busiestDay: { day: '2026-01-03', count: 400 },
    busiestMonth: { key: '2026-01', label: 'Jan', count: 400 },
    topEmoji: { emojiKey: '🎯', emojiLabel: '🎯', count: 42 },
    activeDays: [{ userId: 'u1', days: 200 }, { userId: 'u2', days: 50 }],
    weekendWarriors: [{ userId: 'u2', share: 0.75, weekend: 30, messages: 40 }],
    guildIconUrl: 'https://example.com/icon.png',
  };

  const recap = buildYearlyRecapMessage(fullYearly);
  const recapJson = JSON.stringify(recap.components.map((c) => c.toJSON()));
  const recapText = textsOf(recap.components).join('\n---\n');
  check(
    'yearly recap: Components V2, one blurple container, no pings, no content',
    (recap.flags & MessageFlags.IsComponentsV2) !== 0 && recap.components.length === 1 && recapJson.includes('"accent_color":5793266') && recap.allowedMentions.parse.length === 0 && !('content' in recap),
  );
  check(
    'yearly recap: two yearly attachments, both referenced',
    recap.files.map((f) => f.name).join() === 'yearly-chart.png,yearly-heatmap.png' && recapJson.includes('attachment://yearly-chart.png') && recapJson.includes('attachment://yearly-heatmap.png') && recapJson.includes('https://example.com/icon.png'),
  );
  check(
    'yearly recap: header, stats line and every section heading',
    recapText.startsWith('## 🎉 Yearly recap\n-# 2026\n\n**12,345** messages · **678** reactions · **15** active members · **245h** in voice\n-# 99,999 messages all time') &&
      ['### 🏆 Top messagers', '### 💬 Most used channels', '### 😄 Reactions', '### 🎙️ Voice time', '### 📈 Messages per month', '### ⏰ Peak hours'].every((h) => recapText.includes(h)),
  );

  const awards = buildYearlyAwardsMessage(fullYearly);
  const awardsJson = JSON.stringify(awards.components.map((c) => c.toJSON()));
  const awardTexts = textsOf(awards.components);
  const awardsText = awardTexts.join('\n---\n');
  check(
    'yearly awards: Components V2, one gold container, no attachments, no pings',
    (awards.flags & MessageFlags.IsComponentsV2) !== 0 && awards.components.length === 1 && awardsJson.includes('"accent_color":15844367') && awards.allowedMentions.parse.length === 0 && !('files' in awards),
  );
  check('yearly awards: header and groups separated by dividers', awardTexts[0] === '## 🏆 Yearly awards · 2026' && awardTexts.length === 6 && (awardsJson.match(/"type":14/g) ?? []).length === 5);
  check(
    'yearly awards: monthly awards renamed of the year plus the new yearly awards',
    [
      '**🏆 Member of the year** · most messages', '**⭐ Message of the year** ·', '**😂 Joke of the year** · most reactions in <#c-joke>',
      '**🎭 Crowd pleaser of the year** ·', '**👀 Silent spectator of the year** ·', '**💞 Biggest fan of the year** ·',
      '**🦉 Night owl of the year** · midnight–5am', '**🐓 Early bird of the year** · 5–8am', '**🗣️ Conversation starter of the year** ·',
      '**🔥 Streak of the year** · most days in a row', '**🤝 Voice buddies of the year** ·', '**✍️ Novelist of the year** ·',
      '**🤏 One-word replier of the year** ·', '**✏️ Typo king of the year** ·', '**📸 Photographer of the year** ·',
      '**📣 Influencer of the year** ·', '**📅 Most active days** · most days with a message', '**🏖️ Weekend warrior** ·',
      '**😍 Emoji of the year** · most used reaction',
    ].every((t) => awardsText.includes(t)) && !awardsText.includes('of the month'),
  );
  check(
    'yearly awards: line formats for new awards and jump links',
    awardsText.includes('**🏆 Member of the year** · most messages\n<@u1> — **900** msgs') &&
      awardsText.includes('<@u1> in <#c1> — **23** reactions · [Jump](https://discord.com/channels/g1/c1/m1)') &&
      awardsText.includes('1. <@u1> — **200** days') && awardsText.includes('1. <@u2> — **75%** weekend · **30** msgs') &&
      awardsText.includes('😍 Emoji of the year** · most used reaction\n🎯 — **42** uses') &&
      awardsText.includes('<@u8> — **1** reaction') && !awardsText.includes('**1** reactions'),
  );

  const recapEmpty = textsOf(buildYearlyRecapMessage(emptyYearly).components);
  const awardsEmpty = textsOf(buildYearlyAwardsMessage(emptyYearly).components);
  check(
    'yearly builders: empty data renders dashes, headings kept',
    recapEmpty.includes('### 🏆 Top messagers\n—') && recapEmpty.includes('### 📈 Messages per month') && recapEmpty[0]!.includes('**0**') &&
      awardsEmpty[1]!.includes('**🏆 Member of the year** · most messages\n—') && awardsEmpty.slice(1).every((t) => t.includes('—')),
  );

  const longId = (c: string): string => c.repeat(200);
  const ids = ['a', 'b', 'c', 'd', 'e', 'f'].map(longId);
  const fat: YearlyRecapData = {
    ...fullYearly,
    topMessagers: ids.map((userId, i) => ({ userId, messages: 100 - i })),
    topChannels: ids.map((channelId, i) => ({ channelId, count: 100 - i })),
    topGiven: ids.slice(0, 3).map((userId, i) => ({ userId, count: 9 - i })),
    topReceived: ids.slice(0, 3).map((userId, i) => ({ userId, count: 9 - i })),
    topVoice: ids.map((userId, i) => ({ userId, ms: (10 - i) * HR })),
    crowdPleasers: ids.slice(0, 3).map((userId, i) => ({ userId, messages: 10, received: 30 - i, given: 0, ratio: 3 - i / 10 })),
    silentSpectators: ids.slice(0, 3).map((userId, i) => ({ userId, messages: 0, received: 0, given: 50 - i })),
    biggestFans: [{ reactorId: ids[0]!, authorId: ids[1]!, count: 9 }, { reactorId: ids[2]!, authorId: ids[3]!, count: 8 }, { reactorId: ids[4]!, authorId: ids[5]!, count: 7 }],
    nightOwls: ids.slice(0, 3).map((userId, i) => ({ userId, count: 9 - i })),
    earlyBirds: ids.slice(0, 3).map((userId, i) => ({ userId, count: 9 - i })),
    starters: ids.slice(0, 3).map((userId, i) => ({ userId, count: 9 - i })),
    streaks: ids.slice(0, 3).map((userId, i) => ({ userId, days: 9 - i })),
    buddies: [{ a: ids[0]!, b: ids[1]!, ms: 9 * HR }, { a: ids[2]!, b: ids[3]!, ms: 8 * HR }, { a: ids[4]!, b: ids[5]!, ms: 7 * HR }],
    novelists: ids.slice(0, 3).map((userId, i) => ({ userId, avgWords: 20 - i, messages: 30 })),
    oneWorders: ids.slice(0, 3).map((userId, i) => ({ userId, share: 0.9 - i / 10, oneWord: 30, messages: 40 })),
    typoKings: ids.slice(0, 3).map((userId, i) => ({ userId, edits: 9 - i, deletes: 1, messages: 40, rate: (10 - i) / 40 })),
    photographers: ids.slice(0, 3).map((userId, i) => ({ userId, count: 9 - i })),
    influencers: ids.slice(0, 3).map((userId, i) => ({ userId, count: 9 - i })),
    activeDays: ids.slice(0, 3).map((userId, i) => ({ userId, days: 90 - i })),
    weekendWarriors: ids.slice(0, 3).map((userId, i) => ({ userId, share: 0.9 - i / 10, weekend: 30, messages: 40 })),
    topEmoji: { emojiKey: ids[0]!, emojiLabel: ids[0]!, count: 99 },
    topMessage: { messageId: 'm1', channelId: ids[0]!, authorId: ids[1]!, count: 9 },
    jokeMessage: { messageId: 'm2', channelId: ids[2]!, authorId: ids[3]!, count: 8 },
  };
  const fatRecap = textsOf(buildYearlyRecapMessage(fat).components);
  const fatAwards = textsOf(buildYearlyAwardsMessage(fat).components);
  const fatAwardsText = fatAwards.join('\n');
  check(
    'yearly recap: over-budget text shrinks the lists, never the headings',
    len(fatRecap) <= 3800 && ['### 🏆 Top messagers', '### 💬 Most used channels', '### 😄 Reactions', '### 🎙️ Voice time', '### 📈 Messages per month', '### ⏰ Peak hours'].every((h) => fatRecap.some((t) => t.includes(h))) && fatRecap[0]!.startsWith('## 🎉 Yearly recap'),
    `${len(fatRecap)} chars`,
  );
  check(
    'yearly awards: over-budget text shrinks the lists, never the headings or titles',
    len(fatAwards) <= 3800 && fatAwards[0]!.startsWith('## 🏆 Yearly awards') &&
      ['🏆 Member of the year', '⭐ Message of the year', '🎭 Crowd pleaser of the year', '👀 Silent spectator of the year', '💞 Biggest fan of the year', '🦉 Night owl of the year', '🐓 Early bird of the year', '🗣️ Conversation starter of the year', '🔥 Streak of the year', '🤝 Voice buddies of the year', '✍️ Novelist of the year', '🤏 One-word replier of the year', '✏️ Typo king of the year', '📅 Most active days', '🏖️ Weekend warrior', '😍 Emoji of the year'].every((t) => fatAwardsText.includes(`**${t}**`)) && !/^[23]\. /m.test(fatAwardsText),
    `${len(fatAwards)} chars`,
  );
}

section('yearly settings, emoji range and migration');
{
  const dir = tempDir('bojan-yearly-');
  const db = new BotDatabase(join(dir, 'yearly.db'));
  const G = 'yearly-g';
  const settings = db.getSettings(G);
  check('settings: yearlyEnabled defaults to true', settings.yearlyEnabled === true);
  db.saveSettings({ ...settings, yearlyEnabled: false });
  check('settings: yearlyEnabled round-trips', db.getSettings(G).yearlyEnabled === false);
  db.saveSettings({ ...db.getSettings(G), yearlyEnabled: true });
  check('settings: yearlyEnabled can be re-enabled', db.getSettings(G).yearlyEnabled === true);

  const at = 1_700_000_000_000;
  const rx = (msg: string, reactor: string, emoji: string, ts: number, guild = G) =>
    db.recordReaction({ guildId: guild, channelId: 'c1', messageId: msg, authorId: 'a', reactorId: reactor, emojiKey: emoji, emojiLabel: emoji, ts });
  rx('m1', 'r1', '🔥', at);
  rx('m1', 'r2', '🔥', at + 10);
  rx('m2', 'r1', '🔥', at + 20);
  rx('m3', 'r1', '👍', at + 30);
  rx('m4', 'r1', '👍', at + 40);
  rx('m-old', 'r1', '🔥', at - 1);
  rx('m-new', 'r1', '🔥', at + 1000);
  rx('m-other', 'r1', '🔥', at, 'other-guild');
  const emojis = db.topEmojiInRange(G, at, at + 1000, 5);
  check(
    'topEmojiInRange: counts by emoji in [from, to), excludes out-of-range and other guilds, ties by key',
    JSON.stringify(emojis) === JSON.stringify([{ emojiKey: '🔥', emojiLabel: '🔥', count: 3 }, { emojiKey: '👍', emojiLabel: '👍', count: 2 }]) &&
      db.topEmojiInRange(G, at, at + 1000, 1).length === 1,
    JSON.stringify(emojis),
  );
  db.close();

  const oldPath = join(dir, 'old.db');
  const old = new DatabaseSync(oldPath);
  old.exec(`CREATE TABLE settings (guild_id TEXT PRIMARY KEY, stats_channel_id TEXT, weekly_enabled INTEGER NOT NULL DEFAULT 1, weekly_day INTEGER NOT NULL DEFAULT 1, weekly_hour INTEGER NOT NULL DEFAULT 9, timezone TEXT NOT NULL DEFAULT 'UTC', embed_channels TEXT NOT NULL DEFAULT '[]', leveling_enabled INTEGER NOT NULL DEFAULT 1, levelup_channel_id TEXT, monthly_enabled INTEGER NOT NULL DEFAULT 1);
            INSERT INTO settings (guild_id) VALUES ('g');`);
  old.close();
  const mig = new BotDatabase(oldPath);
  const migratedSettings = mig.getSettings('g');
  mig.close();
  const chk = new DatabaseSync(oldPath);
  const cols = (chk.prepare('PRAGMA table_info(settings)').all() as { name: string }[]).map((c) => c.name);
  const oldRow = chk.prepare('SELECT yearly_enabled FROM settings WHERE guild_id = ?').get('g') as { yearly_enabled: number };
  check(
    'migration: old DB gains yearly_enabled with default 1 and reads true',
    cols.includes('yearly_enabled') && oldRow.yearly_enabled === 1 && migratedSettings.yearlyEnabled === true,
  );
  chk.close();
  const fresh = new DatabaseSync(join(dir, 'yearly.db'));
  check('fresh DB: schema has yearly_enabled', (fresh.prepare('PRAGMA table_info(settings)').all() as { name: string }[]).some((c) => c.name === 'yearly_enabled'));
  fresh.close();
}

section('gatherYearlyData and postYearlyRecap');
{
  const GM = 'gather-year-g';
  const gdb = new BotDatabase(join(tempDir('bojan-gather-year-'), 'gather-year.db'));
  const settings = gdb.getSettings(GM);
  const now = new Date('2027-01-01T00:05:00Z');
  const year = lastYearBounds(settings.timezone, now);
  const at = (mo: number, d: number, h: number, mi = 0): number => Date.UTC(2026, mo - 1, d, h, mi);
  // Dec 31 2025 23:30: lookback, so u1's Jan 1 00:10 message is not a conversation start
  gdb.recordMessage(GM, 'c1', 'x', Date.UTC(2025, 11, 31, 23, 30), 'pre');
  gdb.recordMessage(GM, 'c1', 'u1', at(1, 1, 0, 10), 'g1', 1);
  gdb.recordMessagesBatch(Array.from({ length: 20 }, (_, i) => ({ guildId: GM, channelId: 'c1', userId: 'u2', ts: at(1, 3, 12, i), messageId: `sat-${i}`, words: 3 }))); // Saturday Jan 3
  gdb.recordMessage(GM, 'c1', 'u1', at(1, 5, 10), 'g2', 30);
  gdb.recordMessage(GM, 'c2', 'u3', at(2, 2, 10), 'f1', 4);
  gdb.recordMessage(GM, 'c1', 'u1', at(12, 31, 23), 'g3', 1);
  gdb.recordMessage(GM, 'c1', 'u1', Date.UTC(2027, 0, 1, 0, 0, 1), 'after', 1);
  for (const r of ['r1', 'r2', 'r3']) gdb.recordReaction({ guildId: GM, channelId: 'c1', messageId: 'g1', authorId: 'u1', reactorId: r, emojiKey: '🔥', emojiLabel: '🔥', ts: at(1, 1, 11) });
  gdb.recordReaction({ guildId: GM, channelId: 'c1', messageId: 'g1', authorId: 'u1', reactorId: 'u2', emojiKey: '👍', emojiLabel: '👍', ts: at(1, 1, 12) });
  gdb.recordReaction({ guildId: GM, channelId: 'c1', messageId: 'old', authorId: 'u1', reactorId: 'r1', emojiKey: '🔥', emojiLabel: '🔥', ts: Date.UTC(2025, 11, 31, 23, 59) });
  gdb.recordMessageEdit(GM, 'c1', 'g1', 'u1', 'edit', at(1, 2, 3));
  gdb.recordMessageEdit(GM, 'c1', 'g2', 'u1', 'delete', at(1, 2, 4));
  // voice: u1 and u2 together 2h in vc1; u1 5h in AFK (ignored)
  gdb.recordVoiceState(GM, 'u1', 'vc1', at(1, 4, 10));
  gdb.recordVoiceState(GM, 'u2', 'vc1', at(1, 4, 10));
  gdb.recordVoiceState(GM, 'u1', null, at(1, 4, 12));
  gdb.recordVoiceState(GM, 'u2', null, at(1, 4, 12));
  gdb.recordVoiceState(GM, 'u1', 'afk', at(1, 6, 10));
  gdb.recordVoiceState(GM, 'u1', null, at(1, 6, 15));
  const guildStub = { id: GM, afkChannelId: 'afk', iconURL: () => 'https://example.com/g.png' };
  const data = gatherYearlyData(guildStub, gdb, settings, year, now, 'u1', 1);
  check(
    'gatherYearlyData: year counts, voice (AFK excluded), monthly totals, busiest day/month, top emoji',
    data.year.key === '2026' && data.monthTotal === 24 && data.activeMembers === 3 && data.total === 26 && data.monthReactions === 4 &&
      data.voiceMs === 4 * HR && data.topVoice.length === 2 && data.topVoice[0]!.ms === 2 * HR && data.buddies.length === 1 && data.buddies[0]!.ms === 2 * HR &&
      data.months.length === 12 && data.months[0]!.count === 22 && data.months[1]!.count === 1 && data.months[11]!.count === 1 &&
      data.busiestDay?.day === '2026-01-03' && data.busiestDay.count === 20 && data.busiestMonth?.key === '2026-01' && data.busiestMonth.count === 22 &&
      data.topEmoji?.emojiKey === '🔥' && data.topEmoji.count === 3 && data.guildIconUrl === 'https://example.com/g.png',
    JSON.stringify({ t: data.monthTotal, a: data.activeMembers, v: data.voiceMs, months: data.months.map((m) => m.count), bd: data.busiestDay, bm: data.busiestMonth, te: data.topEmoji }),
  );
  check(
    'gatherYearlyData: time awards, active days, weekend warriors, starters and typo kings',
    data.nightOwls.find((r) => r.userId === 'u1')?.count === 1 && data.streaks.length === 0 && data.activeDays[0]?.userId === 'u1' && data.activeDays[0]?.days === 3 &&
      data.weekendWarriors.length === 1 && data.weekendWarriors[0]!.userId === 'u2' && data.weekendWarriors[0]!.share === 1 &&
      data.starters.find((s) => s.userId === 'u2')?.count === 1 && !data.starters.some((s) => s.userId === 'u1' && s.count > 2) &&
      data.typoKings[0]?.userId === 'u1' && data.typoKings[0]?.edits === 1 && data.typoKings[0]?.deletes === 1 && data.typoKings[0]?.messages === 3 &&
      data.perDay.reduce((n, p) => n + p.count, 0) === 24,
    JSON.stringify({ no: data.nightOwls, ad: data.activeDays, ww: data.weekendWarriors, st: data.starters, tk: data.typoKings }),
  );
  check(
    'gatherYearlyData: personal stats for the viewer',
    data.personal?.userId === 'u1' && data.personal.messages === 3 && data.personal.voiceMs === 2 * HR && data.personal.reactionsGiven === 0 &&
      data.personal.reactionsReceived === 4 && data.personal.activeDays === 3 && data.personal.topChannel?.channelId === 'c1' &&
      data.personal.busiestWeekday === 3 && data.personal.peakHour === 0 && data.personal.topDay?.day === '2026-01-01',
    JSON.stringify(data.personal),
  );
  check('gatherYearlyData: no personal block without a viewer', gatherYearlyData(guildStub, gdb, settings, year, now).personal === undefined);

  const rec = buildYearlyRecapMessage(data);
  const awa = buildYearlyAwardsMessage(data);
  check(
    'gatherYearlyData output renders through both builders',
    textsOf(rec.components)[0]!.includes('**24** messages') && rec.files.length === 2 &&
      textsOf(awa.components).join('\n').includes('[Jump](https://discord.com/channels/gather-year-g/c1/g1)') &&
      textsOf(awa.components).join('\n').includes('**🏆 Member of the year** · most messages\n<@u2> — **20** msgs'),
  );

  const empty = gatherYearlyData(guildStub, gdb, settings, yearBounds('UTC', 2020), now, 'u1');
  check(
    'gatherYearlyData: a year with no data renders without throwing',
    empty.monthTotal === 0 && empty.topMessage === null && empty.topEmoji === null && empty.busiestDay === null && empty.busiestMonth === null &&
      buildYearlyRecapMessage(empty).components.length === 1 && buildYearlyAwardsMessage(empty).components.length === 1 && empty.personal?.messages === 0,
  );

  // postYearlyRecap with a fake stats channel
  let failAt = -1;
  const sent: unknown[] = [];
  const channel = {
    id: 'stats-chan',
    isTextBased: () => true,
    isThread: () => false,
    permissionsFor: () => ({ has: () => true }),
    send: async (payload: unknown) => {
      sent.push(payload);
      if (sent.length === failAt) throw new Error('discord down');
    },
  };
  const guild = {
    id: GM,
    afkChannelId: null,
    iconURL: () => null,
    channels: { fetch: async () => channel },
    members: { me: { id: 'bot' } },
  } as never;
  const withChannel = { ...settings, statsChannelId: 'stats-chan' };
  const ok = await postYearlyRecap(guild, gdb, withChannel, now);
  check(
    'postYearlyRecap: posts the recap then the awards, returns the channel id',
    ok.ok && ok.channelId === 'stats-chan' && sent.length === 2 &&
      (sent[0] as { files?: { name: string }[] }).files?.map((f) => f.name).join() === 'yearly-chart.png,yearly-heatmap.png' &&
      !('files' in (sent[1] as object)),
    JSON.stringify(ok),
  );
  sent.length = 0;
  failAt = 2;
  const awardsFail = await postYearlyRecap(guild, gdb, withChannel, now);
  check(
    'postYearlyRecap: awards-only failure reports recapSent',
    !awardsFail.ok && 'recapSent' in awardsFail && awardsFail.recapSent === true && awardsFail.reason.includes('awards message send failed') && sent.length === 2,
    JSON.stringify(awardsFail),
  );
  sent.length = 0;
  failAt = 1;
  const recapFail = await postYearlyRecap(guild, gdb, withChannel, now);
  check('postYearlyRecap: first-message failure has no recapSent flag', !recapFail.ok && !('recapSent' in recapFail) && recapFail.reason.includes('send failed'), JSON.stringify(recapFail));
  failAt = -1;
  const noChannel = await postYearlyRecap(guild, gdb, { ...settings, statsChannelId: null }, now);
  check('postYearlyRecap: no stats channel reports the reason', !noChannel.ok && noChannel.reason === 'no stats channel configured');

  // yearlyAction with the default schedule (no weeklyHour involvement)
  check(
    'yearlyAction: ignores weeklyHour, seeds and posts at 00:01 local',
    yearlyAction(null, 'Europe/Ljubljana', new Date('2026-12-31T23:01:00Z')) === 'seed' &&
      yearlyAction('2026', 'Europe/Ljubljana', new Date('2026-12-31T23:00:00Z')) === 'none' &&
      yearlyAction('2026', 'Europe/Ljubljana', new Date('2026-12-31T23:01:00Z')) === 'post',
  );
  gdb.close();
}

runChecks('yearly recap');
