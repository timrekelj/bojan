import { check, section, runChecks, tempDir, G, H, D } from './helpers.js';
import { MessageFlags } from 'discord.js';
import { renderDailyChart } from '../src/chart.js';
import { awardsText, buildWeeklyStatsMessage, deltaAnsi, messagerSection, previousWeekComparison, WEEKLY_TEXT_BUDGET } from '../src/weekly.js';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { BotDatabase, THEMES, normalizeTheme } from '../src/db.js';
import { buildActivityMessage, buildLeaderboardMessage } from '../src/cards.js';
import { XP_BACKFILL_PER_MESSAGE } from '../src/levels.js';
import { crowdPleasers, silentSpectators, daySeries, currentWeekBounds, lastWeekBounds, leaderboardLines, messageDelta } from '../src/stats.js';
import { leaderboard } from '../src/web/views.js';

// Fixed reference time: Wednesday 2026-11-18 12:00 UTC. Everything week-relative below is
// computed from it, so the suite gives the same answers on every weekday.
const now = Date.UTC(2026, 10, 18, 12);
const dir = tempDir('bojan-db-');
const db = new BotDatabase(join(dir, 'test.db'));

section("messages and leaderboard");
// Fake messages: alice 10 this week, bob 5 this week, carol 3 last week, dave 1 long ago
db.recordMessage(G, 'c1', 'alice', now - 1 * H, 'a0');
for (let i = 0; i < 9; i++) db.recordMessage(G, 'c1', 'alice', now - (2 + i) * H, `a${i + 1}`);
for (let i = 0; i < 5; i++) db.recordMessage(G, 'c1', 'bob', now - (3 + i) * H, `b${i}`);
for (let i = 0; i < 3; i++) db.recordMessage(G, 'c1', 'carol', now - 8 * D - i * H, `c${i}`);
db.recordMessage(G, 'c1', 'dave', now - 40 * D, 'd0');
check('total messages', db.countMessages(G) === 19, `got ${db.countMessages(G)}`);

// Dedup: re-recording the same message id must not double-count (backfill overlap)
db.recordMessage(G, 'c1', 'alice', now - 1 * H, 'a0');
check('dedup on message id', db.countMessages(G) === 19, `got ${db.countMessages(G)}`);
// Batch insert, half of them duplicates
const added = db.recordMessagesBatch([
  { guildId: G, channelId: 'c1', userId: 'erin', ts: now - 2 * H, messageId: 'e0' },
  { guildId: G, channelId: 'c1', userId: 'erin', ts: now - 3 * H, messageId: 'e1' },
  { guildId: G, channelId: 'c1', userId: 'alice', ts: now - 1 * H, messageId: 'a0' }, // duplicate
]);
check('batch insert dedup', added === 2 && db.countMessages(G) === 21, `added=${added} total=${db.countMessages(G)}`);

const week = lastWeekBounds('UTC', new Date(now));
const curWeek = currentWeekBounds('UTC', new Date(now));
check('last week total', db.countMessages(G, week.start, week.end) === 3, `got ${db.countMessages(G, week.start, week.end)}`);
check('current week total', db.countMessages(G, curWeek.start, curWeek.end) === 17, `got ${db.countMessages(G, curWeek.start, curWeek.end)}`);
check('week bounds are Mon..Mon', new Date(week.start).getUTCDay() === 1 && new Date(week.end).getUTCDay() === 1 && week.end - week.start === 7 * D);
const top = db.topUsers(G, 10);
check('leaderboard order', top[0]?.userId === 'alice' && top[0]?.messages === 10 && top[3]?.userId === 'erin' && top[4]?.userId === 'dave', JSON.stringify(top));
const ua = db.userStats(G, 'alice');
check('user stats', ua.messages === 10 && ua.firstTs !== null && ua.lastTs !== null);
check('leaderboard lines', leaderboardLines(top, 19)[0]?.includes('<@alice>') ?? false);
const lbTagged = leaderboardLines(top, 19, { alice: 650, bob: 242_000 });
const bobLine = lbTagged.find((l) => l.includes('<@bob>'));
const cathyLine = lbTagged.find((l) => l.includes('<@cathy>'));
check(
  'leaderboard lines carry level tags',
  (lbTagged[0]?.includes('lvl 3 · 50/400') ?? false) && (bobLine?.includes('lvl 69 · 500/7,000') ?? false) && !(cathyLine?.includes('lvl') ?? false),
  JSON.stringify(lbTagged.slice(0, 3)),
);

