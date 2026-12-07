import { check, section, runChecks, tempDir, G } from './helpers.js';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { BotDatabase } from '../src/db.js';
import { steamLevelColors, totalXpForLevel } from '../src/levels.js';
import { currentWeekBounds, lastWeekBounds } from '../src/stats.js';
import { PUSHUP_FLAG_THRESHOLD } from '../src/challenges/form.js';
import { ALL_STORES } from '../src/freegames/types.js';
import { builderSection, challengeDetailPage, challengeMetaGrid, challengesPage, challengeTabs, chromeParts, CLOUDS_URL, dashboardPage, deployPill, emojiGlyph, emojiHref, emojiList, emojiSection, errorPage, faviconSvg, fmtAgo, channelLeaderboard, healthPills, leaderboard, levelBar, LIVE_SCRIPT, loginPage, logsPage, logsParts, medalFor, overviewHref, overviewParts, parseExpand, pickEmoji, settingsPage, toggleExpand, weekTabs, youSection, type ChallengeDetailData, type ChallengesPageData, type EmojiSectionData, type OverviewData, type SettingsPageData } from '../src/web/views.js';
import { pagerHtml, rangeSummary } from '../src/web/views.js';

const now = Date.now();

section("emoji usage leaderboard");
{
  const edir = tempDir('bojan-emoji-');
  const edb = new BotDatabase(join(edir, 'emoji.db'));
  const EG = 'guild-emoji';
  const react = (messageId: string, reactorId: string, emojiKey = '🎯'): void => edb.recordReaction({ guildId: EG, channelId: 'c1', messageId, authorId: 'author', reactorId, emojiKey, emojiLabel: emojiKey, ts: 1000 });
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
    reactions: { total: 0, top: [] },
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
    'dashboardPage: every live region holds exactly what overviewParts renders',
    Object.keys(ovParts).sort().join() === 'live-all,live-chan-all,live-chan-week,live-deploy,live-emojis,live-health,live-kpis,live-react,live-week,live-you' && Object.entries(ovParts).every(([id, html]) => new RegExp(`id="${id}"[^>]*>`).test(ovHtml) && ovHtml.includes(`>${html}</div>`)),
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
    settings: { guildId: G, statsChannelId: 'c2', weeklyEnabled: true, weeklyDay: 3, weeklyHour: 18, timezone: 'Europe/Ljubljana', embedChannels: ['c1'], levelingEnabled: false, levelupChannelId: null, monthlyEnabled: true, challengeChannelId: 'c1', challengeNudgeEnabled: false, challengeNudgeIdleHours: 12, challengeNudgeRepeatHours: 3, challengeNudgeText: '' },
    challengeChannels: [{ id: 'c1', name: 'general' }, { id: 'c2', name: 'challenges' }],
    channels: [{ id: 'c1', name: 'general' }, { id: 'c2', name: 'bots <b>' }],
    user: { username: 'Two', avatar: null },
    deploy: null,
    saved: true,
    weeklyFlash: null,
    monthlyFlash: null,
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
      (general.match(/type="submit"/g) ?? []).length === 3 &&
      general.includes('form="send-now-form"') && general.includes('confirm(') &&
      setHtmlV.includes('<form id="send-now-form" method="post" action="/weekly/send-now"></form>') &&
      general.includes('name="monthlyEnabled" value="1" checked') && general.includes('Send monthly recap automatically') &&
      general.includes('Weekly &amp; monthly stats') &&
      general.includes('form="monthly-send-now-form"') && general.includes('Send monthly recap now') &&
      setHtmlV.includes('<form id="monthly-send-now-form" method="post" action="/monthly/send-now"></form>') &&
      !formOf('/settings').includes('<form id="monthly-send-now-form"') &&
      !settingsPage({ ...setData, settings: { ...setData.settings, monthlyEnabled: false } }, T).includes('name="monthlyEnabled" value="1" checked') &&
      settingsPage({ ...setData, monthlyFlash: { kind: 'sent' } }, T).includes('Monthly recap sent.') &&
      settingsPage({ ...setData, monthlyFlash: { kind: 'error', reason: 'x <b>' } }, T).includes("Couldn't send monthly recap: x &lt;b&gt;") &&
      !general.includes('name="stores"') && !general.includes('name="chatModel"'),
  );
  check(
    'settingsPage: weekly, embeds, leveling and challenge posts are separate cards inside the one general form',
    ['id="weekly"', 'id="embeds"', 'id="leveling"', 'id="challenge-posting"'].every((id) => general.includes(`<section class="card" ${id}`)) && (general.match(/<section class="card"/g) ?? []).length === 4,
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

  const chDetail: ChallengeDetailData = {
    challenge: { id: 7, guildId: G, name: 'Skelce <x>', description: 'Do konca leta.', metric: 'messages', activityName: null, label: null, target: 500, startsAt: T - 1000, endsAt: T + 86_400_000, channelId: 'c1', messageId: 'm', threadId: null, rewardRoleId: 'r1', status: 'active', createdBy: 'admin <a>', createdAt: T, endedAt: null },
    status: 'active',
    tab: 'overview',
    joined: 2,
    goals: [
      {
        goal: { id: 11, challengeId: 7, metric: 'messages', activityName: null, label: null, target: 500, aggregation: 'sum', position: 0, createdAt: T },
        rows: [{ userId: 'u1', name: 'Ana <x>', value: 120, rank: 1 }, { userId: 'u2', name: 'Bojan', value: 0, rank: 2 }],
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
    chDet.includes('aria-label="Challenge sections"') && chDet.includes('<span class="tab" aria-current="page">Overview</span>') &&
      chDet.includes('href="/dashboard/challenges/7?tab=progress"') && chDet.includes('href="/dashboard/challenges/7?tab=entries"') && chDet.includes('href="/dashboard/challenges/7?tab=activity"') &&
      chDet.includes('Goal standings') && chDet.includes('Messages') && chDet.includes('Push-ups') && chDet.includes('Ana &lt;x&gt;') && chDet.includes('120 / 500') && chDet.includes('120 / 100') &&
      chDet.includes('class="ch-meta"') && (chDet.match(/<dt>/g) ?? []).length === 8 &&
      chDet.includes('@Champ') && chDet.includes('action="/challenge-reward"') && chDet.includes('id="challengeRewardRole"') &&
      chDet.includes('action="/challenge-goal-add"') && chDet.includes('id="challengeGoalMetric"') && chDet.includes('id="challengeGoalLabel"') && chDet.includes('Admin &lt;a&gt;') && chDet.includes('#general') &&
      chDet.includes('Squats · no target') &&
      chDet.includes('action="/challenge-end"') && chDet.includes('action="/challenge-delete"') && chDet.includes('Challenge #7 ended.') &&
      chDet.includes("searchParams.delete('challengeUpdated')") && !chDet.includes('Ana <x>'),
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
      chProg.includes('120 / 500') && chProg.includes('Page 1 of 2') && chProg.includes('Next'),
  );
  const chEntries = challengeDetailPage({ ...chDetail, tab: 'entries' }, T);
  check('challenge entries tab: flagged sets count and the threshold comes from the constant', chEntries.includes(`above ${PUSHUP_FLAG_THRESHOLD}`) && chEntries.includes('still count towards the leaderboard until an admin corrects or deletes them'));
  check('challenge overview shows the creator display name, escaped', chDet.includes('Admin &lt;a&gt;'));
  check(
    'challengeDetailPage: entries tab shows flagged badge and escaped admin edit/delete form',
    chEntries.includes('<span class="tab" aria-current="page">Entries</span>') && chEntries.includes('id="h-entries"') && chEntries.includes('All entries') &&
      chEntries.includes('href="/dashboard/challenges/7?tab=entries&amp;flagged=1"') && chEntries.includes('Flagged') && chEntries.includes('Ana &lt;x&gt;') &&
      chEntries.includes('action="/challenge-entry"') && chEntries.includes('name="entryId" value="9"') && chEntries.includes('name="value" min="1" max="5000" value="120"') &&
      chEntries.includes('name="reason" maxlength="300"') && chEntries.includes('value="delete"') && !chEntries.includes('Ana <x>'),
  );
  const chAct = challengeDetailPage({ ...chDetail, tab: 'activity' }, T);
  check(
    'challengeDetailPage: activity tab uses event labels/text and a pager',
    chAct.includes('<span class="tab" aria-current="page">Activity</span>') && chAct.includes('id="h-activity"') && chAct.includes('Joined') &&
      chAct.includes('Ana &lt;x&gt; joined') && chAct.includes('Created by admin &lt;a&gt;') && chAct.includes('Page 1 of 2'),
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
    'faviconSvg: standalone svg, cloud glyph on a royal-blue tile, no script or external refs; same mark in the shell',
    fav.startsWith('<svg xmlns="http://www.w3.org/2000/svg"') && fav.endsWith('</svg>') && fav.includes('viewBox="0 0 32 32"') && fav.includes('<rect width="32" height="32" rx="8" fill="#2b5ce6"/>') && (fav.match(/<circle /g) ?? []).length >= 3 && !fav.includes('crispEdges') && !/<script|href=|https?:\/\/(?!www\.w3\.org)/.test(fav) && fav === faviconSvg() && ovHtml.includes('<img class="mark" src="/bot-avatar" width="28" height="28" alt="">'),
  );
  const loginHtml = loginPage('https://discord.com/oauth2/authorize?a=1&b="2"');
  check('loginPage / errorPage: auth card on the cloud background, escaped, no chrome or polling', loginHtml.includes('class="sky"') && loginHtml.includes(CLOUDS_URL) && loginHtml.includes('<img class="mark" src="/bot-avatar" width="56" height="56" alt="">') && loginHtml.includes('href="https://discord.com/oauth2/authorize?a=1&amp;b=&quot;2&quot;"') && !loginHtml.includes('class="chrome"') && !loginHtml.includes(LIVE_SCRIPT) && errorPage('no <b>').includes('no &lt;b&gt;') && errorPage('x').includes('href="/login"'));
  check('LIVE_SCRIPT: polls the live endpoint, handles 401 and failures, safe to inline', LIVE_SCRIPT.includes("'/dashboard/live?'") && LIVE_SCRIPT.includes('15000') && LIVE_SCRIPT.includes('r.status===401') && LIVE_SCRIPT.includes('Reconnecting') && LIVE_SCRIPT.includes('Session expired') && LIVE_SCRIPT.includes('visibilitychange') && !LIVE_SCRIPT.includes('</script'));

}

runChecks("dashboard views");
