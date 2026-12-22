import { check, section, runChecks, tempDir, G } from './helpers.js';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { BotDatabase } from '../src/db.js';
import { steamLevelColors, totalXpForLevel } from '../src/levels.js';
import { currentWeekBounds, lastWeekBounds, yearBounds } from '../src/stats.js';
import type { YearlyRecapData } from '../src/yearly.js';
import { PUSHUP_FLAG_THRESHOLD } from '../src/challenges/form.js';
import { ALL_STORES } from '../src/freegames/types.js';
import { builderSection, challengeDetailPage, challengeMetaGrid, challengesPage, challengeTabs, chromeParts, CLOUDS_URL, dashboardPage, deployPill, emojiGlyph, emojiHref, emojiList, emojiSection, errorPage, faviconSvg, fmtAgo, channelLeaderboard, awardsGrid, healthPills, historyHref, historyPage, historyPeriodTable, leaderboard, levelBar, LIVE_SCRIPT, loginPage, monthAwardGroups, weekAwardGroups, logsPage, logsParts, medalFor, overviewHref, overviewParts, parseExpand, pickEmoji, settingsPage, themeLayout, toggleExpand, weekTabs, youSection, type ChallengeDetailData, type ChallengesPageData, type EmojiSectionData, type HistoryPageData, type OverviewData, type SettingsPageData } from '../src/web/views.js';
import { pagerHtml, rangeSummary, databaseHref, databaseParts, databasePage, formatDbValue, isSensitiveColumn, wrappedPage, wrappedSlides, yearAwardGroups, type WrappedPageData } from '../src/web/views.js';
import { deltaPercent, historyPeriod, historyPeriods } from '../src/history.js';
import { bucketPoints, challengeDays, cumulativeSeries, dayIndex, intervalsToDaily, progressChartSvg } from '../src/challenges/series.js';

const now = Date.now();