section("settings");
const s = db.getSettings(G);
check('default settings', s.weeklyEnabled && s.weeklyDay === 1 && s.weeklyHour === 9 && s.timezone === 'UTC' && s.embedChannels.length === 0);
check('default challenge channel', s.challengeChannelId === null);
check('default challenge nudge settings', s.challengeNudgeEnabled && s.challengeNudgeIdleHours === 24 && s.challengeNudgeRepeatHours === 2 && s.challengeNudgeText === '');
check('default lock-in minutes', s.lockInMinutes === 30);
check('normalizeTheme: accepts known themes and falls back to auto', THEMES.join() === 'auto,dark,light,neo,clay,glass' && normalizeTheme('auto') === 'auto' && normalizeTheme('dark') === 'dark' && normalizeTheme('light') === 'light' && normalizeTheme('neo') === 'neo' && normalizeTheme('clay') === 'clay' && normalizeTheme('glass') === 'glass' && normalizeTheme('x') === 'auto' && normalizeTheme(null) === 'auto' && normalizeTheme(42) === 'auto');
check('default theme is auto and round-trips', s.theme === 'auto');
db.saveSettings({ ...s, theme: 'neo' });
check('theme round-trips through settings', db.getSettings(G).theme === 'neo');
db.saveSettings({ ...db.getSettings(G), theme: 'glass' });
check('glass theme round-trips through settings', db.getSettings(G).theme === 'glass');
db.saveSettings({ ...db.getSettings(G), theme: 'auto' });
db.saveSettings({ ...s, statsChannelId: 'chan9', weeklyDay: 5, weeklyHour: 18, timezone: 'Europe/Ljubljana', embedChannels: ['c1', 'c2'], challengeChannelId: 'ch9', challengeNudgeEnabled: false, challengeNudgeIdleHours: 12, challengeNudgeRepeatHours: 3, challengeNudgeText: 'Wake up {user}', lockInMinutes: 45 });
const s2 = db.getSettings(G);
check('settings roundtrip', s2.statsChannelId === 'chan9' && s2.weeklyDay === 5 && s2.weeklyHour === 18 && s2.timezone === 'Europe/Ljubljana' && s2.embedChannels.join() === 'c1,c2' && s2.challengeChannelId === 'ch9');
check('settings roundtrip: challenge nudges', s2.challengeNudgeEnabled === false && s2.challengeNudgeIdleHours === 12 && s2.challengeNudgeRepeatHours === 3 && s2.challengeNudgeText === 'Wake up {user}');
check('settings roundtrip: lock-in minutes', s2.lockInMinutes === 45);
const rawSettings = new DatabaseSync(join(dir, 'test.db'));
rawSettings.prepare('UPDATE settings SET embed_channels = ? WHERE guild_id = ?').run('{not json', G);
rawSettings.close();
check('settings tolerate invalid embed_channels JSON', db.getSettings(G).embedChannels.length === 0);
check('default leveling settings', s.levelingEnabled && s.levelupChannelId === null);
section("xp backfill");
// gamer has roll XP but no messages (the backfill must not touch it)
db.addUserXp(G, 'gamer', 15, now);
section("one-time XP backfill (/backfill xp)");
// G has 21 recorded messages (alice 10, bob 5, carol 3, dave 1, erin 2).
// alice gets 50 earned XP first, gamer/speedrunner have roll XP but no messages.
db.recordMessage('guild2', 'c1', 'alice', now, 'g2a');
db.recordMessage('guild2', 'c1', 'alice', now + 1, 'g2b');
const bfTs = now + 90_000;
db.addUserXp(G, 'alice', 50, bfTs);
const gamerXpBefore = db.getUserXp(G, 'gamer')?.xp ?? 0;
const bf = db.backfillMessageXp(G, bfTs);
check('xp backfill counts all recorded messages', bf.members === 5 && bf.messages === 21 && bf.xpGranted === 21 * XP_BACKFILL_PER_MESSAGE, JSON.stringify(bf));
check('xp backfill adds on top of earned xp', db.getUserXp(G, 'alice')?.xp === 50 + 10 * XP_BACKFILL_PER_MESSAGE, `${db.getUserXp(G, 'alice')?.xp}`);
check(
  'xp backfill creates rows and never touches xp earned without messages',
  db.getUserXp(G, 'bob')?.xp === 5 * XP_BACKFILL_PER_MESSAGE && db.getUserXp(G, 'erin')?.xp === 2 * XP_BACKFILL_PER_MESSAGE && db.getUserXp(G, 'gamer')?.xp === gamerXpBefore,
  JSON.stringify(db.getUserXpTotals(G)),
);
check('xp backfill sets last_xp_at', db.getUserXp(G, 'bob')?.lastXpAt === bfTs, `${db.getUserXp(G, 'bob')?.lastXpAt}`);
check('xp backfill stays within its guild', db.getUserXp('guild2', 'alice') === null, JSON.stringify(db.getUserXpTotals('guild2')));
const bfEmpty = db.backfillMessageXp('guild-empty', bfTs);
check('xp backfill without recorded messages is a no-op', bfEmpty.members === 0 && bfEmpty.messages === 0 && bfEmpty.xpGranted === 0 && db.getUserXp('guild-empty', 'alice') === null, JSON.stringify(bfEmpty));
// The one-time guard the command handler checks before running.
db.setState(`xpbackfill:${G}`, 'done');
check('xp backfill one-time flag roundtrip', db.getState(`xpbackfill:${G}`) === 'done');
section("embeds and reactions");
db.logEmbed({ guildId: G, channelId: 'c1', messageId: 'm1', url: 'https://x.com/a/status/1', provider: 'x', ts: now });
check('embed log', db.recentEmbeds(G, 10).length === 1 && db.recentEmbeds(G, 10)[0]?.provider === 'x');
for (let i = 2; i <= 5; i++) db.logEmbed({ guildId: G, channelId: 'c1', messageId: `m${i}`, url: `https://x.com/a/status/${i}`, provider: 'x', ts: now + i });
check('embed count', db.countEmbeds(G) === 5 && db.countEmbeds('other-guild') === 0, `got ${db.countEmbeds(G)}`);
const embedPage = db.recentEmbeds(G, 2, 2);
check('embed offset', embedPage.length === 2 && embedPage[0]?.messageId === 'm3' && embedPage[1]?.messageId === 'm2' && db.recentEmbeds(G, 2, 4)[0]?.messageId === 'm1', JSON.stringify(embedPage.map((e) => e.messageId)));

