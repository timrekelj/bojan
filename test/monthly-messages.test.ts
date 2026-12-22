import { check, section, runChecks, tempDir } from './helpers.js';
import { earlyBirds, influencers, nightOwls, novelists, oneWorders, photographers, typoKings } from '../src/recap.js';
import { MessageFlags } from 'discord.js';
import { buildWeeklyStatsMessage } from '../src/weekly.js';
import { gatherMonthlyData, gatherWeeklyData, monthlyAction } from '../src/scheduler.js';
import { buildMonthlyAwardsMessage, buildMonthlyRecapMessage, peakHoursText, type MonthlyRecapData } from '../src/monthly.js';
import { join } from 'node:path';
import { BotDatabase } from '../src/db.js';
import { fmtHoursMinutes, lastMonthBounds, crowdPleasers, silentSpectators, lastWeekBounds } from '../src/stats.js';

const lwk = lastWeekBounds('UTC', new Date(Date.UTC(2026, 10, 18, 12)));

section("weekly voice section, monthly recap messages, monthly scheduling");
{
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

  check(
    'fmtHoursMinutes: hours and minutes, never days',
    fmtHoursMinutes(12 * HR + 30 * MIN) === '12h 30m' && fmtHoursMinutes(5 * HR) === '5h' && fmtHoursMinutes(45 * MIN) === '45m' && fmtHoursMinutes(1000) === '<1m' && fmtHoursMinutes(60 * HR + 5 * MIN) === '60h 5m',
  );

  // weekly voice section
  const wkBase = { week: lwk, timeZone: 'UTC', weekTotal: 0, weekReactions: 0, activeMembers: 0, total: 0, topMessagers: [], topChannels: [], topGiven: [], topReceived: [], perDay: [] };
  const wkVoice = textsOf(buildWeeklyStatsMessage({ ...wkBase, topVoice: [{ userId: 'v1', ms: 12 * HR + 30 * MIN }, { userId: 'v2', ms: 45 * MIN }] }).components);
  const wkVoiceText = wkVoice.join('\n---\n');
  check(
    'weekly voice section: heading, formatting, order between Reactions and Awards',
    wkVoiceText.includes('### 🎙️ Voice time\n1. <@v1> — **12h 30m**\n2. <@v2> — **45m**') &&
      wkVoiceText.indexOf('### 😄 Reactions') < wkVoiceText.indexOf('### 🎙️ Voice time') && wkVoiceText.indexOf('### 🎙️ Voice time') < wkVoiceText.indexOf('### 🏅 Awards'),
  );
  check('weekly voice section: dash when empty or omitted', textsOf(buildWeeklyStatsMessage(wkBase).components).includes('### 🎙️ Voice time\n—') && textsOf(buildWeeklyStatsMessage({ ...wkBase, topVoice: [] }).components).includes('### 🎙️ Voice time\n—'));

  // monthly builders
  const NOV = lastMonthBounds('UTC', new Date('2026-12-01T10:00:00Z'));
  const emptyGrid = Array.from({ length: 7 }, () => new Array<number>(24).fill(0));
  const emptyMonthly: MonthlyRecapData = {
    guildId: 'g1', month: NOV, timeZone: 'UTC', monthTotal: 0, monthReactions: 0, activeMembers: 0, voiceMs: 0, total: 0,
    topMessagers: [], topChannels: [], topGiven: [], topReceived: [], topVoice: [], perDay: [], heatmap: emptyGrid, topMessage: null,
    crowdPleasers: [], silentSpectators: [], biggestFans: [], nightOwls: [], earlyBirds: [], starters: [], streaks: [], buddies: [],
    novelists: [], oneWorders: [], typoKings: [],
  };
  const grid = emptyGrid.map((r) => [...r]);
  grid[5]![22] = 123;
  grid[5]![21] = 50;
  grid[1]![21] = 100;
  const fullMonthly: MonthlyRecapData = {
    ...emptyMonthly,
    monthTotal: 12345, monthReactions: 678, activeMembers: 15, voiceMs: 245 * HR + 10 * MIN, total: 99999,
    topMessagers: [{ userId: 'u1', messages: 900 }, { userId: 'u2', messages: 500 }, { userId: 'u3', messages: 100 }, { userId: 'u4', messages: 50 }, { userId: 'u5', messages: 10 }, { userId: 'u6', messages: 1 }],
    xpByUser: { u1: 350 },
    topChannels: [{ channelId: 'c1', count: 9000 }, { channelId: 'c2', count: 100 }],
    topGiven: [{ userId: 'u2', count: 200 }], topReceived: [{ userId: 'u1', count: 300 }],
    topVoice: [{ userId: 'v1', ms: 40 * HR + 30 * MIN }, { userId: 'v2', ms: 2 * HR }],
    perDay: [{ day: `${NOV.key}-03`, count: 400 }, { day: `${NOV.key}-04`, count: 10 }],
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
    guildIconUrl: 'https://example.com/icon.png',
  };

  const recap = buildMonthlyRecapMessage(fullMonthly);
  const recapJson = JSON.stringify(recap.components.map((c) => c.toJSON()));
  const recapText = textsOf(recap.components).join('\n---\n');
  check('monthly recap: Components V2, one blurple container, no pings, no content', (recap.flags & MessageFlags.IsComponentsV2) !== 0 && recap.components.length === 1 && recapJson.includes('"accent_color":5793266') && recap.allowedMentions.parse.length === 0 && !('content' in recap));
  check('monthly recap: two attachments, both referenced', recap.files.map((f) => f.name).join() === 'monthly-chart.png,monthly-heatmap.png' && recapJson.includes('attachment://monthly-chart.png') && recapJson.includes('attachment://monthly-heatmap.png') && recapJson.includes('https://example.com/icon.png'));
  check(
    'monthly recap: header, stats line and every section heading',
    recapText.startsWith('## 📅 Monthly recap\n-# November 2026\n\n**12,345** messages · **678** reactions · **15** active members · **245h** in voice\n-# 99,999 messages all time') &&
      ['### 🏆 Top messagers', '### 💬 Most used channels', '### 😄 Reactions', '### 🎙️ Voice time', '### 📈 Messages per day', '### ⏰ Peak hours'].every((h) => recapText.includes(h)),
  );
  check(
    'monthly recap: lists use the weekly formats',
    recapText.includes('<@u1> — **900**') && recapText.includes('lvl 3 · 50/100') && recapText.includes('1. <#c1> — **9,000**') && recapText.includes('**Given**\n1. <@u2> — **200**') &&
      recapText.includes('**Received**\n1. <@u1> — **300**') && recapText.includes('1. <@v1> — **40h 30m**') && recapText.includes('<@u5>') && !recapText.includes('<@u6>'),
  );
  check('monthly recap: peak hours line', recapText.includes('Busiest day **Saturday** · busiest hour **21:00** · peak **Sat 22:00** (123 msgs)') && peakHoursText(emptyGrid) === '—' && peakHoursText(emptyGrid.map((r, d) => r.map((_, h) => (d === 0 && h === 3 ? 1 : 0)))).endsWith('(1 msg)'));

  const awards = buildMonthlyAwardsMessage(fullMonthly);
  const awardsJson = JSON.stringify(awards.components.map((c) => c.toJSON()));
  const awardTexts = textsOf(awards.components);
  const awardsText2 = awardTexts.join('\n---\n');
  check('monthly awards: Components V2, one gold container, no attachments, no pings', (awards.flags & MessageFlags.IsComponentsV2) !== 0 && awards.components.length === 1 && awardsJson.includes('"accent_color":15844367') && awards.allowedMentions.parse.length === 0 && !('files' in awards));
  check('monthly awards: header and four groups separated by dividers', awardTexts[0] === '## 🏅 Awards · November 2026' && awardTexts.length === 5 && (awardsJson.match(/"type":14/g) ?? []).length === 4);
  check(
    'monthly awards: every award title with its subtitle',
    [
      '**⭐ Message of the month** ·', '**😂 Joke of the month** · most reactions in <#c-joke>', '**🎭 Crowd pleaser** ·', '**👀 Silent spectator** ·', '**💞 Biggest fan** ·', '**🦉 Night owl** · midnight–5am', '**🐓 Early bird** · 5–8am',
      '**🗣️ Conversation starter** · first message after 1h+ of silence', '**🔥 Streak** · most days in a row', '**🤝 Voice buddies** ·', '**✍️ Novelist** ·', '**🤏 One-word replier** ·', '**✏️ Typo king** · edits & deletes per message', '**📸 Photographer** · most images sent', '**📣 Influencer** · most social links',
    ].every((t) => awardsText2.includes(t)),
  );
  check(
    'monthly awards: line formats and jump link',
    awardsText2.includes('<@u1> in <#c1> — **23** reactions · [Jump](https://discord.com/channels/g1/c1/m1)') &&
      awardsText2.includes('1. <@u1> — **2.4** per msg') && awardsText2.includes('1. <@u9> — **42** reactions') && awardsText2.includes('1. <@u2> → <@u1> — **42**') &&
      awardsText2.includes('1. <@u3> — **42** msgs') && awardsText2.includes('1. <@u5> — **7** msgs') && awardsText2.includes('1. <@u2> — **12** starts') && awardsText2.includes('1. <@u1> — **21** days') &&
      awardsText2.includes('1. <@v1> & <@v2> — **8h 10m**') && awardsText2.includes('1. <@u7> — **18.2** words/msg') && awardsText2.includes('1. <@u6> — **64%** one-word') && awardsText2.includes('1. <@u4> — **35%** edited · **31** edits · **4** deletes'),
  );
  check(
    'monthly awards: singular forms when the number is 1',
    awardsText2.includes('<@u8> — **1** reaction') && !awardsText2.includes('**1** reactions') && awardsText2.includes('<@u4> — **1** msg\n') &&
      awardsText2.includes('<@u3> — **1** start') && !awardsText2.includes('**1** starts') && awardsText2.includes('<@u2> — **1** day') && !awardsText2.includes('**1** days') &&
      awardsText2.includes('**1** edit · **1** delete') && !awardsText2.includes('**1** edits') && !awardsText2.includes('**1** deletes') &&
      textsOf(buildMonthlyAwardsMessage({ ...fullMonthly, topMessage: { ...fullMonthly.topMessage!, count: 1 } }).components).join('\n').includes('**1** reaction · [Jump]'),
  );
  check(
    'monthly awards: Joke of the month line, singular and jump link; omitted when unset; dash when empty',
    awardsText2.includes('<@u8> — **3** reactions · [Jump](https://discord.com/channels/g1/c-joke/m-joke)') &&
      textsOf(buildMonthlyAwardsMessage({ ...fullMonthly, jokeMessage: { ...fullMonthly.jokeMessage!, count: 1 } }).components).join('\n').includes('<@u8> — **1** reaction · [Jump](https://discord.com/channels/g1/c-joke/m-joke)') &&
      !textsOf(buildMonthlyAwardsMessage({ ...fullMonthly, jokeMessage: null }).components).join('\n').includes('**1** reactions') &&
      textsOf(buildMonthlyAwardsMessage({ ...fullMonthly, jokeMessage: null }).components)[1]!.includes('**😂 Joke of the month** · most reactions in <#c-joke>\n—') &&
      !textsOf(buildMonthlyAwardsMessage({ ...fullMonthly, jokeChannelId: null, jokeMessage: null }).components).join('\n').includes('Joke of the month'),
  );
  check(
    'monthly awards: one number per award line', awardTexts.slice(1).join('\n').split('\n').filter((l) => /^\d\. /.test(l) && !l.includes('delete')).every((l) => (l.match(/\*\*/g) ?? []).length === 2));

  // empty data renders dashes and does not throw
  const recapEmpty = textsOf(buildMonthlyRecapMessage(emptyMonthly).components);
  const awardsEmpty = textsOf(buildMonthlyAwardsMessage(emptyMonthly).components);
  check(
    'monthly builders: empty data renders dashes, headings kept',
    recapEmpty.includes('### 🏆 Top messagers\n—') && recapEmpty.includes('### 💬 Most used channels\n—') && recapEmpty.includes('### 🎙️ Voice time\n—') && recapEmpty.includes('### ⏰ Peak hours\n—') &&
      recapEmpty[0]!.includes('**0**') && awardsEmpty.slice(1).every((t) => (t.match(/^—$/gm) ?? []).length === (t.match(/^\*\*/gm) ?? []).length) && awardsEmpty[1]!.includes('**⭐ Message of the month** · most reactions on one message\n—'),
  );

  // budget: long ids push both messages over 3800 chars; lists shrink, headings stay
  const longId = (c: string): string => c.repeat(200);
  const ids = ['a', 'b', 'c', 'd', 'e', 'f'].map(longId);
  const fat: MonthlyRecapData = {
    ...fullMonthly,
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
  };
  const len = (t: string[]): number => t.reduce((n, s) => n + s.length, 0);
  const fatRecap = textsOf(buildMonthlyRecapMessage(fat).components);
  const fatAwards = textsOf(buildMonthlyAwardsMessage(fat).components);
  const fatAwardsText = fatAwards.join('\n');
  const heads = ['### 🏆 Top messagers', '### 💬 Most used channels', '### 😄 Reactions', '### 🎙️ Voice time', '### 📈 Messages per day', '### ⏰ Peak hours'];
  check(
    'monthly recap: over-budget text shrinks the lists, never the headings',
    len(fatRecap) <= 3800 && heads.every((h) => fatRecap.some((t) => t.includes(h))) && !fatRecap.join('\n').includes(ids[4]!) && fatRecap[0]!.startsWith('## 📅 Monthly recap'),
    `${len(fatRecap)} chars`,
  );
  check(
    'monthly awards: over-budget text shrinks the lists, never the headings or titles',
    len(fatAwards) <= 3800 && fatAwards[0]!.startsWith('## 🏅 Awards') && ['⭐ Message of the month', '🎭 Crowd pleaser', '👀 Silent spectator', '💞 Biggest fan', '🦉 Night owl', '🐓 Early bird', '🗣️ Conversation starter', '🔥 Streak', '🤝 Voice buddies', '✍️ Novelist', '🤏 One-word replier', '✏️ Typo king'].every((t) => fatAwardsText.includes(`**${t}**`)) && !/^[23]\. /m.test(fatAwardsText),
    `${len(fatAwards)} chars`,
  );
  check('monthly builders: normal data stays untrimmed', awardsText2.includes('2. <@u4> — **1** msg') && recapText.includes('5. <@u5>') === false && recapText.includes('<@u5>') && len(textsOf(recap.components)) <= 3800 && len(awardTexts) > 0);

  // monthlyAction: seeding and due logic (Europe/Ljubljana, hour 10 == 09:00 UTC in December)
  {
    const tz = 'Europe/Ljubljana';
    const d = (s: string): Date => new Date(s);
    check('monthlyAction: no state seeds, even right on the 1st', monthlyAction(null, tz, 10, d('2026-12-01T09:30:00Z')) === 'seed' && monthlyAction(undefined, tz, 10, d('2026-11-26T12:00:00Z')) === 'seed');
    check('monthlyAction: due on the 1st at the hour, not before', monthlyAction('2026-11', tz, 10, d('2026-12-01T08:59:00Z')) === 'none' && monthlyAction('2026-11', tz, 10, d('2026-12-01T09:00:00Z')) === 'post');
    check('monthlyAction: catch-up later in the month, nothing once sent', monthlyAction('2026-11', tz, 10, d('2026-12-05T15:00:00Z')) === 'post' && monthlyAction('2026-12', tz, 10, d('2026-12-05T15:00:00Z')) === 'none' && monthlyAction('2026-12', tz, 10, d('2026-12-31T23:00:00Z')) === 'none');
    check('monthlyAction: seeded mid-month stays quiet until the next month', monthlyAction('2026-11', tz, 10, d('2026-11-26T12:00:00Z')) === 'none' && monthlyAction('2026-11', tz, 10, d('2026-12-01T09:00:00Z')) === 'post');
  }

  // gatherMonthlyData against a temp DB
  {
    const GM = 'gather-guild';
    const gdb = new BotDatabase(join(tempDir('bojan-gather-'), 'gather.db'));
    const settings = gdb.getSettings(GM);
    const now = new Date('2026-12-01T10:00:00Z');
    const nov = lastMonthBounds(settings.timezone, now);
    const at = (day: number, hour: number, min = 0): number => Date.UTC(2026, 10, day, hour, min);
    // Oct 31 23:30 message right before the month: u1's 00:10 message on the 1st is NOT a conversation start
    gdb.recordMessage(GM, 'c1', 'x', Date.UTC(2026, 9, 31, 23, 30), 'pre');
    gdb.recordMessage(GM, 'c1', 'u1', at(1, 0, 10), 'g1', 1);
    gdb.recordMessage(GM, 'c1', 'u1', at(2, 1), 'g2', 1);
    gdb.recordMessage(GM, 'c1', 'u2', at(2, 22), 'g3', 30);
    gdb.recordMessage(GM, 'c2', 'u2', at(3, 22, 5), 'g4', 1);
    gdb.recordMessage(GM, 'c1', 'u1', Date.UTC(2026, 11, 1, 0, 5), 'g5', 1); // December: outside
    for (let i = 0; i < 5; i++) gdb.recordMessage(GM, 'c3', 'u3', at(10 + i, 6), `e${i}`, 4); // early bird, 5-day streak
    gdb.recordReaction({ guildId: GM, channelId: 'c1', messageId: 'g3', authorId: 'u2', reactorId: 'u1', emojiKey: 'x', emojiLabel: 'x', ts: at(4, 12) });
    gdb.recordReaction({ guildId: GM, channelId: 'c1', messageId: 'g3', authorId: 'u2', reactorId: 'u3', emojiKey: 'y', emojiLabel: 'y', ts: at(4, 12) });
    gdb.recordMessageEdit(GM, 'c1', 'g1', 'u1', 'edit', at(2, 3));
    gdb.recordMessageEdit(GM, 'c1', 'g2', 'u1', 'delete', at(2, 4));
    // voice: u1 and u2 together 2h in vc1; u1 also 5h in the AFK channel (ignored)
    gdb.recordVoiceState(GM, 'u1', 'vc1', at(5, 10));
    gdb.recordVoiceState(GM, 'u2', 'vc1', at(5, 10));
    gdb.recordVoiceState(GM, 'u1', null, at(5, 12));
    gdb.recordVoiceState(GM, 'u2', null, at(5, 12));
    gdb.recordVoiceState(GM, 'u1', 'afk', at(6, 10));
    gdb.recordVoiceState(GM, 'u1', null, at(6, 15));
    const guildStub = { id: GM, afkChannelId: 'afk', iconURL: () => 'https://example.com/g.png' };
    const data = gatherMonthlyData(guildStub, gdb, settings, nov, now, 1);
    check(
      'gatherMonthlyData: counts, voice (AFK excluded), peaks and awards come from the previous month only',
      data.guildId === GM && data.month.key === '2026-11' && data.monthTotal === 9 && data.activeMembers === 3 && data.total === 11 && data.monthReactions === 2 &&
        data.voiceMs === 4 * HR && data.topVoice.length === 2 && data.topVoice[0]!.ms === 2 * HR && data.buddies.length === 1 && data.buddies[0]!.ms === 2 * HR &&
        data.topMessage?.messageId === 'g3' && data.topMessage.count === 2 && data.biggestFans.length === 2 && data.guildIconUrl === 'https://example.com/g.png',
      JSON.stringify({ t: data.monthTotal, a: data.activeMembers, v: data.voiceMs, tv: data.topVoice, b: data.buddies, tm: data.topMessage }),
    );
    check(
      'gatherMonthlyData: time awards (night owl, early bird, streak, starters with lookback) and typo kings',
      data.nightOwls[0]?.userId === 'u1' && data.nightOwls[0]?.count === 2 && data.earlyBirds[0]?.userId === 'u3' && data.earlyBirds[0]?.count === 5 &&
        data.streaks[0]?.userId === 'u3' && data.streaks[0]?.days === 5 && !data.starters.some((s) => s.userId === 'u1' && s.count > 2) && data.starters.find((s) => s.userId === 'u3')?.count === 5 &&
        data.typoKings[0]?.userId === 'u1' && data.typoKings[0]?.edits === 1 && data.typoKings[0]?.deletes === 1 && data.typoKings[0]?.messages === 2 && data.typoKings[0]?.rate === 1 && data.perDay.reduce((n, p) => n + p.count, 0) === 9,
      JSON.stringify({ no: data.nightOwls, eb: data.earlyBirds, st: data.streaks, s: data.starters, tk: data.typoKings }),
    );
    const startsU1 = data.starters.find((s) => s.userId === 'u1')?.count ?? 0;
    check('gatherMonthlyData: a message within an hour of the previous one (before the 1st) is not a start', startsU1 === 1, `u1 starts=${startsU1}`);
    const gRecap = buildMonthlyRecapMessage(data);
    const gAwards = buildMonthlyAwardsMessage(data);
    check('gatherMonthlyData output renders through both builders', textsOf(gRecap.components)[0]!.includes('**9** messages') && textsOf(gAwards.components).join('\n').includes('[Jump](https://discord.com/channels/gather-guild/c1/g3)') && textsOf(gAwards.components).join('\n').includes('**100%** edited') && gRecap.files.length === 2);
    check('gatherMonthlyData: unset joke channel returns nulls', data.jokeChannelId === null && data.jokeMessage === null);
    for (const r of ['r1', 'r2', 'r3', 'r4']) gdb.recordReaction({ guildId: GM, channelId: 'c2', messageId: 'g4', authorId: 'u2', reactorId: r, emojiKey: 'x', emojiLabel: 'x', ts: at(7, 13) });
    gdb.recordReaction({ guildId: GM, channelId: 'c1', messageId: 'g3', authorId: 'u2', reactorId: 'r5', emojiKey: 'z', emojiLabel: 'z', ts: at(7, 13) });
    const jData = gatherMonthlyData(guildStub, gdb, { ...settings, jokeChannelId: 'c1' }, nov, now, 1);
    check(
      'gatherMonthlyData: joke message comes only from the configured channel',
      jData.jokeChannelId === 'c1' && jData.jokeMessage?.messageId === 'g3' && jData.jokeMessage.count === 3 && jData.topMessage?.messageId === 'g4' &&
        textsOf(buildMonthlyAwardsMessage(jData).components).join('\n').includes('Joke of the month** · most reactions in <#c1>\n<@u2> — **3** reactions'),
      JSON.stringify({ tm: jData.topMessage, jm: jData.jokeMessage }),
    );
    const emptyGather = gatherMonthlyData(guildStub, gdb, settings, lastMonthBounds(settings.timezone, new Date('2026-06-01T10:00:00Z')), now);
    check('gatherMonthlyData: a month with no data renders without throwing', emptyGather.monthTotal === 0 && emptyGather.topMessage === null && emptyGather.jokeMessage === null && buildMonthlyRecapMessage(emptyGather).components.length === 1 && buildMonthlyAwardsMessage(emptyGather).components.length === 1);

    // gatherWeeklyData on the same DB: messages, reactions and voice inside one week only.
    const week = { start: Date.UTC(2026, 10, 9), end: Date.UTC(2026, 10, 16), key: '2026-11-09' };
    const wAt = (day: number, hour: number, min = 0): number => Date.UTC(2026, 10, day, hour, min);
    gdb.recordMessage(GM, 'c1', 'u1', wAt(9, 10), 'wk1', 8, 3, 2);
    for (let i = 0; i < 4; i++) gdb.recordMessage(GM, 'c1', 'u1', wAt(9 + i, 11), `wk1-${i}`, 3);
    gdb.recordMessage(GM, 'c1', 'u2', wAt(10, 10), 'wk2', 1);
    for (let i = 0; i < 5; i++) {
      gdb.recordReaction({ guildId: GM, channelId: 'c1', messageId: 'wk1', authorId: 'u1', reactorId: 'u2', emojiKey: `x${i}`, emojiLabel: 'x', ts: wAt(10, 11) });
      gdb.recordReaction({ guildId: GM, channelId: 'c1', messageId: 'wk1', authorId: 'u1', reactorId: 'u3', emojiKey: `y${i}`, emojiLabel: 'y', ts: wAt(10, 12) });
    }
    gdb.recordVoiceState(GM, 'u1', 'vc1', wAt(12, 10));
    gdb.recordVoiceState(GM, 'u3', 'vc1', wAt(12, 10));
    gdb.recordVoiceState(GM, 'u3', null, wAt(12, 11));
    gdb.recordVoiceState(GM, 'u1', null, wAt(12, 12));
    const wData = gatherWeeklyData(guildStub, gdb, settings, week, now);
    check(
      'gatherWeeklyData: period-only counts, reactions, awards and voice',
      wData.week.key === '2026-11-09' && wData.weekTotal === 11 && wData.weekReactions === 10 && wData.activeMembers === 3 && wData.total === 17 &&
        wData.topMessagers[0]?.messages === 5 && wData.crowdPleasers?.[0]?.userId === 'u1' && wData.crowdPleasers?.[0]?.ratio === 2 &&
        wData.silentSpectators?.length === 2 && wData.photographers?.[0]?.count === 3 && wData.influencers?.[0]?.count === 2 &&
        wData.topGiven.length === 2 && wData.topGiven[0]?.count === 5 && wData.topReceived[0]?.userId === 'u1' && wData.topReceived[0]?.count === 10 &&
        wData.topVoice?.[0]?.userId === 'u1' && wData.topVoice?.[0]?.ms === 2 * HR && wData.guildIconUrl === 'https://example.com/g.png',
      JSON.stringify({ t: wData.weekTotal, a: wData.activeMembers, tm: wData.topMessagers, cp: wData.crowdPleasers, tv: wData.topVoice }),
    );
    const emptyWeek = gatherWeeklyData(guildStub, gdb, settings, { start: Date.UTC(2026, 5, 1), end: Date.UTC(2026, 5, 8), key: '2026-06-01' }, now);
    check(
      'gatherWeeklyData: a week with no data renders without throwing',
      emptyWeek.weekTotal === 0 && emptyWeek.weekReactions === 0 && emptyWeek.activeMembers === 0 && (emptyWeek.topVoice ?? []).length === 0 && emptyWeek.topMessagers.length === 0 &&
        emptyWeek.prevMessagesByUser === undefined && !/[🟢🔴⚪]/u.test(textsOf(buildWeeklyStatsMessage(emptyWeek).components).join('\n')),
      JSON.stringify({ pm: emptyWeek.prevMessagesByUser, t: textsOf(buildWeeklyStatsMessage(emptyWeek).components) }),
    );

    // gatherWeeklyData: previous-week counts stay separate and all messagers are returned.
    const WG = 'weekly-compare-guild';
    const wsettings = gdb.getSettings(WG);
    const wgStub = { id: WG, afkChannelId: null, iconURL: () => null };
    const prevWeek = { start: Date.UTC(2026, 10, 2), end: Date.UTC(2026, 10, 9), key: '2026-11-02' };
    gdb.recordMessage(WG, 'c1', 'prev1', prevWeek.start + 1 * HR, 'pv1');
    gdb.recordMessage(WG, 'c1', 'prev1', prevWeek.start + 2 * HR, 'pv2');
    gdb.recordMessage(WG, 'c1', 'prev2', prevWeek.start + 3 * HR, 'pv3');
    gdb.recordReaction({ guildId: WG, channelId: 'c1', messageId: 'pv1', authorId: 'prev1', reactorId: 'prev2', emojiKey: 'x', emojiLabel: 'x', ts: prevWeek.start + 1 * HR });
    gdb.recordReaction({ guildId: WG, channelId: 'c1', messageId: 'pv2', authorId: 'prev1', reactorId: 'prev2', emojiKey: 'y', emojiLabel: 'y', ts: prevWeek.start + 2 * HR });
    gdb.recordReaction({ guildId: WG, channelId: 'c1', messageId: 'pv3', authorId: 'prev2', reactorId: 'prev1', emojiKey: 'z', emojiLabel: 'z', ts: prevWeek.start + 3 * HR });
    for (let i = 0; i < 7; i++) gdb.recordMessage(WG, 'c1', `author${i}`, week.start + (i + 1) * HR, `cur-${i}`);
    gdb.recordReaction({ guildId: WG, channelId: 'c1', messageId: 'cur-0', authorId: 'author0', reactorId: 'author1', emojiKey: 'a', emojiLabel: 'a', ts: week.start + HR });
    gdb.recordReaction({ guildId: WG, channelId: 'c1', messageId: 'cur-0', authorId: 'author0', reactorId: 'author2', emojiKey: 'b', emojiLabel: 'b', ts: week.start + HR });
    const wgData = gatherWeeklyData(wgStub, gdb, wsettings, week, now);
    check(
      'gatherWeeklyData: all messagers returned, topMessagers capped at 5',
      (wgData.allMessagers ?? []).length === 7 && wgData.topMessagers.length === 5 && wgData.allMessagers?.[6]?.userId === 'author6' && wgData.allMessagers?.[0]?.messages === 1,
      JSON.stringify({ all: wgData.allMessagers, top: wgData.topMessagers }),
    );
    check(
      'gatherWeeklyData: previous-week counts come only from the previous week',
      wgData.weekTotal === 7 && wgData.weekReactions === 2 && wgData.activeMembers === 7 &&
        wgData.prevWeekTotal === 3 && wgData.prevWeekReactions === 3 && wgData.prevActiveMembers === 2,
      JSON.stringify({ wt: wgData.weekTotal, wr: wgData.weekReactions, am: wgData.activeMembers, pt: wgData.prevWeekTotal, pr: wgData.prevWeekReactions, pa: wgData.prevActiveMembers }),
    );
    const wgTexts = textsOf(buildWeeklyStatsMessage(wgData).components).join('\n');
    check(
      'gatherWeeklyData output renders previous-week comparison and all authors',
      wgTexts.includes('-# vs previous week') && wgTexts.includes('<@author6>') && wgTexts.includes('\u001b[32m+4\u001b[0m'),
    );
    check(
      'gatherWeeklyData: prevMessagesByUser has only previous-week authors',
      JSON.stringify(wgData.prevMessagesByUser) === JSON.stringify({ prev1: 2, prev2: 1 }),
      JSON.stringify(wgData.prevMessagesByUser),
    );
    check(
      'weekly message shows per-user week-over-week delta',
      wgTexts.includes('<@author0> — **1** (14.3%) · 🟢 +1') && !/(prev1|prev2)/.test(wgTexts),
      JSON.stringify(wgTexts.split('\n').filter((l) => l.includes('author0') || l.includes('prev'))),
    );
  }
}

runChecks("weekly voice, monthly messages and scheduling");