section("emoji usage leaderboard");
{
  const edir = tempDir('bojan-emoji-');
  const edb = new BotDatabase(join(edir, 'emoji.db'));
  const EG = 'guild-emoji';
  const react = (messageId: string, reactorId: string, emojiKey = '🎯'): boolean => edb.recordReaction({ guildId: EG, channelId: 'c1', messageId, authorId: 'author', reactorId, emojiKey, emojiLabel: emojiKey, ts: 1000 });
  react('m1', 'bob');
  react('m2', 'bob');
  react('m3', 'carol');
  react('m4', 'dave');
  react('m4', 'erin');
  const users = edb.topEmojiUsers(EG, '🎯', 10);
  check('topEmojiUsers: count DESC then userId ASC', users.map((u) => `${u.userId}:${u.count}`).join() === 'bob:2,carol:1,dave:1,erin:1', users.map((u) => `${u.userId}:${u.count}`).join());
  check('topEmojiUsers: limit + distinct reactor count', edb.topEmojiUsers(EG, '🎯', 1).length === 1 && edb.topEmojiUsers(EG, '🎯', 1)[0]?.userId === 'bob' && edb.countEmojiUsers(EG, '🎯') === 4);
  check('countEmojiKeys: one emoji so far', edb.countEmojiKeys(EG) === 1);
  react('m5', 'bob', '🔥');
  check('countEmojiKeys: a second emoji counts, the first leaderboard is unchanged', edb.countEmojiKeys(EG) === 2 && edb.topEmojiUsers(EG, '🎯', 10).length === 4);
  edb.close();
  rmSync(edir, { recursive: true, force: true });

  const rows = [
    { emojiKey: 'a', emojiLabel: '👍', count: 12 },
    { emojiKey: 'b', emojiLabel: '<:party:1234>', count: 7 },
  ];
  check('pickEmoji: exact key, stale key -> first, empty -> null', pickEmoji(rows, 'b')?.emojiKey === 'b' && pickEmoji(rows, 'zzz')?.emojiKey === 'a' && pickEmoji([], 'a') === null);
  const glyph = emojiGlyph({ emojiLabel: '<:party:1234>' });
  const anim = emojiGlyph({ emojiLabel: '<a:x:9>' });
  const plain = emojiGlyph({ emojiLabel: '👍 <b>' });
  check('emojiGlyph: custom webp/gif, literal escaped', glyph.includes('cdn.discordapp.com/emojis/1234.webp') && glyph.includes('alt="party"') && anim.includes('emojis/9.gif') && plain === '👍 &lt;b&gt;' && !plain.includes('<b>'));

  const many = Array.from({ length: 12 }, (_, i) => ({ emojiKey: `e${i}`, emojiLabel: '🎯', count: 12 - i }));
  const collapsed = emojiList(many, 'e3', false, 12);
  const expanded = emojiList(many, 'e3', true, 12);
  check('emojiList: collapsed 10 + show all, aria-current on the selected only', (collapsed.match(/<a /g) ?? []).length === 11 && (collapsed.match(/aria-current="page"/g) ?? []).length === 1 && collapsed.includes('Show all 12 emojis') && !collapsed.includes('Show top 10'));
  check('emojiList: expanded shows all 12 + show top 10 with medals', (expanded.match(/<a /g) ?? []).length === 13 && expanded.includes('Show top 10') && expanded.includes('🥇'));
  check('emojiHref: key encoded, all flag, anchor', emojiHref('a b', true) === '/dashboard?emoji=a+b&all=1#h-emoji-users' && emojiHref(null, false) === '/dashboard#h-emoji-users');

  const sectionData: EmojiSectionData = { count: 2, rows, all: false, selected: rows[1]!, users: [{ userId: 'bob', count: 5 }], userCount: 3, members: { bob: { name: 'Bob', avatar: null } }, expanded: false, more: false, link: { week: 'current', expand: [], emoji: null, emojiAll: false } };
  const sectionHtml = emojiSection(sectionData);
  check('emojiSection: usage card, reactor leaderboard and glyph in the heading', sectionHtml.includes('id="h-emojis"') && sectionHtml.includes('id="h-emoji-users"') && sectionHtml.includes('Who uses <img src="https://cdn.discordapp.com/emojis/1234.webp') && sectionHtml.includes('7 uses · 3 members') && sectionHtml.includes('Emoji usage'));
  const emptySectionHtml = emojiSection({ ...sectionData, count: 0, rows: [], selected: null, users: [], userCount: 0 });
  check('emojiSection: empty state without reactions', emptySectionHtml.includes('No reactions tracked yet.') && emptySectionHtml.includes('Who uses it'));
}
section("userRank and dashboard views");
{
  const rdir = tempDir('bojan-rank-');
  const rdb = new BotDatabase(join(rdir, 'rank.db'));
  const T0 = 1_000_000;
  // zed 3, amy 3 (tie -> amy ranks before zed), bob 5, cat 1
  for (let i = 0; i < 5; i++) rdb.recordMessage(G, 'c1', 'bob', T0 + i, `rb${i}`);
  for (let i = 0; i < 3; i++) rdb.recordMessage(G, 'c1', 'zed', T0 + i, `rz${i}`);
  for (let i = 0; i < 3; i++) rdb.recordMessage(G, 'c1', 'amy', T0 + i, `ra${i}`);
  rdb.recordMessage(G, 'c1', 'cat', T0, 'rc0');
  rdb.recordMessage(G, 'c1', 'cat', T0 + 500, 'rc1'); // cat: 2 total, 1 in [T0+100, T0+1000)
  const order = rdb.topUsers(G, 10).map((u) => u.userId);
  const ranks = order.map((u) => rdb.userRank(G, u)?.rank);
  check('userRank: consistent with topUsers order', ranks.join() === '1,2,3,4,5'.split(',').slice(0, order.length).join() && order.join() === 'bob,amy,zed,cat', `${order.join()} -> ${ranks.join()}`);
  check('userRank: tie broken by user_id ASC', rdb.userRank(G, 'amy')?.rank === 2 && rdb.userRank(G, 'zed')?.rank === 3 && rdb.userRank(G, 'zed')?.messages === 3);
  check('userRank: null when no messages', rdb.userRank(G, 'nobody') === null);
  check('userRank: ranged', rdb.userRank(G, 'cat', T0 + 100, T0 + 1000)?.rank === 1 && rdb.userRank(G, 'cat', T0 + 100, T0 + 1000)?.messages === 1 && rdb.userRank(G, 'bob', T0 + 100, T0 + 1000) === null && rdb.userRank(G, 'amy', T0, T0 + 2)?.rank === 1 && rdb.userRank(G, 'bob', T0, T0 + 2)?.rank === 2);
  rdb.close();
  rmSync(rdir, { recursive: true, force: true });

  const rows = [{ userId: 'u1', messages: 10 }, { userId: 'u2', messages: 5 }, { userId: 'u3', messages: 1 }];
  const mem = { u1: { name: 'One <b>', avatar: null }, u2: { name: 'Two', avatar: null }, u9: { name: 'Nine', avatar: null } };
  const inTop = leaderboard(rows, 16, mem, { userId: 'u2', rank: { rank: 2, messages: 5 } });
  check('leaderboard: user in top is highlighted once with badge + aria-current', (inTop.match(/class="top you"/g) ?? []).length === 1 && (inTop.match(/aria-current/g) ?? []).length === 1 && inTop.includes('aria-current="true"') && inTop.includes('>You</span>') && !inTop.includes('extra'));
  const outTop = leaderboard(rows, 100, mem, { userId: 'u9', rank: { rank: 42, messages: 3 } });
  check('leaderboard: user outside top gets extra row with real rank', outTop.includes('you extra') && outTop.includes('<span class="rank">42</span>') && outTop.includes('>Nine<') && outTop.includes('3.0%') && (outTop.match(/<li/g) ?? []).length === 5 && outTop.includes('class="gap"'));
  const noYou = leaderboard(rows, 16, mem, { userId: 'u9', rank: null });
  check('leaderboard: no extra row when user has no messages; no highlight', !noYou.includes('you') && (noYou.match(/<li/g) ?? []).length === 3 && !leaderboard(rows, 16, mem).includes('aria-current'));
  check('leaderboard: names escaped', inTop.includes('One &lt;b&gt;') && !inTop.includes('One <b>'));
  const lvlTop = leaderboard(rows, 16, mem, { userId: 'u9', rank: { rank: 42, messages: 3 } }, { u1: 650, u9: 242_000 });
  check(
    'leaderboard: level tags next to names, including the extra row',
    lvlTop.includes('<span class="nm">One &lt;b&gt;</span><span class="lvl">lvl 3 · 50/400</span>') &&
      lvlTop.includes('<span class="nm">Nine</span><span class="lvl">lvl 69 · 500/7,000</span>') &&
      (lvlTop.match(/class="lvl"/g) ?? []).length === 2,
  );
  check('medalFor: gold/silver/bronze for ranks 1-3, nothing else', medalFor(1) === '🥇' && medalFor(2) === '🥈' && medalFor(3) === '🥉' && medalFor(4) === null && medalFor(0) === null && medalFor(1.5) === null);
  check(
    'leaderboard: medals replace the numbers for the top 3',
    (inTop.match(/class="rank medal"/g) ?? []).length === 3 &&
      inTop.includes('aria-label="Rank 1"') &&
      inTop.includes('aria-hidden="true">🥇</span>') &&
      inTop.includes('aria-label="Rank 3"') &&
      !inTop.includes('<span class="rank">1</span>'),
  );
  const fourth = leaderboard([...rows, { userId: 'u4', messages: 0 }], 16, mem);
  check('leaderboard: rank 4 keeps a plain number', (fourth.match(/class="rank medal"/g) ?? []).length === 3 && fourth.includes('<span class="rank">4</span>'));
  const tabCur = weekTabs('current');
  check(
    'weekTabs: current selected, last is a link',
    tabCur.includes('<span class="tab" aria-current="page">This week</span>') &&
      tabCur.includes('<a class="tab" href="/dashboard?week=last#h-week">Last week</a>') &&
      (tabCur.match(/aria-current/g) ?? []).length === 1,
  );
  const tabLast = weekTabs('last');
  check(
    'weekTabs: last selected flips the highlight',
    tabLast.includes('<span class="tab" aria-current="page">Last week</span>') && tabLast.includes('<a class="tab" href="/dashboard?week=current#h-week">This week</a>'),
  );
  const tabChan = weekTabs('last', 'h-chan-week', 'Channel leaderboard week');
  check(
    'weekTabs: custom hash and label for the channel card',
    tabChan.includes('<a class="tab" href="/dashboard?week=current#h-chan-week">This week</a>') && tabChan.includes('aria-label="Channel leaderboard week"'),
  );
  const chanLb = channelLeaderboard(
    [{ channelId: 'c1', count: 5 }, { channelId: 'c2', count: 3 }, { channelId: 'c3', count: 2 }, { channelId: 'c4', count: 1 }],
    10,
    { c1: 'general', c2: '<b>off topic</b>' },
  );
  check(
    'channelLeaderboard: #name, medals for the top 3, counts, share bars and escaping',
    chanLb.includes('<ol class="chanlb">') &&
      chanLb.includes('#general') &&
      chanLb.includes('<span class="nm">#&lt;b&gt;off topic&lt;/b&gt;</span>') &&
      !chanLb.includes('<b>off topic</b>') &&
      (chanLb.match(/class="rank medal"/g) ?? []).length === 3 &&
      chanLb.includes('<span class="rank">4</span>') &&
      chanLb.includes('<span class="num">5</span>') &&
      chanLb.includes('width:50.0%') &&
      chanLb.includes('>50.0%</span>') &&
      !chanLb.includes('class="av"'),
  );
  check('channelLeaderboard: raw id fallback and empty state', channelLeaderboard([{ channelId: 'c9', count: 1 }], 1, {}).includes('#c9') && channelLeaderboard([], 10, {}, 'Nothing here.').includes('Nothing here.'));
  const emptyYou = youSection(
    { allRank: null, currentWeekRank: null, lastWeekRank: null, xp: null, stats: { userId: 'u9', messages: 0, firstTs: null, lastTs: null }, reactions: { given: 0, received: 0 }, voice: { totalMs: 0, sessions: 0 }, activityMs: 0, topActivities: [], topVoice: [], emojiGiven: [], emojiReceived: [], nowPlaying: [], inVoice: null },
    { total: 10, timezone: 'UTC', channelNames: {}, username: 'Nine' },
  );
  check('youSection: empty state', emptyYou.includes('id="h-you"') && emptyYou.includes('No tracked activity'));
  const youLvl = youSection(
    {
      allRank: { rank: 3, messages: 7 }, currentWeekRank: null, lastWeekRank: null, xp: 242_000,
      stats: { userId: 'u9', messages: 7, firstTs: 1_000, lastTs: 2_000 },
      reactions: { given: 2, received: 1 }, voice: { totalMs: 60_000, sessions: 1 }, activityMs: 0, topActivities: [], topVoice: [], emojiGiven: [], emojiReceived: [], nowPlaying: [], inVoice: null,
    },
    { total: 100, timezone: 'UTC', channelNames: {}, username: 'Nine' },
  );
  check(
    'youSection: level row with level-band coloured rounded progress bar',
    youLvl.includes('<div class="levelrow">') &&
      youLvl.includes('class="levelbadge" viewBox="0 0 52 52" data-shape="circle" data-len="2" role="img" aria-label="Level 69"') &&
      youLvl.includes('--lv-from:#7d5fb8;--lv-to:#4f3a86') &&
      youLvl.includes('<span class="levelcap">Level</span>') &&
      youLvl.includes('500 / 7,000 XP') &&
      youLvl.includes('role="progressbar"') &&
      youLvl.includes('aria-valuenow="500"') &&
      youLvl.includes('aria-valuemax="7000"') &&
      youLvl.includes('<i style="width:7.1%;--lv-from:#7d5fb8;--lv-to:#4f3a86"></i>') &&
      !youLvl.includes('background:#5865f2') &&
      youLvl.indexOf('Level') < youLvl.indexOf('500 / 7,000 XP') &&
      youLvl.indexOf('Activity time') > youLvl.indexOf('Messages, last week') &&
      youLvl.indexOf('Activity time') < youLvl.indexOf('Reactions given') &&
      !youLvl.includes('lvl 69') &&
      !emptyYou.includes('levelrow'),
  );
  check(
    'youSection: adjacent level bands use different bar colours',
    levelBar(totalXpForLevel(9) + 1).includes(`--lv-from:${steamLevelColors(9).from};--lv-to:${steamLevelColors(9).to}`) &&
      levelBar(totalXpForLevel(10) + 1).includes(`--lv-from:${steamLevelColors(10).from};--lv-to:${steamLevelColors(10).to}`) &&
      steamLevelColors(9).from !== steamLevelColors(10).from &&
      !levelBar(totalXpForLevel(10) + 1).includes(`--lv-from:${steamLevelColors(9).from}`),
  );
  const youMax = youSection(
    {
      allRank: null, currentWeekRank: null, lastWeekRank: null, xp: 505_000,
      stats: { userId: 'u9', messages: 7, firstTs: 1_000, lastTs: 2_000 },
      reactions: { given: 0, received: 0 }, voice: { totalMs: 0, sessions: 0 }, activityMs: 0, topActivities: [], topVoice: [], emojiGiven: [], emojiReceived: [], nowPlaying: [], inVoice: null,
    },
    { total: 100, timezone: 'UTC', channelNames: {}, username: 'Nine' },
  );
  check(
    'youSection: 100+ wraps the palette and gets a hex badge with a three-digit layout',
    youMax.includes('class="levelbadge" viewBox="0 0 52 52" data-shape="hex" data-len="3"') &&
      youMax.includes('aria-label="Level 100"') &&
      youMax.includes('--lv-to:#565c66'),
  );
  const youNoXp = youSection(
    {
      allRank: null, currentWeekRank: null, lastWeekRank: null, xp: null,
      stats: { userId: 'u9', messages: 7, firstTs: 1_000, lastTs: 2_000 },
      reactions: { given: 0, received: 0 }, voice: { totalMs: 0, sessions: 0 }, activityMs: 0, topActivities: [], topVoice: [], emojiGiven: [], emojiReceived: [], nowPlaying: [], inVoice: null,
    },
    { total: 100, timezone: 'UTC', channelNames: {}, username: 'Nine' },
  );
  check('youSection: no level row without xp', !youNoXp.includes('levelrow') && !youNoXp.includes('progressbar'));
section("history: completed periods, deltas, page");
  {
    const HN = Date.UTC(2026, 11, 3, 12); // Thursday 3 Dec 2026
    const weeks = historyPeriods('week', 'UTC', Date.UTC(2026, 10, 4), HN); // history starts Wed 4 Nov
    check(
      'historyPeriods weeks: completed only, newest first, partial oldest period',
      weeks.map((p) => p.key).join() === '2026-11-23,2026-11-16,2026-11-09,2026-11-02' &&
        weeks[0]!.label === '23 Nov – 29 Nov 2026' && weeks[0]!.short === '23 Nov' && weeks[3]!.key === '2026-11-02',
      JSON.stringify(weeks),
    );
    const months = historyPeriods('month', 'UTC', Date.UTC(2026, 8, 15), HN);
    check(
      'historyPeriods months: completed only, newest first, partial oldest month',
      months.map((p) => p.key).join() === '2026-11,2026-10,2026-09' && months[0]!.label === 'November 2026' && months[0]!.short.replace(/[’']/g, '') === 'Nov 26',
      JSON.stringify(months),
    );
    check(
      'historyPeriods: empty with no data or when data starts in the current period',
      historyPeriods('week', 'UTC', null, HN).length === 0 &&
        historyPeriods('week', 'UTC', Date.UTC(2026, 11, 1), HN).length === 0 &&
        historyPeriods('month', 'UTC', Date.UTC(2026, 11, 1), HN).length === 0,
    );
    check(
      'historyPeriod: real Monday only, completed only, valid month only',
      historyPeriod('week', 'UTC', '2026-11-23', HN)?.label === '23 Nov – 29 Nov 2026' &&
        historyPeriod('week', 'UTC', '2026-11-24', HN) === null &&
        historyPeriod('week', 'UTC', '2026-13-01', HN) === null &&
        historyPeriod('week', 'UTC', '2026-11-30', HN) === null &&
        historyPeriod('month', 'UTC', '2026-11', HN)?.label === 'November 2026' &&
        historyPeriod('month', 'UTC', '2026-12', HN) === null &&
        historyPeriod('month', 'UTC', '2026-13', HN) === null,
    );
    check('deltaPercent: percent change, null without a baseline', deltaPercent(150, 100) === 50 && deltaPercent(50, 100) === -50 && deltaPercent(1, 0) === null && deltaPercent(0, 0) === null);
    check('historyHref: kind, key and page', historyHref('week') === '/dashboard/history?kind=week' && historyHref('month', '2026-11', 2) === '/dashboard/history?kind=month&key=2026-11&page=2' && historyHref('week', '2026-11-23', 1) === '/dashboard/history?kind=week&key=2026-11-23');

    const selected = historyPeriod('week', 'UTC', '2026-11-23', HN);
    const histData: HistoryPageData = {
      kind: 'week', page: 2, pages: 3, pageSize: 20, total: 41,
      rows: [{ key: '2026-11-23', label: '23 Nov – 29 Nov 2026', messages: 120, members: 6 }],
      selected,
      previous: historyPeriod('week', 'UTC', '2026-11-16', HN),
      next: null,
      current: { messages: 120, members: 6, reactions: 30, voiceMs: 5 * 3_600_000 },
      deltas: { messages: 20, members: null, reactions: -10, voiceMs: 0 },
      busiestDay: { label: 'Sat 28', count: 40 },
      topUsers: [{ userId: 'u<1>', messages: 120 }],
      topChannels: [{ channelId: 'c1', count: 90 }],
      members: { 'u<1>': { name: '<b>evil</b>', avatar: null } },
      channelNames: { c1: 'gen<eral>' },
      days: Array.from({ length: 7 }, (_, i) => ({ label: `D${i}`, count: i * 5 })),
      heatmap: null,
      weekly: {
        week: { start: selected!.start, end: selected!.end, key: selected!.key },
        timeZone: 'UTC', weekTotal: 120, weekReactions: 30, activeMembers: 6, total: 500,
        topMessagers: [], xpByUser: {}, topChannels: [], topGiven: [], topReceived: [], perDay: [],
        crowdPleasers: [{ userId: 'u<1>', messages: 120, received: 30, given: 5, ratio: 2.5 }],
        silentSpectators: [{ userId: 'u<1>', messages: 3, received: 1, given: 9 }],
        photographers: [{ userId: 'u<1>', count: 3 }],
        influencers: [{ userId: 'u<1>', count: 2 }],
        topVoice: [{ userId: 'u<1>', ms: 90 * 60_000 }],
        guildIconUrl: null,
      },
      monthly: null,
      trend: [{ key: '2026-11-23', label: '23 Nov', messages: 120 }],
      timezone: 'UTC',
      user: { username: 'Two', avatar: null },
    };
    const hHtml = historyPage(histData, HN);
    const periodTds = [...historyPeriodTable(histData).matchAll(/<td\b[^>]*>/g)].map((m) => m[0]);
    check(
      'historyPeriodTable: every td has a non-empty data-label for mobile card mode',
      periodTds.length > 0 && periodTds.every((td) => /data-label="[^"]+"/.test(td)) &&
        periodTds.some((td) => td.includes('data-label="Period"')) &&
        periodTds.some((td) => td.includes('data-label="Messages"')) &&
        periodTds.some((td) => td.includes('data-label="Active members"')),
      periodTds.join(' '),
    );
    check(
      'historyPage: nav active, period links, pager and adjacent navigation',
      hHtml.includes('href="/dashboard/history" aria-current="page"') &&
        hHtml.includes('/dashboard/history?kind=week&amp;key=2026-11-23') &&
        hHtml.includes('/dashboard/history?kind=month') &&
        hHtml.includes('Page 2 of 3') && hHtml.includes('page=3') &&
        hHtml.includes('href="/dashboard/history?kind=week&amp;key=2026-11-16">← Older</a>') &&
        hHtml.includes('<span class="pager-btn" aria-disabled="true">Newer →</span>'),
    );
    const railStart = hHtml.indexOf('<aside class="hist-rail">');
    const railEnd = railStart >= 0 ? hHtml.indexOf('</aside>', railStart) : -1;
    const railHtml = railStart >= 0 && railEnd > railStart ? hHtml.slice(railStart, railEnd) : '';
    check(
      'historyPage: hist-layout with a period rail',
      hHtml.includes('<div class="hist-layout">') && hHtml.includes('<div class="hist-detail">') &&
        railHtml.includes('/dashboard/history?kind=week&amp;key=2026-11-23') && railHtml.includes('id="h-periods"'),
    );
    check(
      'historyPage: names and labels escaped, KPIs and bars rendered',
      hHtml.includes('&lt;b&gt;evil&lt;/b&gt;') && !hHtml.includes('<b>evil</b>') && hHtml.includes('gen&lt;eral&gt;') &&
        hHtml.includes('+20.0% vs previous') && hHtml.includes('no previous period') && hHtml.includes('Sat 28') &&
        (hHtml.match(/class="hist-bar"/g) ?? []).length === 8,
    );
    check(
      'historyPage: week detail shows the four awards with escaped names',
      hHtml.includes('Awards · 23 Nov – 29 Nov 2026') && ['🎭 Crowd pleaser', '👀 Silent spectator', '📸 Photographer', '📣 Influencer'].every((t) => hHtml.includes(t)) &&
        hHtml.includes('2.5 per msg') && hHtml.includes('&lt;b&gt;evil&lt;/b&gt;') && !hHtml.includes('<b>evil</b>'),
    );
    const grid = Array.from({ length: 7 }, () => new Array<number>(24).fill(0));
    grid[0]![10] = 5;
    const monthData: NonNullable<HistoryPageData['monthly']> = {
      guildId: 'G', month: { start: Date.UTC(2026, 10, 1), end: Date.UTC(2026, 11, 1), key: '2026-11' }, timeZone: 'UTC',
      monthTotal: 120, monthReactions: 30, activeMembers: 6, voiceMs: 3_600_000, total: 400,
      topMessagers: [], xpByUser: {}, topChannels: [], topGiven: [{ userId: 'u<1>', count: 5 }], topReceived: [], topVoice: [{ userId: 'u<1>', ms: 3_600_000 }], perDay: [], heatmap: grid,
      topMessage: { messageId: 'm1', channelId: 'c1', authorId: 'u<1>', count: 7 },
      crowdPleasers: [], silentSpectators: [], biggestFans: [], nightOwls: [], earlyBirds: [], starters: [], streaks: [], buddies: [], novelists: [], oneWorders: [], typoKings: [], photographers: [], influencers: [], guildIconUrl: null,
    };
    const monthHtml = historyPage(
      {
        ...histData, kind: 'month', page: 1, pages: 1, total: 1, rows: [], selected: historyPeriod('month', 'UTC', '2026-11', HN),
        previous: null, next: null, weekly: null, monthly: monthData, heatmap: grid, days: Array.from({ length: 30 }, (_, i) => ({ label: String(i + 1), count: i })), trend: [],
      },
      HN,
    );
    check(
      'historyPage: month heatmap has 168 cells and the month tab is active',
      (monthHtml.match(/class="hist-cell/g) ?? []).length === 168 &&
        monthHtml.includes('<span class="tab" aria-current="page">Months</span>') &&
        monthHtml.includes('November 2026') && monthHtml.includes('weekday × hour'),
    );
    check(
      'historyPage: month detail shows Message of the month, its jump link and the award heading',
      monthHtml.includes('Awards · November 2026') && monthHtml.includes('Message of the month') &&
        monthHtml.includes('https://discord.com/channels/G/c1/m1') && monthHtml.includes('Busiest day'),
    );

    const weekGroups = weekAwardGroups(histData.weekly!, { 'u<1>': { name: '<b>evil</b>', avatar: null } });
    const weekGrid = awardsGrid(weekGroups);
    check(
      'weekAwardGroups/awardsGrid: four titled groups, formatted values, escaped names',
      weekGroups.length === 4 && weekGroups.every((g) => g.lines.length === 1) && weekGrid.includes('2.5 per msg') &&
        weekGrid.includes('9 reactions') && weekGrid.includes('3 images') && weekGrid.includes('2 links') &&
        weekGrid.includes('&lt;b&gt;evil&lt;/b&gt;') && !weekGrid.includes('<b>evil</b>'),
    );
    const monthGroups = monthAwardGroups(monthData, { 'u<1>': { name: '<b>evil</b>', avatar: null } }, 'G');
    const monthGrid = awardsGrid(monthGroups);
    check(
      'monthAwardGroups/awardsGrid: all award groups, jump link, dash for empty groups',
      monthGroups.length === 14 && monthGrid.includes('https://discord.com/channels/G/c1/m1') && monthGrid.includes('Message of the month') &&
        monthGrid.includes('&lt;b&gt;evil&lt;/b&gt;') && (monthGrid.match(/—/g) ?? []).length >= 13 && !monthGrid.includes('Joke of the month'),
    );
    const jokeGroups = monthAwardGroups({ ...monthData, jokeChannelId: 'c2', jokeMessage: { messageId: 'jm1', channelId: 'c2', authorId: 'u<1>', count: 1 } }, { 'u<1>': { name: '<b>evil</b>', avatar: null } }, 'G', { c2: 'jokes' });
    const jokeGrid = awardsGrid(jokeGroups);
    check(
      'monthAwardGroups/awardsGrid: Joke of the month with channel name, singular count and jump link',
      jokeGroups.length === 15 && jokeGrid.includes('😂 Joke of the month') && jokeGrid.includes('most reactions in #jokes') &&
        jokeGrid.includes('1 reaction') && jokeGrid.includes('https://discord.com/channels/G/c2/jm1'),
    );
    const jokeEmpty = monthAwardGroups({ ...monthData, jokeChannelId: 'c2', jokeMessage: null }, {}, 'G', { c2: 'jokes' });
    check('monthAwardGroups/awardsGrid: Joke group shows a dash when no message', jokeEmpty.length === 15 && awardsGrid(jokeEmpty).includes('most reactions in #jokes') && jokeEmpty[1]!.lines.length === 0);
    check('awardsGrid: an empty group shows a dash', awardsGrid([{ title: 'Empty', subtitle: 'nothing', lines: [] }]).includes('—'));
  }

section("dashboard shell, settings page, favicon, deployment pill");
  const T = 1_800_000_000_000;
  const emptyYouData = { allRank: null, currentWeekRank: null, lastWeekRank: null, xp: null, stats: { userId: 'u2', messages: 0, firstTs: null, lastTs: null }, reactions: { given: 0, received: 0 }, voice: { totalMs: 0, sessions: 0 }, activityMs: 0, topActivities: [], topVoice: [], emojiGiven: [], emojiReceived: [], nowPlaying: [], inVoice: null };
  const ovData: OverviewData = {
    timezone: 'UTC',
    botStatus: { ping: 42, uptimeSec: 3700, guilds: 1, totalMessages: 16, dbBytes: 1024 * 1024, lastWeeklySent: null, embedsConverted: 3, errors24h: 2 },
    deploy: { ok: true, state: 'running', title: 'Ship <it>', startedAt: T - 60_000, finishedAt: null },
    today: 4,
    expand: [],
    week: { selected: 'current', current: { bounds: currentWeekBounds('UTC'), total: 16, rows, more: false }, last: { bounds: lastWeekBounds('UTC'), total: 0, rows: [], more: false } },
    allTime: { total: 16, rows, more: false },
    channelWeek: { current: { bounds: currentWeekBounds('UTC'), total: 16, rows: [{ channelId: 'c1', count: 5 }], more: false }, last: { bounds: lastWeekBounds('UTC'), total: 0, rows: [], more: false } },
    channelAllTime: { total: 16, rows: [{ channelId: 'c1', count: 5 }], more: false },
    reactions: { total: 0 },
    emojis: { count: 0, rows: [], all: false, selected: null, users: [], userCount: 0, members: mem, expanded: false, more: false, link: { week: 'current', expand: [], emoji: null, emojiAll: false } },
    recentEmbeds: [{ id: 1, guildId: G, channelId: 'c1', messageId: 'm', url: 'https://x.test/a?b="c"', provider: 'twitter', ts: T }],
    embedPage: { page: 2, pages: 3, total: 21, pageSize: 10 },
    members: mem,
    channelNames: { c1: 'general' },
    xpByUser: {},
    user: { id: 'u2', username: 'Two', avatar: null },
    you: emptyYouData,
  };
  check('parseExpand: known tokens only, canonical order, deduped', parseExpand('all,junk,week,all').join() === 'week,all' && parseExpand(undefined).length === 0 && parseExpand('').length === 0);
  check('toggleExpand: adds in canonical order, removes the token', toggleExpand([], 'week').join() === 'week' && toggleExpand(['emoji-users'], 'week').join() === 'week,emoji-users' && toggleExpand(['week', 'all'], 'week').join() === 'all');
  check(
    'overviewHref: week only when last, expand list, emoji, all flag and anchor',
    overviewHref({ week: 'last', expand: ['week', 'emoji-users'], emoji: '🎯', emojiAll: true }, 'h-week') === '/dashboard?week=last&expand=week,emoji-users&emoji=%F0%9F%8E%AF&all=1#h-week' &&
      overviewHref({ week: 'current', expand: [], emoji: null, emojiAll: false }, 'h-all') === '/dashboard#h-all',
  );
  const ovMore = overviewParts({ ...ovData, week: { ...ovData.week, current: { ...ovData.week.current, more: true } } }, T);
  check(
    'overviewParts: "Show full list" only on the card that has more rows',
    (ovMore['live-week']!.match(/Show full list/g) ?? []).length === 1 &&
      ovMore['live-week']!.includes('expand=week') &&
      ovMore['live-week']!.includes('#h-week') &&
      !ovMore['live-all']!.includes('Show full list') &&
      !ovMore['live-chan-week']!.includes('Show full list'),
  );
  const manyRows = Array.from({ length: 12 }, (_, i) => ({ userId: `u${i}`, messages: 12 - i }));
  const ovExpanded = overviewParts({ ...ovData, expand: ['week'], week: { ...ovData.week, current: { ...ovData.week.current, rows: manyRows, more: false } } }, T);
  check(
    'overviewParts: expanded week renders every row and collapses to top 10',
    (ovExpanded['live-week']!.match(/<li/g) ?? []).length > 10 &&
      ovExpanded['live-week']!.includes('href="/dashboard#h-week">Show top 10') &&
      !ovExpanded['live-week']!.includes('Show full list'),
  );
  const ovTabs = overviewParts({ ...ovData, expand: ['week', 'all'] }, T);
  check(
    'overviewParts: week tabs keep the week and expanded cards',
    ovTabs['live-week']!.includes('href="/dashboard?week=last&amp;expand=week,all#h-week"') && ovTabs['live-chan-week']!.includes('href="/dashboard?week=last&amp;expand=week,all#h-chan-week"'),
  );
  check('overviewParts: no toggle when nothing is expanded or hidden', !Object.values(overviewParts(ovData, T)).some((html) => html.includes('lbtoggle')));
  const ovHtml = dashboardPage(ovData, T);
  const ovParts = overviewParts(ovData, T);
  check(
    'dashboardPage: shell with skip link, one h1, nav with the active page, favicon + theme-color',
    ovHtml.includes('<a class="skip" href="#main">') &&
      (ovHtml.match(/<h1/g) ?? []).length === 1 &&
      ovHtml.includes('<nav class="nav" aria-label="Main">') &&
      ovHtml.includes('<a href="/dashboard" aria-current="page">') &&
      ovHtml.includes('<a href="/dashboard/settings">') &&
      ovHtml.includes('<a href="/dashboard/requests">') &&
      ovHtml.includes('<a href="/dashboard/logs">') &&
      ovHtml.includes('<link rel="icon" href="/bot-avatar">') &&
      (ovHtml.match(/<meta name="theme-color"/g) ?? []).length === 2 &&
      ovHtml.includes('viewport-fit=cover') &&
      ovHtml.includes('<main class="main" id="main" data-live="overview">') &&
      ovHtml.includes(LIVE_SCRIPT) &&
      ovHtml.includes('<div class="sky" aria-hidden="true"></div>') &&
      ovHtml.includes(`url("${CLOUDS_URL}")`) &&
      ovHtml.includes('image-rendering: pixelated') &&
      ovHtml.includes('<div class="pagehead"><div class="pagehead-top"><h1>Overview</h1><span class="livestat" id="livestat"'),
  );
  check(
    'dashboardPage: nav centring script and responsive nav/pagehead CSS guards',
    ovHtml.includes("n.scrollLeft=Math.max(0,c.offsetLeft-(n.clientWidth-c.offsetWidth)/2)") &&
      ovHtml.includes('overflow-x: auto; scrollbar-width: none; -webkit-overflow-scrolling: touch; scroll-snap-type: x proximity;') &&
      ovHtml.includes('.nav a { flex: 1 0 68px; min-width: 68px;') &&
      ovHtml.includes('white-space: nowrap; scroll-snap-align: center;') &&
      ovHtml.includes('.pagehead-top { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 16px; }') &&
      ovHtml.includes('.pagehead-top h1 { min-width: 0; overflow-wrap: anywhere; }') &&
      ovHtml.includes('.tbl td[colspan] { display: block !important; text-align: left; }') &&
      ovHtml.includes('.tbl td[colspan]::before { display: none; }'),
  );
  check(
    'dashboardPage: every live region holds exactly what overviewParts renders',
    Object.keys(ovParts).sort().join() === 'live-all,live-chan-all,live-chan-week,live-deploy,live-emojis,live-health,live-kpis,live-week,live-you' && Object.entries(ovParts).every(([id, html]) => new RegExp(`id="${id}"[^>]*>`).test(ovHtml) && ovHtml.includes(`>${html}</div>`)),
  );
  check(
    'dashboardPage: Swiss dark/light tokens, flat surfaces and both theme-color metas',
    ovHtml.includes('--bg: #0e0e0e') && ovHtml.includes('--side: #121212') && ovHtml.includes('--card: #161616') &&
      ovHtml.includes('--card-2: #1e1e1e') && ovHtml.includes('--field: #0a0a0a') &&
      ovHtml.includes('--line: rgba(255,255,255,.2)') && ovHtml.includes('--text: #f4f2ec') && ovHtml.includes('--muted: #a09d94') &&
      ovHtml.includes('--accent: #ff4438') && ovHtml.includes('--accent-solid: #d9231f') && ovHtml.includes('--link: #ff6b60') &&
      ovHtml.includes('--wrap-w: 1400px') &&
      ovHtml.includes('--bg: #f2f0ea') && ovHtml.includes('--card: #fff') && ovHtml.includes('--text: #111') &&
      ovHtml.includes('--accent: #d9231f') && ovHtml.includes('--line: rgba(0,0,0,.2)') &&
      ovHtml.includes("'Helvetica Neue', Helvetica, Arial, sans-serif") &&
      ovHtml.includes('text-transform: uppercase') && ovHtml.includes('font-variant-numeric: tabular-nums') &&
      !ovHtml.slice(0, ovHtml.indexOf('neo-brutalism overrides')).includes('box-shadow: 0') && !ovHtml.includes('border-radius: 14px') && !ovHtml.includes('border-radius: 999px') &&
      ovHtml.includes('<meta name="theme-color" content="#0e0e0e" media="(prefers-color-scheme: dark)">') &&
      ovHtml.includes('<meta name="theme-color" content="#f2f0ea" media="(prefers-color-scheme: light)">') &&
      faviconSvg().includes('fill="#d9231f"'),
  );
  check(
    'dashboardPage: default auto theme, neo-brutalism tokens and card shadow hook',
    ovHtml.includes('<html lang="en" data-theme="auto">') &&
      ovHtml.includes(':root[data-theme="neo"]') && ovHtml.includes(':root[data-theme="light"]') &&
      ovHtml.includes('--shadow: 5px 5px 0 #000') && ovHtml.includes('--sky-dots: 0') &&
      ovHtml.includes('.card { --pad: 20px; background: var(--card); border: 1px solid var(--line); border-radius: 0; padding: var(--pad); min-width: 0; box-shadow: var(--shadow); }') &&
      dashboardPage({ ...ovData, theme: 'neo' }, T).includes('<html lang="en" data-theme="neo">'),
  );
  check(
    'dashboardPage: claymorphism tokens, overrides and theme attribute',
    ovHtml.includes(':root[data-theme="clay"]') &&
      ovHtml.includes('--bg: #e8e3f5') && ovHtml.includes('--card: #ece7f8') &&
      ovHtml.includes('--text: #2c2840') && ovHtml.includes('--accent: #8b5cf6') &&
      ovHtml.includes('--accent-solid: #7c3aed') && ovHtml.includes('--radius: 22px') &&
      ovHtml.includes('/* ---- claymorphism overrides ---- */') &&
      ovHtml.includes(':root[data-theme="clay"] .card,') &&
      ovHtml.includes(':root[data-theme="clay"] .nav a[aria-current=page],') &&
      ovHtml.includes(':root[data-theme="clay"] .chrome {') &&
      dashboardPage({ ...ovData, theme: 'clay' }, T).includes('<html lang="en" data-theme="clay">'),
  );
  check(
    'dashboardPage: glassmorphism tokens, overrides and per-theme layout',
    ovHtml.includes(':root[data-theme="glass"]') &&
      ovHtml.includes('--card: rgba(255,255,255,.09)') && ovHtml.includes('--accent: #7c9cff') &&
      ovHtml.includes('--radius: 18px') && ovHtml.includes('--sky-dots: .5') &&
      ovHtml.includes('/* ---- glassmorphism overrides ---- */') &&
      ovHtml.includes(':root[data-theme="glass"] .card,') &&
      ovHtml.includes(':root[data-theme="glass"] .chrome {') &&
      ovHtml.includes(':root[data-theme="glass"] .nav a[aria-current=page],') &&
      ovHtml.includes('backdrop-filter: blur(16px) saturate(140%)') &&
      ovHtml.includes('body[data-layout="floating"] .chrome') &&
      ovHtml.includes('<body data-layout="sidebar">') &&
      !ovHtml.includes('<body data-layout="floating">') &&
      themeLayout('glass') === 'floating' && themeLayout('clay') === 'sidebar' && themeLayout('auto') === 'sidebar' &&
      dashboardPage({ ...ovData, theme: 'glass' }, T).includes('<body data-layout="floating">'),
  );
  check(
    'dashboardPage: grid12 with every live region as a direct child',
    ovHtml.includes('<div class="grid12">') &&
      ovHtml.includes('<div class="live kpis s12" id="live-kpis">') &&
      ovHtml.includes('<div class="live s8" id="live-you">') &&
      ovHtml.includes('<div class="live s4" id="live-week">') &&
      ovHtml.includes('<div class="live s4" id="live-all">') &&
      ovHtml.includes('<div class="live s4" id="live-chan-week">') &&
      ovHtml.includes('<div class="live s4" id="live-chan-all">') &&
      ovHtml.includes('<div class="live s12" id="live-emojis">') &&
      ovHtml.includes('<section class="card s12" aria-labelledby="h-embeds">') &&
      !ovHtml.includes('<div class="cols"><div class="live'),
  );
  check(
    'dashboardPage: desktop shell wraps wider, no old purple hexes',
    ovHtml.includes('--wrap-w: 1400px') && ovHtml.includes('.wrap { max-width: var(--wrap-w);') &&
      ovHtml.includes('.hero-in { position: relative; width: 100%; max-width: var(--wrap-w);') &&
      ovHtml.includes('.secnav { position: sticky; top: 10px; z-index: 30; max-width: var(--wrap-w);') &&
      ovHtml.includes('@media (min-width: 900px)') && ovHtml.includes('min-height: 140px') &&
      ovHtml.includes('padding: 34px 24px 16px') && ovHtml.includes('padding: 16px 22px 18px') &&
      ovHtml.includes('.grid12 { display: grid; grid-template-columns: repeat(12, minmax(0, 1fr)); gap: 20px; align-items: start; }') &&
      ovHtml.includes('.challenge-tabs { flex-direction: column; align-items: stretch; border-radius: 0; }') &&
      ovHtml.includes('.challenge-tabs .tab { border-radius: 0; justify-content: flex-start; }') &&
      ovHtml.includes('minmax(240px, 1fr)') &&
      !/6d4ad8|a78bfa|24164a/i.test(ovHtml),
  );
  check(
    'dashboardPage: no duplicate Reactions panel, emoji usage stays',
    !ovHtml.includes('live-react') && !ovHtml.includes('id="h-react"') && ovHtml.includes('id="h-emojis"') && ovHtml.includes('id="h-emoji-users"'),
  );
  check(
    'dashboardPage: no settings forms; embed table with data-labels, escaped url and pager links',
    !ovHtml.includes('<form') &&
      !ovHtml.includes('name="weeklyEnabled"') &&
      ovHtml.includes('<td class="url" data-label="URL"><a href="https://x.test/a?b=&quot;c&quot;"') &&
      ovHtml.includes('href="/dashboard#h-embeds"') &&
      ovHtml.includes('href="/dashboard?embedsPage=3#h-embeds"') &&
      ovHtml.includes('#general'),
  );
  const health = healthPills(ovData.botStatus, ovData.deploy, T);
  check(
    'healthPills: online, deployment, errors link, uptime, db size, weekly',
    health.includes('Online · 42 ms') && health.includes('Deploying') && health.includes('<a class="pill err" href="/dashboard/logs?level=error">') && health.includes('2 errors in 24h') && health.includes('Up 1h 1m') && health.includes('Database 1.00 MB') && health.includes('last sent never') &&
      healthPills({ ...ovData.botStatus, ping: -1, errors24h: 0 }, null, T).includes('Connecting…') && !healthPills({ ...ovData.botStatus, errors24h: 0 }, null, T).includes('pill err'),
  );
  check('fmtAgo: just now / minutes / hours / days', fmtAgo(T - 5_000, T) === 'just now' && fmtAgo(T - 5 * 60_000, T) === '5 min ago' && fmtAgo(T - 3 * 3_600_000, T) === '3 h ago' && fmtAgo(T - 49 * 3_600_000, T) === '2 d ago' && fmtAgo(T + 5_000, T) === 'just now');
  const pillRun = deployPill({ ok: true, state: 'running', title: 'Ship <it>', startedAt: T - 60_000, finishedAt: null }, T);
  const pillDone = deployPill({ ok: true, state: 'done', title: 'v2', startedAt: T - 600_000, finishedAt: T - 300_000 }, T);
  const pillErr = deployPill({ ok: true, state: 'error', title: null, startedAt: null, finishedAt: null }, T);
  const pillDown = deployPill({ ok: false, error: 'HTTP 500' }, T);
  check('deployPill: running is amber + pulsing, title escaped, full text in the title attr', pillRun.includes('class="pill warn"') && pillRun.includes('dot pulse') && pillRun.includes('title="Deploying · Ship &lt;it&gt;"') && pillRun.includes('<span class="trunc">Ship &lt;it&gt;</span>') && !pillRun.includes('<it>'));
  check('deployPill: done is green with a relative time', pillDone.includes('class="pill ok"') && pillDone.includes('Deployed 5 min ago') && pillDone.includes('>v2</span>') && !pillDone.includes('pulse'));
  check('deployPill: error is red, unreachable is muted, unconfigured is hidden', pillErr.includes('class="pill err"') && pillErr.includes('Deploy failed') && pillDown.includes('class="pill off"') && pillDown.includes('Deploy status unavailable') && !pillDown.includes('HTTP 500') && deployPill(null, T) === '' && deployPill(undefined, T) === '');
  check('deployPill: unknown state reads as unavailable; compact drops the title', deployPill({ ok: true, state: 'unknown', title: 'x', startedAt: null, finishedAt: null }, T).includes('Deploy status unavailable') && !deployPill({ ok: true, state: 'running', title: 'Ship', startedAt: null, finishedAt: null }, T, true).includes('class="trunc"'));
  check('chromeParts: deploy chip only when configured', Object.keys(chromeParts(null, T)).length === 0 && chromeParts({ ok: false, error: 'x' }, T)['live-deploy']!.includes('Deploy status unavailable') && !dashboardPage({ ...ovData, deploy: null }, T).includes('id="live-deploy"'));

  const setData: SettingsPageData = {
    settings: { guildId: G, statsChannelId: 'c2', weeklyEnabled: true, weeklyDay: 3, weeklyHour: 18, timezone: 'Europe/Ljubljana', embedChannels: ['c1'], levelingEnabled: false, levelupChannelId: null, monthlyEnabled: true, yearlyEnabled: true, jokeChannelId: null, challengeChannelId: 'c1', challengeNudgeEnabled: false, challengeNudgeIdleHours: 12, challengeNudgeRepeatHours: 3, challengeNudgeText: '', lockInMinutes: 30, theme: 'auto' },
    challengeChannels: [{ id: 'c1', name: 'general' }, { id: 'c2', name: 'challenges' }],
    channels: [{ id: 'c1', name: 'general' }, { id: 'c2', name: 'bots <b>' }],
    user: { username: 'Two', avatar: null },
    deploy: null,
    saved: true,
    weeklyFlash: null,
    monthlyFlash: null,
    yearlyFlash: null,
    free: { settings: { guildId: G, channelId: 'c1', pingRoleId: 'r1', stores: ['steam'], includeDlc: false, includeBeta: true, includeMobile: false }, roles: [{ id: 'r1', name: 'Gamers' }], webhookEnabled: false, postedCount: 3, flash: null },
    color: { channelId: 'c2', roles: [{ id: 'r1', name: 'Gamers' }, { id: 'cr1', name: 'Red <x>' }], selected: ['cr1'], posted: 1, canManage: true, flash: null },
    builder: {
      settings: { enabled: true, model: 'opencode-go/m"1', chatEnabled: false, chatModel: 'opencode-go/c', chatLanguages: ['Slovenian', 'English'], maxParallelBuilds: 2, limitThreshold: 90, chatSteps: 25, planSteps: 50, buildSteps: 0 },
      passwordSet: true,
      agent: { reachable: true, version: '2.4.1', error: null, limits: { rolling: { percent: 12.4, limited: false, resetsAt: T }, weekly: { percent: 80, limited: false, resetsAt: T }, monthly: { percent: 97, limited: true, resetsAt: T } } },
      flash: null,
    },
  };
  const setHtmlV = settingsPage(setData, T);
  const formOf = (action: string): string => setHtmlV.slice(setHtmlV.indexOf(`action="${action}"`), setHtmlV.indexOf('</form>', setHtmlV.indexOf(`action="${action}"`)));
  const general = formOf('/settings');
  const freeForm = formOf('/free-settings');
  const aiForm = formOf('/builder-settings');
  check(
    'settingsPage: general form keeps every field name and value',
    general.includes('name="weeklyEnabled" value="1" checked') &&
      general.includes('<select id="statsChannel" name="statsChannel"') &&
      general.includes('<option value="c2" selected>#bots &lt;b&gt;</option>') &&
      general.includes('name="weeklyDay"') && general.includes('<option value="3" selected>Wednesday</option>') &&
      general.includes('name="weeklyHour"') && general.includes('<option value="18" selected>18:00</option>') &&
      general.includes('name="timezone" value="Europe/Ljubljana"') &&
      general.includes('<input type="checkbox" name="embedChannels" value="c1" checked><span>#general</span>') &&
      general.includes('<input type="checkbox" name="embedChannels" value="c2"><span>#bots &lt;b&gt;</span>') &&
      general.includes('name="levelingEnabled" value="1">') &&
      general.includes('<select id="levelupChannel" name="levelupChannel"') && general.includes('<option value="">— silent —</option>') &&
      general.includes('<select id="challengeChannel" name="challengeChannel"') && general.includes('<option value="c1" selected>#general</option>') &&
      general.includes('name="challengeNudgeEnabled" value="1">') && !general.includes('name="challengeNudgeEnabled" value="1" checked') &&
      general.includes('<input type="number" id="challengeNudgeIdleHours" name="challengeNudgeIdleHours" min="1" max="168" step="1" inputmode="numeric" value="12"') &&
      general.includes('<input type="number" id="challengeNudgeRepeatHours" name="challengeNudgeRepeatHours" min="1" max="24" step="1" inputmode="numeric" value="3"') &&
      general.includes('name="challengeNudgeText" value="Hey {user}, {challenge} called.') && general.includes('Empty uses the default text.') &&
      (general.match(/type="submit"/g) ?? []).length === 4 &&
      general.includes('form="send-now-form"') && general.includes('confirm(') &&
      setHtmlV.includes('<form id="send-now-form" method="post" action="/weekly/send-now"></form>') &&
      general.includes('name="monthlyEnabled" value="1" checked') && general.includes('Send monthly recap automatically') &&
      general.includes('name="yearlyEnabled" value="1" checked') && general.includes('Send yearly recap automatically') &&
      general.includes('Posted on 1 January at 00:01 (server timezone) to the same channel.') &&
      general.includes('<select id="jokeChannel" name="jokeChannel"') && general.includes('<option value="">— off —</option>') && general.includes('Joke of the month award') &&
      general.includes('Weekly &amp; monthly stats') &&
      general.includes('form="monthly-send-now-form"') && general.includes('Send monthly recap now') &&
      setHtmlV.includes('<form id="monthly-send-now-form" method="post" action="/monthly/send-now"></form>') &&
      general.includes('form="yearly-send-now-form"') && general.includes('Send yearly recap now') &&
      setHtmlV.includes('<form id="yearly-send-now-form" method="post" action="/yearly/send-now"></form>') &&
      !formOf('/settings').includes('<form id="monthly-send-now-form"') &&
      !formOf('/settings').includes('<form id="yearly-send-now-form"') &&
      !settingsPage({ ...setData, settings: { ...setData.settings, monthlyEnabled: false } }, T).includes('name="monthlyEnabled" value="1" checked') &&
      !settingsPage({ ...setData, settings: { ...setData.settings, yearlyEnabled: false } }, T).includes('name="yearlyEnabled" value="1" checked') &&
      settingsPage({ ...setData, monthlyFlash: { kind: 'sent' } }, T).includes('Monthly recap sent.') &&
      settingsPage({ ...setData, monthlyFlash: { kind: 'error', reason: 'x <b>' } }, T).includes("Couldn't send monthly recap: x &lt;b&gt;") &&
      settingsPage({ ...setData, yearlyFlash: { kind: 'sent' } }, T).includes('Yearly recap sent.') &&
      settingsPage({ ...setData, yearlyFlash: { kind: 'error', reason: 'y <b>' } }, T).includes("Couldn't send yearly recap: y &lt;b&gt;") &&
      !general.includes('name="stores"') && !general.includes('name="chatModel"'),
  );
  check(
    'settingsPage: weekly, embeds, leveling, challenge posts, moderation and appearance are separate cards inside the one general form',
    ['id="weekly"', 'id="embeds"', 'id="leveling"', 'id="challenge-posting"', 'id="moderation"', 'id="appearance"'].every((id) => general.includes(`<section class="card" ${id}`)) && (general.match(/<section class="card"/g) ?? []).length === 6,
  );
  const neoSettings = settingsPage({ ...setData, theme: 'neo' as const, settings: { ...setData.settings, theme: 'neo' as const } }, T);
  const claySettings = settingsPage({ ...setData, theme: 'clay' as const, settings: { ...setData.settings, theme: 'clay' as const } }, T);
  const glassSettings = settingsPage({ ...setData, theme: 'glass' as const, settings: { ...setData.settings, theme: 'glass' as const } }, T);
  check(
    'settingsPage: appearance card has the theme select, all six options and the saved choice',
    general.includes('<select id="theme" name="theme"') && general.includes('<label for="theme">Theme</label>') &&
      ['auto', 'dark', 'light', 'neo', 'clay', 'glass'].every((t) => general.includes(`<option value="${t}"`)) &&
      ['Follow system', 'Dark', 'Light', 'Neo-brutalism', 'Claymorphism', 'Glassmorphism'].every((label) => general.includes(label)) &&
      general.includes('<option value="auto" selected>Follow system</option>') &&
      neoSettings.includes('<option value="neo" selected>Neo-brutalism</option>') &&
      claySettings.includes('<option value="clay" selected>Claymorphism</option>') &&
      glassSettings.includes('<option value="glass" selected>Glassmorphism</option>') &&
      claySettings.includes('<html lang="en" data-theme="clay">') &&
      glassSettings.includes('<html lang="en" data-theme="glass">') &&
      glassSettings.includes('<body data-layout="floating">') &&
      neoSettings.includes('<html lang="en" data-theme="neo">') &&
      setHtmlV.includes('<html lang="en" data-theme="auto">') &&
      setHtmlV.includes('<a href="#appearance">Appearance</a>') && setHtmlV.includes(' id="appearance"'),
  );
  check(
    'settingsPage: free games form keeps its field names',
    freeForm.includes('<select id="freeChannel" name="channel"') && freeForm.includes('<option value="c1" selected>#general</option>') &&
      freeForm.includes('<select id="freeRole" name="pingRole"') && freeForm.includes('<option value="r1" selected>@Gamers</option>') &&
      ALL_STORES.every((st) => freeForm.includes(`name="stores" value="${st}"`)) && freeForm.includes('name="stores" value="steam" checked') && !freeForm.includes('name="stores" value="epic" checked') &&
      freeForm.includes('name="includeDlc" value="1">') && freeForm.includes('name="includeBeta" value="1" checked>') && freeForm.includes('name="includeMobile" value="1">') &&
      (freeForm.match(/type="submit"/g) ?? []).length === 1 && setHtmlV.includes('FreeStuff webhook disabled (set FREESTUFF_PUBLIC_KEY)') && setHtmlV.includes('3 recorded as announced'),
  );
  const colorForm = formOf('/color-settings');
  check(
    'settingsPage: name colour form keeps channel and role chips, status sits above it',
    colorForm.includes('<select id="colorChannel" name="channel"') && colorForm.includes('<option value="c2" selected>#bots &lt;b&gt;</option>') &&
      colorForm.includes('name="colorRoles" value="cr1" checked><span>@Red &lt;x&gt;</span>') && colorForm.includes('name="colorRoles" value="r1"><span>@Gamers</span>') &&
      setHtmlV.includes('Manage Roles granted') && setHtmlV.includes('1 of 1 messages posted') && !colorForm.includes('@Red <x>'),
  );
  check(
    'settingsPage: AI assistant form keeps its field names, escapes values, shows limit meters',
    aiForm.includes('name="chatEnabled" value="1">') && aiForm.includes('name="enabled" value="1" checked>') &&
      aiForm.includes('name="chatModel" value="opencode-go/c"') &&
      aiForm.includes('name="chatLanguages" value="Slovenian, English"') && aiForm.includes('name="model" value="opencode-go/m&quot;1"') &&
      aiForm.includes('<input type="number" id="maxParallelBuilds" name="maxParallelBuilds" min="1" max="5" step="1"') && aiForm.includes('value="2"') &&
      aiForm.includes('<input type="number" id="limitThreshold" name="limitThreshold" min="50" max="100" step="1"') && aiForm.includes('value="90"') &&
      aiForm.includes('<input type="number" id="chatSteps" name="chatSteps" min="0" max="1000" step="1" inputmode="numeric" value="25"') &&
      aiForm.includes('id="planSteps" name="planSteps" min="0" max="1000" step="1" inputmode="numeric" value="50"') && aiForm.includes('id="buildSteps" name="buildSteps" min="0" max="1000" step="1" inputmode="numeric" value="0"') &&
      (aiForm.match(/class="meter"/g) ?? []).length === 3 && aiForm.includes('97% (limited)') && aiForm.includes('style="width:12%"') && aiForm.includes('left:90%') &&
      setHtmlV.includes('Agent server reachable (v2.4.1)') && setHtmlV.includes('OPENCODE_PASSWORD set'),
  );
  check(
    'settingsPage: section nav, labels tied to inputs, flash, no live polling without Dokploy',
    setHtmlV.includes('<nav class="secnav" aria-label="Settings sections">') &&
      ['weekly', 'embeds', 'leveling', 'challenge-posting', 'colors', 'free', 'builder'].every((id) => setHtmlV.includes(`<a href="#${id}">`) && setHtmlV.includes(` id="${id}"`)) &&
      ['statsChannel', 'timezone', 'levelupChannel', 'challengeChannel', 'challengeNudgeIdleHours', 'challengeNudgeRepeatHours', 'challengeNudgeText', 'freeChannel', 'freeRole', 'chatModel', 'chatLanguages', 'chatSteps', 'builderModel', 'maxParallelBuilds', 'limitThreshold', 'planSteps', 'buildSteps'].every((id) => setHtmlV.includes(`<label for="${id}">`) && setHtmlV.includes(` id="${id}"`)) &&
      setHtmlV.includes('<div class="flash" role="status">Settings saved.</div>') && setHtmlV.includes("searchParams.delete('saved')") &&
      setHtmlV.includes('<a href="/dashboard/settings" aria-current="page">') && (setHtmlV.match(/<h1/g) ?? []).length === 1 &&
      !setHtmlV.includes('data-live=') && !setHtmlV.includes(LIVE_SCRIPT) && !setHtmlV.includes('id="livestat"'),
  );
  const setDeploy = settingsPage({ ...setData, saved: false, deploy: { ok: true, state: 'done', title: 'v2', startedAt: T - 120_000, finishedAt: T - 60_000 }, builder: { ...setData.builder, flash: { kind: 'error', reason: 'bad <model>' } } }, T);
  check('settingsPage: with Dokploy only the deployment chip is live; builder error flash is escaped', setDeploy.includes('data-live="settings"') && setDeploy.includes('id="live-deploy"') && !setDeploy.includes('id="livestat"') && setDeploy.includes('Deployed 1 min ago') && setDeploy.includes('<div class="flash" role="alert">bad &lt;model&gt;</div>') && !setDeploy.includes('Settings saved.'));
  const bsec = builderSection({ builder: { ...setData.builder, passwordSet: false, agent: null }, settings: setData.settings });
  check('builderSection: standalone card with its own form; no meters without limits', bsec.startsWith('<section class="card" id="builder"') && bsec.includes('action="/builder-settings"') && bsec.includes('OPENCODE_PASSWORD not set') && bsec.includes('Agent server not checked') && !bsec.includes('class="meter"'));

  const chData: ChallengesPageData = {
    wizard: { step: 1, draft: { name: 'Skelce <x>', description: 'Do konca leta.', metric: 'messages', activityName: '', label: '', target: 500, aggregation: 'sum', startDate: '', endDate: '2026-12-31', rewardRoleId: 'r1' }, errors: [] },
    list: [
      { challenge: { id: 7, guildId: G, name: 'Skelce <x>', description: 'Do konca leta.', metric: 'messages', activityName: null, label: null, target: 500, startsAt: T - 1000, endsAt: T + 86_400_000, channelId: 'c1', messageId: 'm', threadId: null, rewardRoleId: null, status: 'active', createdBy: 'a', createdAt: T, endedAt: null }, status: 'active', joined: 2 },
      { challenge: { id: 8, guildId: G, name: 'Future', description: '', metric: 'voice', activityName: null, label: null, target: 60, startsAt: T + 86_400_000, endsAt: T + 2 * 86_400_000, channelId: 'c1', messageId: 'm2', threadId: null, rewardRoleId: null, status: 'upcoming', createdBy: 'a', createdAt: T, endedAt: null }, status: 'upcoming', joined: 0 },
    ],
    counts: { all: 12, upcoming: 3, active: 8, ended: 1 },
    status: 'all',
    sort: 'newest',
    page: 1,
    pages: 2,
    pageSize: 10,
    total: 12,
    channels: [{ id: 'c1', name: 'general' }],
    roles: [{ id: 'r1', name: 'Gamers' }],
    activityNames: ['Counter-Strike 2'],
    challengeChannelId: 'c1',
    canManageRoles: true,
    timezone: 'Europe/Ljubljana',
    flash: null,
    user: { username: 'Two', avatar: null },
    deploy: null,
  };
  const chPage = challengesPage(chData, T);
  check(
    'challengesPage: nav active, status filters with counts, wizard details, escaped list links and pager',
    chPage.includes('<a href="/dashboard/challenges" aria-current="page">') &&
      chPage.includes('aria-label="Challenge status"') && chPage.includes('<span class="tab" aria-current="page">All <span class="muted">12</span></span>') &&
      chPage.includes('href="/dashboard/challenges?status=upcoming"') && chPage.includes('Upcoming <span class="muted">3</span>') &&
      chPage.includes('aria-label="Sort challenges"') && chPage.includes('href="/dashboard/challenges?sort=ending"') && chPage.includes('Completed <span class="muted">1</span>') &&
      chPage.includes('id="challenge-new"') && !chPage.includes('id="challenge-new" open') && chPage.includes('<input type="hidden" name="step" value="1">') &&
      ['challengeName', 'challengeDescription', 'challengeMetric', 'challengeActivity', 'challengeLabel'].every((id) => chPage.includes(`id="${id}"`)) && chPage.includes('Goal type') && chPage.includes('name="label"') && chPage.includes('Goal name') &&
      chPage.includes('href="/dashboard/challenges/7"') && chPage.includes('data-href="/dashboard/challenges/7"') && chPage.includes('class="row-link"') &&
      chPage.includes('<table>') && chPage.includes('<th scope="col">Challenge</th>') && chPage.includes('<th scope="col">Goal</th>') && chPage.includes('<th scope="col" class="r">Joined</th>') &&
      chPage.includes('Skelce &lt;x&gt;') && !chPage.includes('Details, schedule, review') && !chPage.includes('Skelce <x>') &&
      chPage.includes('class="pager"') && chPage.includes('Page 1 of 2') && chPage.includes('Next') && chPage.includes('Manage Roles granted'),
  );
  const tbStart = chPage.indexOf('<div class="toolbar">');
  const tbEnd = tbStart >= 0 ? chPage.indexOf('<div class="tbl">', tbStart) : -1;
  const tbHtml = tbStart >= 0 && tbEnd > tbStart ? chPage.slice(tbStart, tbEnd) : '';
  check(
    'challengesPage: one toolbar combines filters, sort and the new-challenge trigger',
    tbStart >= 0 && tbHtml.includes('aria-label="Challenge status"') && tbHtml.includes('aria-label="Sort challenges"') &&
      tbHtml.includes('id="challenge-new"') && chPage.includes('<div class="cols">') && !chPage.includes('<div class="filters">'),
  );
  const chStep2 = challengesPage({ ...chData, wizard: { step: 2, draft: chData.wizard.draft, errors: [] } }, T);
  check(
    'challengesPage: step 2 opens the wizard and carries step 1 as hidden inputs',
    chStep2.includes('id="challenge-new" open') && chStep2.includes('<input type="hidden" name="step" value="2">') &&
      chStep2.includes('<input type="hidden" name="name" value="Skelce &lt;x&gt;">') && chStep2.includes('name="metric" value="messages"') &&
      chStep2.includes('id="challengeTarget"') && chStep2.includes('id="challengeStart"') && chStep2.includes('id="challengeEnd"') && !chStep2.includes('name="challengeChannel"') && !chStep2.includes('name="channelId"') && chStep2.includes('Posted in the challenge channel from Settings.') && chStep2.includes('Step 2 of 3') &&
      chStep2.includes('Target (optional)') && chStep2.includes('name="nav" value="back"') && chStep2.includes('formnovalidate'),
  );
  check(
    'challengesPage: wizard scoring select, hidden field and step 3 marker',
    chPage.includes('id="challengeAggregation"') && chPage.includes('<option value="sum" selected>Total</option>') && chPage.includes('<option value="max">Personal best</option>') &&
      chStep2.includes('<input type="hidden" name="aggregation" value="sum">') &&
      challengesPage({ ...chData, wizard: { step: 3, draft: { ...chData.wizard.draft, aggregation: 'max' }, errors: [] } }, T).includes('· <b>personal best</b>'),
  );
  const chStep3 = challengesPage({ ...chData, wizard: { step: 3, draft: chData.wizard.draft, errors: ['Bad <thing>'] } }, T);
  check(
    'challengesPage: step 3 summary, escaped errors, Create submit',
    chStep3.includes('id="challenge-new" open') && chStep3.includes('<input type="hidden" name="step" value="3">') && chStep3.includes('<input type="hidden" name="target" value="500">') &&
      chStep3.includes('Create challenge') && chStep3.includes('Bad &lt;thing&gt;') && !chStep3.includes('Bad <thing>') && chStep3.includes('name="nav" value="back"') && chStep3.includes('target <b>500</b>') &&
      chStep3.includes('· #general'),
  );
  const chStep3NoTarget = challengesPage({ ...chData, wizard: { step: 3, draft: { ...chData.wizard.draft, metric: 'custom', label: 'Squats', target: 0 }, errors: [] } }, T);
  check(
    'challengesPage: targetless custom goal summary shows the label and no target',
    chStep3NoTarget.includes('Squats · <b>no target</b>') && chStep3NoTarget.includes('<input type="hidden" name="target" value="0">'),
  );

  const serDay = 86_400_000;
  const serStart = Date.UTC(2027, 0, 5);
  const serD0 = dayIndex(serStart);
  check(
    'challengeDays: clips at now, includes the whole end day once ended, empty before the start',
    JSON.stringify(challengeDays(serStart, serStart + 3 * serDay, serStart + serDay + 3_600_000)) === JSON.stringify([serD0, serD0 + 1]) &&
      challengeDays(serStart, serStart + 3 * serDay, serStart - 1).length === 0 &&
      JSON.stringify(challengeDays(serStart, serStart + 3 * serDay, serStart + 10 * serDay)) === JSON.stringify([serD0, serD0 + 1, serD0 + 2]),
  );
  const serPoints = [
    { userId: 'u1', ts: serStart + 1, value: 5 },
    { userId: 'u1', ts: serStart + 2, value: 7 },
    { userId: 'u1', ts: serStart + serDay + 1, value: 2 },
    { userId: 'u2', ts: serStart, value: 4 },
  ];
  const serSum = bucketPoints(serPoints, 'sum');
  const serMax = bucketPoints(serPoints, 'max');
  check('bucketPoints: sums every set per user and UTC day, or keeps the best one', serSum.u1?.[serD0] === 12 && serSum.u1?.[serD0 + 1] === 2 && serSum.u2?.[serD0] === 4 && serMax.u1?.[serD0] === 7 && serMax.u1?.[serD0 + 1] === 2);
  const serSplit = intervalsToDaily(
    [
      { userId: 'u1', start: serStart + 20 * 3_600_000, end: serStart + 26 * 3_600_000 },
      { userId: 'u2', start: serStart - 5 * 3_600_000, end: serStart + 3_600_000 },
    ],
    serStart,
    serStart + 2 * serDay,
  );
  check('intervalsToDaily: splits sessions at UTC midnights and clips them to the window', serSplit.u1?.[serD0] === 4 * 3_600_000 && serSplit.u1?.[serD0 + 1] === 2 * 3_600_000 && serSplit.u2?.[serD0] === 3_600_000);
  const serCum = cumulativeSeries(serSum, [serD0, serD0 + 1, serD0 + 2], 'sum');
  const serCumMax = cumulativeSeries(serMax, [serD0, serD0 + 1, serD0 + 2], 'max');
  check(
    'cumulativeSeries: running totals aligned to the challenge days',
    JSON.stringify(serCum.u1) === JSON.stringify([12, 14, 14]) && JSON.stringify(serCum.u2) === JSON.stringify([4, 4, 4]) &&
      JSON.stringify(serCumMax.u1) === JSON.stringify([7, 7, 7]) && Object.keys(serCum).length === 2,
  );
  const serSvg = progressChartSvg([0, 5, 12], { title: 'Ana <x>', target: 10, startLabel: '1 <Dec>', endLabel: '3 Dec', format: (v) => String(v) });
  check(
    'progressChartSvg: area, line, dashed target, escaped text and an accessible label',
    serSvg.includes('class="ch-line"') && serSvg.includes('class="ch-area"') && serSvg.includes('class="ch-target"') && serSvg.includes('stroke-dasharray') &&
      serSvg.includes('role="img"') && serSvg.includes('Ana &lt;x&gt;') && serSvg.includes('1 &lt;Dec&gt;') && !serSvg.includes('Ana <x>') &&
      serSvg.includes('12 / 10') && !progressChartSvg([1, 2], { title: 'No target', target: 0, startLabel: 'a', endLabel: 'b', format: (v) => String(v) }).includes('ch-target'),
  );
  const chDetail: ChallengeDetailData = {
    challenge: { id: 7, guildId: G, name: 'Skelce <x>', description: 'Do konca leta.', metric: 'messages', activityName: null, label: null, target: 500, startsAt: T - 1000, endsAt: T + 86_400_000, channelId: 'c1', messageId: 'm', threadId: null, rewardRoleId: 'r1', status: 'active', createdBy: 'admin <a>', createdAt: T, endedAt: null },
    status: 'active',
    tab: 'overview',
    joined: 4,
    goals: [
      {
        goal: { id: 11, challengeId: 7, metric: 'messages', activityName: null, label: null, target: 500, aggregation: 'sum', position: 0, createdAt: T },
        rows: [{ userId: 'u1', name: 'Ana <x>', value: 120, rank: 1 }, { userId: 'u2', name: 'Bojan', value: 0, rank: 2 }, { userId: 'u3', name: 'Cena', value: 5, rank: 3 }, { userId: 'u4', name: 'David <y>', value: 0, rank: 4 }],
      },
      {
        goal: { id: 12, challengeId: 7, metric: 'pushups', activityName: null, label: null, target: 100, aggregation: 'max', position: 1, createdAt: T },
        rows: [{ userId: 'u1', name: 'Ana <x>', value: 120, rank: 1 }],
      },
      {
        goal: { id: 13, challengeId: 7, metric: 'custom', activityName: null, label: 'Squats', target: 0, aggregation: 'sum', position: 2, createdAt: T },
        rows: [{ userId: 'u1', name: 'Ana <x>', value: 40, rank: 1 }],
      },
    ],
    progress: { page: 1, pages: 2, pageSize: 10, total: 12 },
    charts: {
      days: [dayIndex(T - 1000), dayIndex(T - 1000) + 1],
      byGoal: {
        11: { u1: [10, 120], u2: [0, 0] },
        12: { u1: [0, 80] },
        13: { u1: [40, 40] },
      },
      members: [
        { userId: 'u2', name: 'Bojan', rank: 2, share: 0.1 },
        { userId: 'u1', name: 'Ana <x>', rank: 1, share: 0.8 },
      ],
    },
    entries: {
      rows: [
        { entry: { id: 9, challengeId: 7, goalId: 12, userId: 'u1', displayName: 'Ana <x>', value: 120, flagged: true, createdAt: T }, goal: { id: 12, challengeId: 7, metric: 'pushups', activityName: null, label: null, target: 100, aggregation: 'max', position: 1, createdAt: T } },
      ],
      page: 1,
      pages: 1,
      pageSize: 10,
      total: 1,
      flaggedOnly: false,
    },
    events: {
      rows: [
        { id: 2, challengeId: 7, ts: T, kind: 'joined', actorId: 'u1', actorName: 'Ana <x>', detail: null },
        { id: 1, challengeId: 7, ts: T - 1000, kind: 'created', actorId: 'a', actorName: 'admin <a>', detail: null },
      ],
      page: 1,
      pages: 2,
      pageSize: 10,
      total: 12,
    },
    timezone: 'UTC',
    roles: [{ id: 'r1', name: 'Champ' }],
    channelName: 'general',
    createdByName: 'Admin <a>',
    canManageRoles: true,
    flash: { kind: 'saved', message: 'Challenge #7 ended.' },
    user: { username: 'Two', avatar: null },
    deploy: null,
  };
  const chDet = challengeDetailPage(chDetail, T);
  check(
    'challengeDetailPage: tabs with aria-current, per-goal overview, escaped names, actions, flash script',
    chDet.includes('class="tabs pill-tabs challenge-tabs"') && chDet.includes('aria-label="Challenge sections"') && chDet.includes('<span class="tab" aria-current="page">Overview</span>') &&
      chDet.includes('href="/dashboard/challenges/7?tab=progress"') && chDet.includes('href="/dashboard/challenges/7?tab=entries"') && chDet.includes('href="/dashboard/challenges/7?tab=activity"') &&
      chDet.includes('Goal standings') && chDet.includes('Messages') && chDet.includes('Push-ups') && chDet.includes('Ana &lt;x&gt;') && chDet.includes('David &lt;y&gt;') && chDet.includes('120 / 500') && chDet.includes('120 / 100') &&
      chDet.includes('class="ch-meta"') && (chDet.match(/<dt>/g) ?? []).length === 8 &&
      chDet.includes('@Champ') && chDet.includes('action="/challenge-reward"') && chDet.includes('id="challengeRewardRole"') &&
      chDet.includes('action="/challenge-goal-add"') && chDet.includes('id="challengeGoalMetric"') && chDet.includes('id="challengeGoalLabel"') && chDet.includes('Admin &lt;a&gt;') && chDet.includes('#general') &&
      chDet.includes('Squats · no target') &&
      chDet.includes('action="/challenge-end"') && chDet.includes('action="/challenge-delete"') && chDet.includes('Challenge #7 ended.') &&
      chDet.includes("searchParams.delete('challengeUpdated')") && !chDet.includes('Ana <x>'),
  );
  check(
    'challengeDetailPage: sticky rail layout with tabs, meta grid and tab body card',
    chDet.includes('<div class="hist-layout">') && chDet.includes('<aside class="hist-rail">') && chDet.includes('<div class="hist-detail">') &&
      chDet.includes('class="tabs pill-tabs challenge-tabs"') && chDet.includes('aria-labelledby="h-overview"') &&
      chDet.includes('<h2 id="h-overview">Overview</h2>') && !chDet.includes('<div class="grid12">'),
  );
  const chDetEnded = challengeDetailPage({ ...chDetail, status: 'ended', challenge: { ...chDetail.challenge, status: 'ended', endedAt: T } }, T);
  check(
    'challengeDetailPage: personal-best marker and scoring form, hidden once ended',
    chDet.includes('Push-ups · target 100 · personal best') && chDet.includes('action="/challenge-goal-update"') &&
      chDet.includes('name="goalId" value="12"') && chDet.includes('id="challengeGoalScoring-12"') && chDet.includes('<option value="max" selected>Personal best</option>') &&
      chDet.includes('id="challengeGoalAggregation"') && chDet.includes('<option value="sum">Total</option>') &&
      !chDetEnded.includes('/challenge-goal-update') && !chDetEnded.includes('/challenge-goal-add') &&
      !chDetEnded.includes('/challenge-reward') &&
      challengeDetailPage({ ...chDetail, challenge: { ...chDetail.challenge, rewardRoleId: 'gone' } }, T).includes('Deleted role'),
  );
  const chMeta = challengeMetaGrid([
    ['Reward <role>', '<none>'],
    ['Channel', '#general'],
  ]);
  check(
    'challengeMetaGrid: dl grid, escaped labels and values',
    chMeta.startsWith('<dl class="ch-meta">') && (chMeta.match(/<dt>/g) ?? []).length === 2 &&
      chMeta.includes('<dt>Reward &lt;role&gt;</dt><dd>&lt;none&gt;</dd>') && chMeta.includes('<dt>Channel</dt><dd>#general</dd>') && !chMeta.includes('<role>'),
  );
  const chProg = challengeDetailPage({ ...chDetail, tab: 'progress' }, T);
  check(
    'challengeDetailPage: progress tab has one table per goal and a pager',
    chProg.includes('<span class="tab" aria-current="page">Progress</span>') && chProg.includes('id="h-progress"') && chProg.includes('Ana &lt;x&gt;') &&
      (chProg.match(/target 500/g) ?? []).length === 1 && (chProg.match(/target 100/g) ?? []).length === 1 &&
      chProg.includes('120 / 500') && chProg.includes('Page 1 of 2') && chProg.includes('Next') &&
      chProg.includes('<aside class="hist-rail">') && chProg.includes('<div class="hist-detail">') &&
      chProg.includes('class="ch-meta"') && (chProg.match(/<dt>/g) ?? []).length === 8 && !chProg.includes('<div class="grid12">'),
  );
  check(
    'challengeDetailPage: progress tab rows have a pen control linking to the inline edit form',
    chProg.includes('aria-label="Edit progress for Ana &lt;x&gt;"') &&
      chProg.includes('href="/dashboard/challenges/7?tab=progress&amp;editGoal=11&amp;editUser=u1#h-progress"') &&
      chProg.includes('aria-label="Edit progress for David &lt;y&gt;"') && (chProg.match(/>✎<\/a>/g) ?? []).length === 6 &&
      !chProg.includes('action="/challenge-progress"'),
  );
  const chProgEdit = challengeDetailPage({ ...chDetail, tab: 'progress', progressEdit: { goalId: 11, userId: 'u1' } }, T);
  check(
    'challengeDetailPage: open progress edit form has hidden ids, current value, page and optional reason',
    chProgEdit.includes('action="/challenge-progress"') && chProgEdit.includes('id="progress-edit-11-u1"') &&
      chProgEdit.includes('name="challengeId" value="7"') && chProgEdit.includes('name="goalId" value="11"') &&
      chProgEdit.includes('name="userId" value="u1"') && chProgEdit.includes('name="page" value="1"') &&
      chProgEdit.includes('name="value" min="0" max="1000000" step="1" inputmode="numeric" value="120"') &&
      chProgEdit.includes('name="reason" maxlength="300"') && chProgEdit.includes('href="/dashboard/challenges/7?tab=progress#h-progress"'),
  );
  const chProgEnded = challengeDetailPage({ ...chDetail, tab: 'progress', status: 'ended', challenge: { ...chDetail.challenge, status: 'ended', endedAt: T } }, T);
  check('challengeDetailPage: progress pen controls are hidden when the challenge ended', !chProgEnded.includes('Edit progress for') && !chProgEnded.includes('editGoal=') && !chProgEnded.includes('action="/challenge-progress"'));
  const chCharts = challengeDetailPage({ ...chDetail, tab: 'charts' }, T);
  check(
    'challengeDetailPage: charts tab renders one SVG per member goal, escaped names, target line and pager',
    chCharts.includes('<span class="tab" aria-current="page">Charts</span>') && chCharts.includes('id="h-charts"') &&
      chCharts.includes('class="chart-card"') && chCharts.includes('Ana &lt;x&gt;') && !chCharts.includes('Ana <x>') &&
      chCharts.includes('80% overall') && chCharts.includes('class="ch-line"') && chCharts.includes('class="ch-area"') && chCharts.includes('class="ch-target"') &&
      chCharts.includes('stroke-dasharray="5 4"') && chCharts.includes('role="img"') && chCharts.includes('aria-label="Messages') &&
      chCharts.includes('href="/dashboard/challenges/7?tab=charts&amp;page=2#h-charts"') && chCharts.includes('Page 1 of 2'),
  );
  const chChartsEmpty = challengeDetailPage({ ...chDetail, tab: 'charts', charts: { days: [dayIndex(T)], byGoal: {}, members: [] } }, T);
  check('challengeDetailPage: charts tab empty state', chChartsEmpty.includes('id="h-charts"') && chChartsEmpty.includes('No participants yet.') && !chChartsEmpty.includes('class="chart-card"'));
  const chEntries = challengeDetailPage({ ...chDetail, tab: 'entries' }, T);
  check('challenge entries tab: flagged sets count and the threshold comes from the constant', chEntries.includes(`above ${PUSHUP_FLAG_THRESHOLD}`) && chEntries.includes('still count towards the leaderboard until an admin corrects or deletes them'));
  check('challenge overview shows the creator display name, escaped', chDet.includes('Admin &lt;a&gt;'));
  check(
    'challengeDetailPage: entries tab is one batch form with a single Save changes button',
    chEntries.includes('<span class="tab" aria-current="page">Entries</span>') && chEntries.includes('id="h-entries"') && chEntries.includes('All entries') &&
      chEntries.includes('href="/dashboard/challenges/7?tab=entries&amp;flagged=1"') && chEntries.includes('Flagged') && chEntries.includes('Ana &lt;x&gt;') &&
      (chEntries.match(/action="\/challenge-entry"/g) ?? []).length === 1 &&
      chEntries.includes('name="value_9" min="1" max="5000" step="1" inputmode="numeric" value="120"') && chEntries.includes('name="reason_9" maxlength="300"') &&
      chEntries.includes('name="del_9" value="1" data-entry-remove') && chEntries.includes('name="page" value="1"') && chEntries.includes('name="flagged" value="0"') &&
      chEntries.includes('Save changes') && !chEntries.includes('value="update"') && !chEntries.includes('value="delete"') && !chEntries.includes('Ana <x>'),
  );
  const chAct = challengeDetailPage({ ...chDetail, tab: 'activity' }, T);
  check(
    'challengeDetailPage: activity tab uses event labels/text and a pager',
    chAct.includes('<span class="tab" aria-current="page">Activity</span>') && chAct.includes('id="h-activity"') && chAct.includes('Joined') &&
      chAct.includes('Ana &lt;x&gt; joined') && chAct.includes('Created by admin &lt;a&gt;') && chAct.includes('Page 1 of 2') &&
      chAct.includes('<aside class="hist-rail">') && chAct.includes('class="ch-meta"') && (chAct.match(/<dt>/g) ?? []).length === 8 && !chAct.includes('<div class="grid12">'),
  );
  check(
    'challengeTabs: selected tab is plain text, other tabs are links',
    challengeTabs(7, 'progress').includes('<span class="tab" aria-current="page">Progress</span>') &&
      challengeTabs(7, 'progress').includes('href="/dashboard/challenges/7"') && challengeTabs(7, 'progress').includes('href="/dashboard/challenges/7?tab=entries"') &&
      challengeTabs(7, 'progress').includes('href="/dashboard/challenges/7?tab=activity"') && !challengeTabs(7, 'progress').includes('?tab=overview'),
  );
  check('settingsPage: challenges moved to their own page', !setHtmlV.includes('id="challenges"') && !setHtmlV.includes('challenge-wizard') && !setHtmlV.includes("searchParams.delete('challengeCreated')"));

  const logsHtml = logsPage({ rows: [{ id: 1, ts: T, level: 'error', tag: 'web', message: 'boom <x>\n  at y' }, { id: 2, ts: T, level: 'info', tag: null, message: 'ok' }], tags: ['web', 'bot'], level: 'error', tag: 'web', page: 1, pages: 1, pageSize: 10, total: 2, timezone: 'UTC', user: { username: 'Two', avatar: null } }, T);
  check(
    'logsPage: segmented level control, tag select, stacked-table labels, escaped message',
    logsHtml.includes('<nav class="seg" aria-label="Level">') && logsHtml.includes('<a aria-current="page" href="/dashboard/logs?level=error&amp;tag=web">Errors</a>') && logsHtml.includes('<a href="/dashboard/logs?tag=web">All</a>') &&
      logsHtml.includes('<input type="hidden" name="level" value="error">') && logsHtml.includes('<option value="web" selected>[web]</option>') &&
      logsHtml.includes('<td class="logmsg" data-label="Message"><pre>boom &lt;x&gt;\n  at y</pre></td>') && logsHtml.includes('<span class="badge error">error</span>') && logsHtml.includes('<span class="badge ">info</span>') &&
      logsHtml.includes('data-live="logs"') && logsHtml.includes('1–2 of 2') && logsHtml.includes('<a href="/dashboard/logs" aria-current="page">'),
  );
  check('logsPage: non-settings page carries the passed theme', logsPage({ rows: [], tags: [], level: 'all', tag: null, page: 1, pages: 1, pageSize: 50, total: 0, timezone: 'UTC', user: { username: 'x', avatar: null }, theme: 'light' }, T).includes('<html lang="en" data-theme="light">'));
  check('logsParts: empty state', logsParts({ rows: [], tags: [], level: 'all', tag: null, page: 1, pages: 1, pageSize: 50, total: 0, timezone: 'UTC', user: { username: 'x', avatar: null } }, T)['live-logs']!.includes('No log entries match.'));
  const lrow = { id: 1, ts: T, level: 'info' as const, tag: null, message: 'm' };
  const lp = logsParts({ rows: [lrow], tags: ['web'], level: 'warn', tag: 'web&x', page: 2, pages: 3, pageSize: 50, total: 120, timezone: 'UTC', user: { username: 'x', avatar: null } }, T);
  check(
    'logsParts: pager in the live region keeps level, tag and page; range in the sub text',
    lp['live-logs']!.includes('<a class="pager-btn" href="/dashboard/logs?level=warn&amp;tag=web%26x&amp;size=50#h-logs">Previous</a>') && lp['live-logs']!.includes('href="/dashboard/logs?level=warn&amp;tag=web%26x&amp;page=3&amp;size=50#h-logs">Next</a>') && lp['live-logs']!.includes('Page 2 of 3') && lp['live-logcount'] === '51–51 of 120',
  );
  check('logsParts: single page still shows the Showing summary', logsParts({ rows: [lrow], tags: [], level: 'all', tag: null, page: 1, pages: 1, pageSize: 50, total: 1, timezone: 'UTC', user: { username: 'x', avatar: null } }, T)['live-logs']!.includes('Showing 1–1 of 1'));
  check('logsPage: level tabs and tag form carry no page param', !logsPage({ rows: [lrow], tags: ['web'], level: 'warn', tag: 'web', page: 2, pages: 3, pageSize: 50, total: 120, timezone: 'UTC', user: { username: 'x', avatar: null } }, T).match(/<nav class="seg"[^]*?<\/nav>/)![0].includes('page='));

  // pager helper
  const pg = (page: number, pages: number): string => pagerHtml({ page, pages, summary: 'S <b>', href: (p) => `/x?a=1&page=${p}`, label: 'L' });
  check('pagerHtml: single page shows nothing (or only the summary with showSingle)', pg(1, 1) === '' && pagerHtml({ page: 1, pages: 1, summary: 'S', href: () => '/', label: 'L', showSingle: true }) === '<div class="pager"><p class="muted">S</p></div>');
  check('pagerHtml: first page disables Previous', pg(1, 3).includes('<span class="pager-btn" aria-disabled="true">Previous</span>') && pg(1, 3).includes('href="/x?a=1&amp;page=2">Next</a>') && pg(1, 3).includes('Page 1 of 3'));
  check('pagerHtml: middle page links both ways', pg(2, 3).includes('href="/x?a=1&amp;page=1">Previous</a>') && pg(2, 3).includes('href="/x?a=1&amp;page=3">Next</a>'));
  check('pagerHtml: last page disables Next; summary escaped', pg(3, 3).includes('<span class="pager-btn" aria-disabled="true">Next</span>') && pg(3, 3).includes('S &lt;b&gt;') && !pg(3, 3).includes('<b>'));
  check('rangeSummary', rangeSummary(1, 50, 50, 1234) === '1–50 of 1,234' && rangeSummary(1, 50, 0, 0) === '0');

  // logs paging in the db
  const ldb = new BotDatabase(join(tempDir('bojan-logs-'), 'logs.db'));
  for (let i = 1; i <= 7; i++) ldb.addLog({ ts: i, level: i % 3 === 0 ? 'error' : i % 2 === 0 ? 'warn' : 'info', tag: i <= 4 ? 'web' : 'bot', message: `m${i}` });
  check('recentLogs: offset pages newest first, default offset 0', ldb.recentLogs({ limit: 3 }).map((r) => r.message).join() === 'm7,m6,m5' && ldb.recentLogs({ limit: 3, offset: 3 }).map((r) => r.message).join() === 'm4,m3,m2' && ldb.recentLogs({ limit: 3, offset: 6 }).map((r) => r.message).join() === 'm1');
  check('countLogs: same level/tag filter as recentLogs', ldb.countLogs() === 7 && ldb.countLogs({ level: 'error' }) === 2 && ldb.countLogs({ level: 'warn' }) === 4 && ldb.countLogs({ tag: 'web' }) === 4 && ldb.countLogs({ level: 'error', tag: 'web' }) === 1 && ldb.recentLogs({ limit: 10, offset: 1, level: 'warn', tag: 'web' }).map((r) => r.message).join() === 'm3,m2');
  ldb.close();

  const fav = faviconSvg();
  check(
    'faviconSvg: standalone svg, cloud glyph on a sharp Swiss-red square, no script or external refs; same mark in the shell',
    fav.startsWith('<svg xmlns="http://www.w3.org/2000/svg"') && fav.endsWith('</svg>') && fav.includes('viewBox="0 0 32 32"') && fav.includes('<rect width="32" height="32" rx="0" fill="#d9231f"/>') && (fav.match(/<circle /g) ?? []).length === 3 && !fav.includes('opacity=') && !fav.includes('crispEdges') && !/<script|href=|https?:\/\/(?!www\.w3\.org)/.test(fav) && fav === faviconSvg() && ovHtml.includes('<img class="mark" src="/bot-avatar" width="28" height="28" alt="">'),
  );
  const loginHtml = loginPage('https://discord.com/oauth2/authorize?a=1&b="2"');
  check('loginPage / errorPage: auth card on the cloud background, escaped, no chrome or polling', loginHtml.includes('class="sky"') && loginHtml.includes(CLOUDS_URL) && loginHtml.includes('<img class="mark" src="/bot-avatar" width="56" height="56" alt="">') && loginHtml.includes('href="https://discord.com/oauth2/authorize?a=1&amp;b=&quot;2&quot;"') && !loginHtml.includes('class="chrome"') && !loginHtml.includes(LIVE_SCRIPT) && errorPage('no <b>').includes('no &lt;b&gt;') && errorPage('x').includes('href="/login"'));
  check('LIVE_SCRIPT: polls the live endpoint, handles 401 and failures, safe to inline', LIVE_SCRIPT.includes("'/dashboard/live?'") && LIVE_SCRIPT.includes('15000') && LIVE_SCRIPT.includes('r.status===401') && LIVE_SCRIPT.includes('Reconnecting') && LIVE_SCRIPT.includes('Session expired') && LIVE_SCRIPT.includes('visibilitychange') && !LIVE_SCRIPT.includes('</script'));

}

section("database page: stats, table browsing helpers and rendering");
{
  const ddir = tempDir('bojan-dbpage-');
  const pdb = new BotDatabase(join(ddir, 'page.db'));
  pdb.recordMessage('g', 'c', 'u', 1, 'm1', 1);
  pdb.recordMessage('g', 'c', 'u', 2, 'm2', 1);
  pdb.saveWebSession({ sid: 's1', userId: 'u', username: 'u', avatar: '', accessToken: 'secret-token', createdAt: 1, expiresAt: 2 });
  pdb.setState('html', '<script>alert(1)</script>');
  const stats = pdb.dbStats();
  check(
    'dbStats: messages count, file bytes, page size and tables',
    stats.tables.find((t) => t.name === 'messages')?.rows === 2 && stats.fileBytes > 0 && stats.pageSize > 0 && stats.pageCount > 0 && stats.journalMode.length > 0 && stats.tables.some((t) => t.name === 'web_sessions'),
    JSON.stringify(stats),
  );
  check('dbTable: unknown tables are rejected', pdb.dbTable('nope') === null);
  check('dbTableRows: paging works, unknown names return no rows', pdb.dbTableRows('messages', 2, 0).length === 2 && pdb.dbTableRows('messages', 1, 1).length === 1 && pdb.dbTableRows('nope', 2, 0).length === 0);
  check('dbMaintenance: optimize succeeds, unknown actions fail', pdb.dbMaintenance('optimize').ok && !pdb.dbMaintenance('drop' as never).ok);
  check('databaseHref: table/page/size params', databaseHref('messages') === '/dashboard/database?table=messages' && databaseHref('messages', 2, 50) === '/dashboard/database?table=messages&page=2&size=50' && databaseHref(null) === '/dashboard/database');
  check('formatDbValue: null, truncation, blob and numbers', formatDbValue(null) === '—' && formatDbValue('x'.repeat(200)).length === 121 && formatDbValue(new Uint8Array([1, 2])) === '<blob 2 bytes>' && formatDbValue(0) === '0');
  check('isSensitiveColumn: only web_sessions.access_token', isSensitiveColumn('web_sessions', 'access_token') && !isSensitiveColumn('web_sessions', 'sid') && !isSensitiveColumn('messages', 'access_token'));
  const web = pdb.dbTable('web_sessions')!;
  const webHtml = databasePage({ stats, tables: stats.tables, table: 'web_sessions', columns: web.columns, rows: pdb.dbTableRows('web_sessions', 10, 0), page: 1, pages: 2, pageSize: 10, total: 11, user: { username: 'Admin', avatar: null } });
  const state = pdb.dbTable('bot_state')!;
  const stateHtml = databasePage({ stats, tables: stats.tables, table: 'bot_state', columns: state.columns, rows: pdb.dbTableRows('bot_state', 10, 0), page: 1, pages: 1, pageSize: 10, total: 1, user: { username: 'Admin', avatar: null } });
  check('databasePage: masks tokens, renders the pager and escaped cells', webHtml.includes('••••') && !webHtml.includes('secret-token') && webHtml.includes('Page 1 of 2') && webHtml.includes('id="h-db-tables"') && stateHtml.includes('&lt;script&gt;alert(1)&lt;/script&gt;') && !stateHtml.includes('<script>alert(1)</script>'));
  const dbParts = databaseParts({ stats, tables: stats.tables, table: 'bot_state', columns: state.columns, rows: pdb.dbTableRows('bot_state', 10, 0), page: 1, pages: 1, pageSize: 10, total: 1, user: { username: 'Admin', avatar: null } });
  const dbTds = ['live-db-tables', 'live-db-schema', 'live-db-rows'].flatMap((k) => [...dbParts[k]!.matchAll(/<td\b[^>]*>/g)].map((m) => m[0]));
  check(
    'databaseParts: every td has a non-empty data-label, row labels match escaped column names',
    dbTds.length > 0 && dbTds.every((td) => /data-label="[^"]+"/.test(td)) &&
      ['Table', 'Rows', 'Size', 'Column', 'Type', 'Not null', 'Primary key'].every((l) => dbTds.some((td) => td.includes(`data-label="${l}"`))) &&
      state.columns.every((c) => dbTds.some((td) => td.includes(`data-label="${c.name.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]!))}"`))),
    dbTds.join(' '),
  );
  const escapedParts = databaseParts({
    stats, tables: [], table: 'weird', columns: [{ name: 'a<b>"c', type: 'TEXT', notNull: false, pk: false }],
    rows: [{ 'a<b>"c': 'x' }], page: 1, pages: 1, pageSize: 10, total: 1, user: { username: 'Admin', avatar: null },
  });
  check(
    'databaseParts: dynamic row and schema labels escape column names',
    escapedParts['live-db-rows']!.includes('data-label="a&lt;b&gt;&quot;c"') &&
      escapedParts['live-db-schema']!.includes('data-label="Column">a&lt;b&gt;&quot;c</td>') &&
      !escapedParts['live-db-rows']!.includes('data-label="a<b>'),
  );
  pdb.close();
}

section("wrapped page: slides, awards and escaping");
{
  const Y = yearBounds('UTC', 2026);
  const grid = Array.from({ length: 7 }, () => new Array<number>(24).fill(0));
  grid[5]![22] = 5;
  const emptyMonths = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'].map((label, i) => ({ key: `2026-${String(i + 1).padStart(2, '0')}`, label, count: i === 0 ? 10 : 0 }));
  const yearly: YearlyRecapData = {
    guildId: 'G', year: Y, timeZone: 'UTC', monthTotal: 10, monthReactions: 3, activeMembers: 2, voiceMs: 90 * 60_000, total: 50,
    topMessagers: [{ userId: 'u<1>', messages: 8 }], topChannels: [{ channelId: 'c<1>', count: 9 }],
    topGiven: [{ userId: 'u<1>', count: 2 }], topReceived: [{ userId: 'u<1>', count: 3 }],
    topVoice: [{ userId: 'u<1>', ms: 90 * 60_000 }], perDay: [{ day: '2026-01-03', count: 10 }], heatmap: grid,
    topMessage: { messageId: 'm1', channelId: 'c<1>', authorId: 'u<1>', count: 3 }, jokeChannelId: 'c-joke',
    jokeMessage: { messageId: 'jm1', channelId: 'c-joke', authorId: 'u<1>', count: 1 },
    crowdPleasers: [], silentSpectators: [], biggestFans: [], nightOwls: [], earlyBirds: [], starters: [], streaks: [], buddies: [],
    novelists: [], oneWorders: [], typoKings: [], months: emptyMonths,
    busiestDay: { day: '2026-01-03', count: 10 }, busiestMonth: { key: '2026-01', label: 'Jan', count: 10 },
    topEmoji: { emojiKey: '🎯', emojiLabel: '🎯', count: 7 },
    activeDays: [{ userId: 'u<1>', days: 4 }], weekendWarriors: [{ userId: 'u<1>', share: 0.5, weekend: 5, messages: 10 }],
    personal: {
      userId: 'u<1>', messages: 8, voiceMs: 90 * 60_000, reactionsGiven: 2, reactionsReceived: 3, activeDays: 4,
      topChannel: { channelId: 'c<1>', count: 9 }, busiestWeekday: 5, peakHour: 22, topDay: { day: '2026-01-03', count: 6 },
    },
  };
  const members = { 'u<1>': { name: '<b>evil</b> <script>alert(1)</script>', avatar: null } };
  const channelNames = { 'c<1>': 'general<script>', 'c-joke': 'jokes' };
  const data: WrappedPageData = { years: [2026, 2025], yearly, members, channelNames, user: { username: 'Viewer', avatar: null } };

  const groups = yearAwardGroups(yearly, members, 'G', channelNames);
  const awardsHtml = awardsGrid(groups);
  check(
    'yearAwardGroups: new yearly awards, renamed monthly awards and joke channel name',
    groups.length === 19 && groups.some((g) => g.title === '🏆 Member of the year' && g.lines[0]?.name.includes('evil')) &&
      groups.some((g) => g.title === '📅 Most active days' && g.lines[0]?.value === '4 days') &&
      groups.some((g) => g.title === '🏖️ Weekend warrior' && g.lines[0]?.value === '50% weekend · 5 msgs') &&
      groups.some((g) => g.title === '😍 Emoji of the year' && g.lines[0]?.value === '7 uses') &&
      groups.some((g) => g.title === '😂 Joke of the year' && g.subtitle === 'most reactions in #jokes') &&
      groups.some((g) => g.title === '⭐ Message of the year') && !groups.some((g) => g.title.includes('month')),
    JSON.stringify(groups.map((g) => g.title)),
  );
  check(
    'yearAwardGroups/awardsGrid: dynamic names, channels and jump links escaped',
    awardsHtml.includes('&lt;b&gt;evil&lt;/b&gt; &lt;script&gt;alert(1)&lt;/script&gt;') && !awardsHtml.includes('<script>alert(1)</script>') &&
      awardsHtml.includes('in #general&lt;script&gt;') && awardsHtml.includes('https://discord.com/channels/G/c&lt;1&gt;/m1'),
  );

  const slides = wrappedSlides(data);
  const slidesHtml = slides.join('\n');
  check(
    'wrappedSlides: cover stats, members, channels, month bars, heatmap, awards, personal and year in numbers',
    slides.length === 8 && slidesHtml.includes('2026') && slidesHtml.includes('Top members') && slidesHtml.includes('Most used channels') &&
      slidesHtml.includes('Messages per month') && slidesHtml.includes('When people posted') && slidesHtml.includes('2026 awards') &&
      slidesHtml.includes('You in 2026') && slidesHtml.includes('Busiest weekday') && slidesHtml.includes('Saturday') && slidesHtml.includes('22:00') &&
      slidesHtml.includes('Year in numbers') && slidesHtml.includes('Emoji of the year') && (slidesHtml.match(/data-w-slide=/g) ?? []).length === 8,
  );
  check(
    'wrappedSlides: personal stats and fallback without personal data',
    slidesHtml.includes('<span class="val">8</span>') && slidesHtml.includes('#general&lt;script&gt;') && slidesHtml.includes('2026-01-03 · 6 msgs') &&
      wrappedSlides({ ...data, yearly: { ...yearly, personal: undefined } }).join('\n').includes('No tracked activity for you in 2026.'),
  );
  check(
    'wrappedSlides: all dynamic content escaped',
    !slidesHtml.includes('<b>evil</b>') && !slidesHtml.includes('<script>alert(1)</script>') && !slidesHtml.includes('#general<script>') && !slidesHtml.includes('general<script'),
  );

  const page = wrappedPage(data, 1_800_000_000_000);
  check(
    'wrappedPage: nav active, year selector, slides, controls and inline script, no live regions',
    page.includes('<a href="/dashboard/wrapped" aria-current="page">') && page.includes('href="/dashboard/wrapped?year=2026" aria-current="page"') &&
      page.includes('href="/dashboard/wrapped?year=2025"') && page.includes('data-wrapped') && page.includes('data-wrapped-prev') &&
      page.includes('data-wrapped-next') && page.includes('data-wrapped-dot') && page.includes('ArrowRight') &&
      page.includes('prefers-reduced-motion') && page.includes('id="wrapped-slides"') &&
      !page.includes('id="live-') && !page.includes('data-live="wrapped"') && page.includes('<h1>Wrapped</h1>'),
  );
  const page2025 = wrappedPage({ ...data, yearly: { ...yearly, year: yearBounds('UTC', 2025) } }, 1_800_000_000_000);
  check('wrappedPage: selected year in the year selector and heading', page2025.includes('href="/dashboard/wrapped?year=2025" aria-current="page"') && !page2025.includes('href="/dashboard/wrapped?year=2026" aria-current="page"') && page2025.includes('2025 in review'));
}

runChecks("dashboard views");