// Reactions: alice's message gets 👍 x2 (bob, carol) and a custom emoji (dave); bob reacts to carol's message
db.recordReaction({ guildId: G, channelId: 'c1', messageId: 'a0', authorId: 'alice', reactorId: 'bob', emojiKey: '👍', emojiLabel: '👍', ts: now - 1 * H });
db.recordReaction({ guildId: G, channelId: 'c1', messageId: 'a0', authorId: 'alice', reactorId: 'carol', emojiKey: '👍', emojiLabel: '👍', ts: now - 2 * H });
db.recordReaction({ guildId: G, channelId: 'c1', messageId: 'a1', authorId: 'alice', reactorId: 'dave', emojiKey: '1234', emojiLabel: '<:party:1234>', ts: now - 3 * H });
db.recordReaction({ guildId: G, channelId: 'c1', messageId: 'c0', authorId: 'carol', reactorId: 'bob', emojiKey: '👍', emojiLabel: '👍', ts: now - 4 * H });
const reAdded = db.recordReaction({ guildId: G, channelId: 'c1', messageId: 'a0', authorId: 'alice', reactorId: 'bob', emojiKey: '👍', emojiLabel: '👍', ts: now }); // duplicate add
check('reaction dedup', db.countReactions(G) === 4, `got ${db.countReactions(G)}`);
check('recordReaction reports a re-add as not new (no XP for it)', reAdded === false);
const rs = db.reactionStats(G, 'alice');
check('reactions received', rs.received === 3, `got ${rs.received}`);
check('reactions given', db.reactionStats(G, 'bob').given === 2);
const aliceEmoji = db.topEmojiForUser(G, 'alice', 5);
check('top emoji per user', aliceEmoji.length === 0, 'alice gave none'); // alice received, gave none
const bobEmoji = db.topEmojiForUser(G, 'bob', 5);
check('top emoji for bob', bobEmoji[0]?.emojiKey === '👍' && bobEmoji[0]?.count === 2, JSON.stringify(bobEmoji));
const allEmoji = db.topEmojiAll(G, 5);
check('top emoji all', allEmoji[0]?.emojiKey === '👍' && allEmoji[0]?.count === 3 && allEmoji[1]?.emojiLabel === '<:party:1234>', JSON.stringify(allEmoji));
const rxAdded = db.recordReactionsBatch([
  { guildId: G, channelId: 'c1', messageId: 'a2', authorId: 'alice', reactorId: 'erin', emojiKey: '🔥', emojiLabel: '🔥', ts: now - 5 * H },
  { guildId: G, channelId: 'c1', messageId: 'a0', authorId: 'alice', reactorId: 'bob', emojiKey: '👍', emojiLabel: '👍', ts: now - 1 * H }, // duplicate of live-recorded
]);
check('reaction batch dedup', rxAdded === 1 && db.countReactions(G) === 5, `added=${rxAdded} total=${db.countReactions(G)}`);
section("weekly recap data");
// Weekly recap data: last week's messages spread over 7 days across two channels,
// plus last-week reactions with known givers/receivers
const lwk = lastWeekBounds('UTC', new Date(now));
for (let i = 0; i < 7; i++) {
  for (let j = 0; j <= i; j++) db.recordMessage(G, i % 2 === 0 ? 'c1' : 'c2', 'alice', lwk.start + i * D + j * H, `w${i}-${j}`);
}
db.recordReaction({ guildId: G, channelId: 'c1', messageId: 'w0-0', authorId: 'alice', reactorId: 'bob', emojiKey: '👍', emojiLabel: '👍', ts: lwk.start + 1 * H });
db.recordReaction({ guildId: G, channelId: 'c1', messageId: 'w1-0', authorId: 'carol', reactorId: 'bob', emojiKey: '🔥', emojiLabel: '🔥', ts: lwk.start + 2 * H });
db.recordReaction({ guildId: G, channelId: 'c2', messageId: 'w2-0', authorId: 'carol', reactorId: 'erin', emojiKey: '👍', emojiLabel: '👍', ts: lwk.start + 3 * H });

const chans = db.topChannels(G, lwk.start, lwk.end, 5);
check('top channels last week', chans[0]?.channelId === 'c1' && chans[0]?.count === 19 && chans[1]?.channelId === 'c2' && chans[1]?.count === 12, JSON.stringify(chans));
const chansAll = db.topChannelsAll(G, 1000);
check(
  'top channels all time: groups every message, orders by count and respects the limit',
  chansAll.length > 0 &&
    chansAll.reduce((s, c) => s + c.count, 0) === db.countMessages(G) &&
    chansAll.every((c, i) => i === 0 || (chansAll[i - 1]!.count >= c.count)) &&
    db.topChannelsAll(G, 1).length === 1 &&
    db.topChannelsAll(G, 1)[0]?.channelId === chansAll[0]?.channelId &&
    (chansAll.find((c) => c.channelId === 'c1')?.count ?? 0) >= 19,
  JSON.stringify(chansAll),
);
const given = db.topReactionsGiven(G, 3, lwk.start, lwk.end);
check('top reactions given (week)', given[0]?.userId === 'bob' && given[0]?.count === 2 && given[1]?.userId === 'erin', JSON.stringify(given));
const received = db.topReactionsReceived(G, 3, lwk.start, lwk.end);
check('top reactions received (week)', received[0]?.userId === 'carol' && received[0]?.count === 2, JSON.stringify(received));
const givenAll = db.topReactionsGiven(G, 10);
check('top reactions given (all time)', givenAll[0]?.userId === 'bob' && givenAll[0]?.count === 4 && givenAll[1]?.userId === 'erin' && givenAll[1]?.count === 2, JSON.stringify(givenAll));
const receivedAll = db.topReactionsReceived(G, 10);
check('top reactions received (all time)', receivedAll[0]?.userId === 'alice' && receivedAll[0]?.count === 5 && receivedAll[1]?.userId === 'carol' && receivedAll[1]?.count === 3, JSON.stringify(receivedAll));
const emojiOnAlice = db.topEmojiReceived(G, 'alice', 5);
check('emoji most used on alice\'s messages', emojiOnAlice[0]?.emojiKey === '👍' && emojiOnAlice[0]?.count === 3 && emojiOnAlice.length === 3, JSON.stringify(emojiOnAlice));
check('reaction count in range', db.countReactions(G, lwk.start, lwk.end) === 3, `got ${db.countReactions(G, lwk.start, lwk.end)}`);
const perDay = db.messageCountsPerDay(G, lwk.start, lwk.end, 'UTC');
check('per-day counts', perDay.length === 7 && perDay.reduce((s, d) => s + d.count, 0) === 31 && perDay[1]?.count === 5, JSON.stringify(perDay));
section("weekly message");
// Weekly message (Components V2) + PNG chart
const sampleDays = [0, 763, 1171, 639, 755, 164, 98].map((count, i) => ({ label: `${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][i]} ${16 + i}`, count }));
const png = renderDailyChart(sampleDays);
check('chart is PNG', png.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), `${png.length} bytes`);
check('chart handles all-zero data', renderDailyChart(sampleDays.map((d) => ({ ...d, count: 0 }))).length > 0);
const weekly = buildWeeklyStatsMessage({
  week: lwk, timeZone: 'UTC', weekTotal: 31, weekReactions: 3, activeMembers: 4, total: 21,
  topMessagers: db.topUsers(G, 5, lwk.start, lwk.end), topChannels: chans, topGiven: given, topReceived: received, perDay,
  guildIconUrl: 'https://example.com/icon.png',
});
const weeklyJson = JSON.stringify(weekly.components.map((c) => c.toJSON()));
check('weekly is Components V2', (weekly.flags & MessageFlags.IsComponentsV2) !== 0 && !('content' in weekly));
check('weekly has one container with chart gallery', weekly.components.length === 1 && weeklyJson.includes('attachment://weekly-chart.png') && weeklyJson.includes('"type":17'));
check('weekly does not ping', weekly.allowedMentions.parse.length === 0 && weekly.files[0]?.name === 'weekly-chart.png');
const weeklyEmpty = buildWeeklyStatsMessage({
  week: lwk, timeZone: 'UTC', weekTotal: 0, weekReactions: 0, activeMembers: 0, total: 0,
  topMessagers: [], topChannels: [], topGiven: [], topReceived: [], perDay: [],
});
check('weekly empty data', JSON.stringify(weeklyEmpty.components[0]?.toJSON()).includes('—'));
const weeklyLvl = buildWeeklyStatsMessage({
  week: lwk, timeZone: 'UTC', weekTotal: 5, weekReactions: 0, activeMembers: 1, total: 5,
  topMessagers: [{ userId: 'alice', messages: 5 }], xpByUser: { alice: 650, bob: 100 },
  topChannels: [], topGiven: [], topReceived: [], perDay: [],
});
check('weekly shows level tags', JSON.stringify(weeklyLvl.components.map((c) => c.toJSON())).includes('lvl 3 · 50/400'));

section("weekly previous-week comparison and all messagers");
const weeklyTexts = (components: { toJSON(): unknown }[]): string[] => {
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
{
  check(
    'deltaAnsi: green up, red down, grey zero, formatted numbers',
    deltaAnsi(20, 10) === '\u001b[32m+10\u001b[0m' && deltaAnsi(5, 15) === '\u001b[31m-10\u001b[0m' &&
      deltaAnsi(7, 7) === '\u001b[90m±0\u001b[0m' && deltaAnsi(2234, 1000) === '\u001b[32m+1,234\u001b[0m',
    JSON.stringify([deltaAnsi(20, 10), deltaAnsi(5, 15), deltaAnsi(7, 7), deltaAnsi(2234, 1000)]),
  );
  const base = {
    week: lwk, timeZone: 'UTC', weekTotal: 20, weekReactions: 8, activeMembers: 6, total: 100,
    topMessagers: [{ userId: 'a', messages: 20 }], topChannels: [], topGiven: [], topReceived: [], perDay: [],
  };
  check(
    'previousWeekComparison: null without previous data or when previous week was empty',
    previousWeekComparison(base) === null &&
      previousWeekComparison({ ...base, prevWeekTotal: 0, prevWeekReactions: 0, prevActiveMembers: 0 }) === null &&
      previousWeekComparison({ ...base, prevWeekTotal: 10 }) === null,
  );
  const cmp = previousWeekComparison({ ...base, prevWeekTotal: 10, prevWeekReactions: 10, prevActiveMembers: 6 });
  check(
    'previousWeekComparison: colored deltas in an ansi block',
    cmp !== null && cmp.includes('-# vs previous week') && cmp.includes('```ansi') &&
      cmp.includes(`Messages        \u001b[32m+10\u001b[0m`) && cmp.includes(`Reactions       \u001b[31m-2\u001b[0m`) &&
      cmp.includes(`Active members  \u001b[90m±0\u001b[0m`),
    JSON.stringify(cmp),
  );
  const withCmp = weeklyTexts(buildWeeklyStatsMessage({ ...base, prevWeekTotal: 10, prevWeekReactions: 10, prevActiveMembers: 6 }).components);
  check(
    'weekly message puts the comparison as a TextDisplay right under the header',
    withCmp[0]!.startsWith('## 📊 Weekly stats') && withCmp[1]!.startsWith('-# vs previous week') && withCmp[2]!.startsWith('### 🏆 Top messagers'),
    JSON.stringify(withCmp.slice(0, 3)),
  );
  const many = ['u1', 'u2', 'u3', 'u4', 'u5', 'u6', 'u7'].map((userId, i) => ({ userId, messages: 7 - i }));
  const allTexts = weeklyTexts(buildWeeklyStatsMessage({ ...base, topMessagers: many.slice(0, 5), allMessagers: many, weekTotal: 28 }).components);
  const msgText = allTexts.find((t) => t.startsWith('### 🏆 Top messagers'))!;
  check(
    'weekly message with allMessagers lists every author, not just top 5',
    ['<@u1>', '<@u2>', '<@u3>', '<@u4>', '<@u5>', '<@u6>', '<@u7>'].every((u) => msgText.includes(u)) && !msgText.includes('more'),
    msgText,
  );
  const fallbackTexts = weeklyTexts(buildWeeklyStatsMessage({ ...base, topMessagers: [{ userId: 'only', messages: 1 }] }).components);
  check('weekly message falls back to topMessagers', fallbackTexts.some((t) => t.includes('<@only>')));
  const longId = (c: string): string => c.repeat(200);
  const huge = Array.from({ length: 80 }, (_, i) => ({ userId: longId(String.fromCharCode(65 + (i % 26))) + i, messages: 1000 - i }));
  const hugeTexts = weeklyTexts(buildWeeklyStatsMessage({ ...base, allMessagers: huge, weekTotal: 80000 }).components);
  const hugeMsg = hugeTexts.find((t) => t.startsWith('### 🏆 Top messagers'))!;
  check(
    'weekly message stays within the text budget and trims messagers with +N more',
    hugeTexts.reduce((n, t) => n + t.length, 0) <= WEEKLY_TEXT_BUDGET && hugeMsg.startsWith('### 🏆 Top messagers\n') &&
      /-# \+\d+ more/.test(hugeMsg) && hugeMsg.length <= WEEKLY_TEXT_BUDGET && !hugeMsg.includes(huge[huge.length - 1]!.userId),
    `${hugeTexts.reduce((n, t) => n + t.length, 0)} chars, last line ${hugeMsg.split('\n').at(-1)}`,
  );
  const unit = messagerSection(huge, 80_000, undefined, 600);
  check('messagerSection respects budget and keeps heading', unit.length <= 600 && unit.startsWith('### 🏆 Top messagers') && /-# \+\d+ more/.test(unit), `${unit.length} chars`);

  // per-user week-over-week delta
  check(
    'messageDelta: green up, red down, grey zero, formatted numbers',
    messageDelta(420, 0) === '🟢 +420' && messageDelta(2234, 1000) === '🟢 +1,234' && messageDelta(5, 425) === '🔴 -420' && messageDelta(7, 7) === '⚪ ±0',
    JSON.stringify([messageDelta(420, 0), messageDelta(2234, 1000), messageDelta(5, 425), messageDelta(7, 7)]),
  );
  const deltaRows = [{ userId: 'up', messages: 10 }, { userId: 'down', messages: 2 }, { userId: 'same', messages: 3 }, { userId: 'new', messages: 4 }];
  const withDeltas = leaderboardLines(deltaRows, 19, undefined, { up: 4, down: 5, same: 3 });
  check(
    'leaderboardLines with prev map appends per-user deltas (missing user counts as 0)',
    withDeltas[0]!.endsWith(' · 🟢 +6') && withDeltas[1]!.endsWith(' · 🔴 -3') && withDeltas[2]!.endsWith(' · ⚪ ±0') && withDeltas[3]!.endsWith(' · 🟢 +4') &&
      withDeltas.every((l) => l.includes(' · ')),
    JSON.stringify(withDeltas),
  );
  check(
    'leaderboardLines without prev map adds no deltas',
    leaderboardLines(deltaRows, 19).every((l) => !/[🟢🔴⚪]/u.test(l)) && leaderboardLines(deltaRows, 19, { up: 650 })[0]!.endsWith('lvl 3 · 50/400'),
    JSON.stringify(leaderboardLines(deltaRows, 19)),
  );
  const unitDeltas = messagerSection(huge, 80_000, undefined, 600, Object.fromEntries(huge.map((r) => [r.userId, r.messages - 1])));
  check(
    'messagerSection respects budget with deltas and keeps heading',
    unitDeltas.length <= 600 && unitDeltas.startsWith('### 🏆 Top messagers') && /-# \+\d+ more/.test(unitDeltas) && unitDeltas.includes('🟢 +1'),
    `${unitDeltas.length} chars`,
  );
  const deltaWeekly = weeklyTexts(buildWeeklyStatsMessage({ ...base, allMessagers: [{ userId: 'w1', messages: 10 }, { userId: 'w2', messages: 2 }], prevMessagesByUser: { w1: 4, w2: 5 } }).components);
  const deltaMsg = deltaWeekly.find((t) => t.startsWith('### 🏆 Top messagers'))!;
  check('weekly message renders per-user deltas from prevMessagesByUser', deltaMsg.includes('<@w1> — **10** (50.0%) · 🟢 +6') && deltaMsg.includes('<@w2> — **2** (10.0%) · 🔴 -3'), deltaMsg);
  const noDeltaMsg = weeklyTexts(buildWeeklyStatsMessage({ ...base, allMessagers: [{ userId: 'w1', messages: 10 }] }).components).find((t) => t.startsWith('### 🏆 Top messagers'))!;
  check('weekly message without prevMessagesByUser has no deltas', !/[🟢🔴⚪]/u.test(noDeltaMsg), noDeltaMsg);
}

// Weekly awards
{
  const AG = 'awards-guild';
  const t0 = 1_000_000;
  const rx = (messageId: string, authorId: string, reactorId: string, ts: number, emoji = '👍'): boolean =>
    db.recordReaction({ guildId: AG, channelId: 'c1', messageId, authorId, reactorId, emojiKey: emoji, emojiLabel: emoji, ts });
  const give = (who: string, n: number): void => {
    for (let i = 0; i < n; i++) rx(`${who}-${i}`, 'tgt', who, t0 + 20);
  };
  for (let i = 0; i < 5; i++) db.recordMessage(AG, 'c1', 'pop', t0 + i, `pop${i}`);
  for (let i = 0; i < 10; i++) db.recordMessage(AG, 'c1', 'chat', t0 + i, `chat${i}`);
  db.recordMessage(AG, 'c1', 'old', t0 - 500, 'old0'); // out of range
  for (let i = 0; i < 2; i++) db.recordMessage(AG, 'c1', 'lurker', t0 + i, `lurker-m${i}`);
  db.recordMessage(AG, 'c1', 'tieA', t0, 'tieA-m');
  db.recordMessage(AG, 'c1', 'tieB', t0, 'tieB-m');
  for (let i = 0; i < 3; i++) db.recordMessage(AG, 'c1', 'tieC', t0 + i, `tieC-m${i}`);
  for (let i = 0; i < 12; i++) rx('pop0', 'pop', `r${i}`, t0 + 10);
  rx('pop0', 'pop', 'pop', t0 + 10, '😀'); // self-reaction ignored
  for (let i = 0; i < 5; i++) rx('chat0', 'chat', `r${i}`, t0 + 10);
  for (let i = 0; i < 4; i++) rx('old0', 'old', `r${i}`, t0 - 100); // out of range
  give('lurker', 100);
  give('mute', 5);
  give('tieA', 10);
  give('tieB', 10);
  give('tieC', 20);
  give('short', 4); // below the reaction threshold
  rx('self-x', 'selfer', 'selfer', t0 + 10); // self-reaction only: no stats at all
  const rows = db.reactionMessageStats(AG, t0, t0 + 100);
  const row = (id: string) => rows.find((r) => r.userId === id);
  check(
    'reactionMessageStats counts messages, received and given',
    row('pop')?.messages === 5 && row('pop')?.received === 12 && row('pop')?.given === 0 &&
      row('chat')?.messages === 10 && row('chat')?.received === 5 &&
      row('r0')?.given === 2 && row('r0')?.messages === 0 && row('r11')?.given === 1 &&
      row('lurker')?.messages === 2 && row('lurker')?.given === 100 &&
      row('mute')?.messages === 0 && row('mute')?.given === 5 && row('mute')?.received === 0 &&
      row('tgt')?.received === 149,
    JSON.stringify(rows),
  );
  check(
    'reactionMessageStats excludes self-reactions and out-of-range rows',
    row('selfer') === undefined && row('old') === undefined && db.reactionMessageStats('other-guild', t0, t0 + 100).length === 0,
    JSON.stringify(rows),
  );
  const crowd = crowdPleasers(rows, 3);
  check(
    'crowdPleasers ranks by ratio and needs min messages',
    crowd.length === 2 && crowd[0]?.userId === 'pop' && Math.abs((crowd[0]?.ratio ?? 0) - 2.4) < 1e-9 && crowd[1]?.userId === 'chat' && !crowd.some((r) => r.userId === 'tgt'),
    JSON.stringify(crowd),
  );
  const tie = crowdPleasers(
    [{ userId: 'b', messages: 5, received: 10, given: 0 }, { userId: 'a', messages: 10, received: 20, given: 0 }, { userId: 'c', messages: 5, received: 10, given: 0 }],
    2,
  );
  check('crowdPleasers tie-breaks by received then userId, honours limit', tie.map((r) => r.userId).join() === 'a,b', JSON.stringify(tie));
  check(
    'crowdPleasers: 4 messages out, 5 in',
    crowdPleasers([{ userId: 'x', messages: 5, received: 1, given: 0 }], 3).length === 1 && crowdPleasers([{ userId: 'x', messages: 4, received: 1, given: 0 }], 3).length === 0,
  );
  const spec = silentSpectators(rows, 10);
  check(
    'silentSpectators: threshold, ranking and tie-breaks',
    spec.map((r) => r.userId).join() === 'lurker,tieC,tieA,tieB,mute' && !spec.some((r) => r.userId === 'short') && silentSpectators(rows, 3).length === 3,
    JSON.stringify(spec),
  );
  const plusOne = silentSpectators([{ userId: 'zero', messages: 0, received: 0, given: 5 }, { userId: 'lots', messages: 2, received: 0, given: 100 }], 2);
  check('silentSpectators: 2 msgs/100 given beats 0 msgs/5 given', plusOne.map((r) => r.userId).join() === 'lots,zero', JSON.stringify(plusOne));
  const aw = buildWeeklyStatsMessage({
    week: lwk, timeZone: 'UTC', weekTotal: 0, weekReactions: 0, activeMembers: 0, total: 0,
    topMessagers: [], topChannels: [], topGiven: [], topReceived: [], perDay: [],
    crowdPleasers: crowd, silentSpectators: silentSpectators(rows, 3),
  });
  const awJson = JSON.stringify(aw.components.map((c) => c.toJSON()));
  const awText = awardsText(crowd, [...silentSpectators(rows, 3), { userId: 'one', messages: 0, received: 0, given: 1 }]);
  check(
    'weekly message has Awards section',
    awJson.includes('### 🏅 Awards') && awJson.includes('Crowd pleaser') && awJson.includes('Silent spectator') &&
      awJson.includes('<@pop> — **2.4** per msg') && !awJson.includes('Quiet legend') &&
      awJson.includes('<@lurker> — **100** reactions') && awText.includes('<@one> — **1** reaction') && !awText.includes('1 reactions'),
  );
  const awEmpty = JSON.stringify(weeklyEmpty.components.map((c) => c.toJSON()));
  const awEmptyText = awardsText([], []);
  check(
    'weekly awards empty renders dashes',
    awEmpty.includes('### 🏅 Awards') && awEmpty.includes('most reactions per message\\n—\\n\\n**👀') &&
      awEmptyText.includes('**📸 Photographer** · most images sent\n—\n\n**📣 Influencer** · most social links\n—'),
  );
  const awMedia = awardsText([], [], [{ userId: 'u1', count: 4 }], [{ userId: 'u2', count: 2 }]);
  check(
    'weekly awards: photographer and influencer lines',
    awMedia.includes('**📸 Photographer** · most images sent\n<@u1> — **4**\n\n**📣 Influencer** · most social links\n<@u2> — **2**'),
    awMedia,
  );
}
section("leaderboard and activity cards");
// Leaderboard + activity cards (Components V2)
function textLength(json: unknown): number {
  let n = 0;
  const walk = (x: unknown): void => {
    if (Array.isArray(x)) x.forEach(walk);
    else if (x && typeof x === 'object') {
      const o = x as Record<string, unknown>;
      if (o.type === 10 && typeof o.content === 'string') n += o.content.length;
      Object.values(o).forEach(walk);
    }
  };
  walk(json);
  return n;
}
const lb = buildLeaderboardMessage({
  totalMessages: 21, totalReactions: 5, topUsers: db.topUsers(G, 10), topGiven: givenAll, topReceived: receivedAll,
  xpByUser: { alice: 650, bob: 242_000 },
  guildIconUrl: 'https://example.com/icon.png',
});
const lbJson = lb.components.map((c) => c.toJSON());
check('leaderboard is V2 with one container, no pings', (lb.flags & MessageFlags.IsComponentsV2) !== 0 && lb.components.length === 1 && lbJson[0]?.type === 17 && lb.allowedMentions.parse.length === 0 && !('embeds' in lb));
const lbJsonStr = JSON.stringify(lbJson);
check('leaderboard tags messages and reaction rows', lbJsonStr.includes('lvl 3 · 50/400') && lbJsonStr.includes('lvl 69 · 500/7,000'));
const bigUsers = Array.from({ length: 50 }, (_, i) => ({ userId: `${'1'.repeat(18)}${i}`, messages: 100000 - i, firstTs: 0, lastTs: 0 })) as unknown as ReturnType<typeof db.topUsers>;
const bigReactions = Array.from({ length: 50 }, (_, i) => ({ userId: `${'2'.repeat(18)}${i}`, count: 90000 - i }));
const lbBig = buildLeaderboardMessage({ limit: 50, totalMessages: 9_999_999, totalReactions: 999_999, topUsers: bigUsers, topGiven: bigReactions, topReceived: bigReactions });
const lbBigLen = textLength(lbBig.components.map((c) => c.toJSON()));
check('leaderboard with 50 rows stays under 4000 chars', lbBigLen < 4000 && lbBigLen > 500, `${lbBigLen} chars`);
const bigXp = Object.fromEntries(bigUsers.map((u) => [u.userId, 242_000]));
const lbBigLvl = buildLeaderboardMessage({ limit: 50, totalMessages: 9_999_999, totalReactions: 999_999, topUsers: bigUsers, topGiven: bigReactions, topReceived: bigReactions, xpByUser: bigXp });
const lbBigLvlLen = textLength(lbBigLvl.components.map((c) => c.toJSON()));
check('leaderboard with 50 rows and level tags still fits the budget', lbBigLvlLen < 4000 && lbBigLvlLen > 500, `${lbBigLvlLen} chars`);

const actNow = Date.now();
const actDayStart = actNow - 6 * D;
const actDays = daySeries({ start: actDayStart, end: actNow, key: '' }, 'UTC');
const act = buildActivityMessage({
  name: 'League of Legends', username: 'alice', avatarUrl: 'https://example.com/a.png', timeZone: 'UTC',
  xp: 650,
  summary: { name: 'League of Legends', sessions: 42, totalMs: 723 * 60_000, avgMs: 17 * 60_000, firstAt: actNow - 30 * D, lastAt: actNow - H },
  breakdown: [{ label: 'Ranked', sessions: 10, totalMs: 300 * 60_000 }],
  recent: [{ startedAt: actNow - 2 * H, endedAt: actNow - H, durationMs: H, details: 'Ranked Solo', state: null, open: 0 }],
  minutes: actDays.map((d, i) => ({ day: d.key, count: [0, 45, 120, 30, 90, 15, 60][i] ?? 0 })),
  dayStart: actDayStart, now: actNow,
});
const actJson = JSON.stringify(act.components.map((c) => c.toJSON()));
const actFile = act.files[0];
check('activity is V2 with one container, no pings', (act.flags & MessageFlags.IsComponentsV2) !== 0 && act.components.length === 1 && actJson.includes('"type":17') && act.allowedMentions.parse.length === 0);
check('activity references its chart attachment', actJson.includes('attachment://activity-chart.png') && actFile?.name === 'activity-chart.png');
check('activity header shows the level tag', actJson.includes('lvl 3 · 50/400'));
const actEmpty = buildActivityMessage({
  name: 'x', username: 'u', timeZone: 'UTC', summary: { name: 'x', sessions: 1, totalMs: 0, avgMs: 0, firstAt: null, lastAt: null },
  breakdown: [], recent: [], minutes: [], dayStart: actDayStart, now: actNow,
});
const actEmptyJson = JSON.stringify(actEmpty.components.map((c) => c.toJSON()));
check('activity omits empty sections', !actEmptyJson.includes('Breakdown') && !actEmptyJson.includes('Recent sessions'));
check('activity header has no level tag without xp', !actEmptyJson.includes('lvl '));
const actBig = buildActivityMessage({
  name: 'x', username: 'u', timeZone: 'UTC', summary: { name: 'x', sessions: 1, totalMs: 0, avgMs: 0, firstAt: null, lastAt: null },
  breakdown: Array.from({ length: 50 }, (_, i) => ({ label: `L${i} ${'y'.repeat(100)}`, sessions: 1, totalMs: 1000 })),
  recent: Array.from({ length: 50 }, (_, i) => ({ startedAt: actNow - i * H, endedAt: null, durationMs: H, details: 'd'.repeat(200), state: null, open: 0 })),
  minutes: [], dayStart: actDayStart, now: actNow,
});
const actBigLen = textLength(actBig.components.map((c) => c.toJSON()));
check('activity with huge sections stays under 4000 chars', actBigLen < 4000, `${actBigLen} chars`);

db.setState('k', 'v');
check('bot state', db.getState('k') === 'v');
section("countMessages bounds");
// countMessages with a lone bound (deterministic: own guild, fixed timestamps)
const GB = 'guild-bounds';
db.recordMessage(GB, 'c1', 'u', 1000, 'x0');
db.recordMessage(GB, 'c1', 'u', 2000, 'x1');
db.recordMessage(GB, 'c1', 'u', 3000, 'x2');
check('countMessages lone fromTs', db.countMessages(GB, 2000) === 2, `got ${db.countMessages(GB, 2000)}`);
check('countMessages lone toTs', db.countMessages(GB, undefined, 2000) === 1, `got ${db.countMessages(GB, undefined, 2000)}`);
check('countMessages both bounds', db.countMessages(GB, 1000, 3000) === 2, `got ${db.countMessages(GB, 1000, 3000)}`);
check('countMessages no bounds', db.countMessages(GB) === 3, `got ${db.countMessages(GB)}`);

section("theme migration");
const oldThemePath = join(dir, 'old-theme.db');
const oldThemeDb = new DatabaseSync(oldThemePath);
oldThemeDb.exec(`CREATE TABLE settings (guild_id TEXT PRIMARY KEY, stats_channel_id TEXT, weekly_enabled INTEGER NOT NULL DEFAULT 1, weekly_day INTEGER NOT NULL DEFAULT 1, weekly_hour INTEGER NOT NULL DEFAULT 9, timezone TEXT NOT NULL DEFAULT 'UTC', embed_channels TEXT NOT NULL DEFAULT '[]', leveling_enabled INTEGER NOT NULL DEFAULT 1, levelup_channel_id TEXT, monthly_enabled INTEGER NOT NULL DEFAULT 1, challenge_channel_id TEXT, challenge_nudge_enabled INTEGER NOT NULL DEFAULT 1, challenge_nudge_idle_hours INTEGER NOT NULL DEFAULT 24, challenge_nudge_repeat_hours INTEGER NOT NULL DEFAULT 2, challenge_nudge_text TEXT NOT NULL DEFAULT '', lock_in_minutes INTEGER NOT NULL DEFAULT 30);
INSERT INTO settings (guild_id) VALUES ('g1');`);
oldThemeDb.close();
const migratedThemeDb = new BotDatabase(oldThemePath);
check('migration adds theme column; old settings rows default to auto', migratedThemeDb.getSettings('g1').theme === 'auto');
migratedThemeDb.close();
const themeCheckDb = new DatabaseSync(oldThemePath);
const themeCol = (themeCheckDb.prepare('PRAGMA table_info(settings)').all() as { name: string }[]).some((c) => c.name === 'theme');
const themeRow = themeCheckDb.prepare('SELECT theme FROM settings WHERE guild_id = ?').get('g1') as { theme: string };
check('old DB settings table gains theme TEXT default auto', themeCol && themeRow.theme === 'auto');
themeCheckDb.close();

runChecks("db and stats");
