import { check, section, runChecks, tempDir } from './helpers.js';
import { activityHeatmap, conversationStarters, earlyBirds, heatmapPeaks, influencers, longestStreaks, nightOwls, novelists, oneWorders, photographers, typoKings, voiceBuddies, voiceTotalMs, voiceTotals } from '../src/recap.js';
import { renderDailyChart, renderDailyChartSvg, renderHeatmap, renderHeatmapSvg } from '../src/chart.js';
import { join } from 'node:path';
import { BotDatabase, type MessageActivityRow } from '../src/db.js';
import { currentMonthBounds, isMonthlyDue, lastMonthBounds, monthDaySeries, monthLabel } from '../src/stats.js';

const sampleDays = [0, 763, 1171, 639, 755, 164, 98].map((count, i) => ({ label: `${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][i]} ${16 + i}`, count }));

section("monthly recap: month math, pure rankings, charts");
{
  const LJ = 'Europe/Ljubljana';
  const HR = 3_600_000;
  const MIN = 60_000;
  const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  // month bounds
  const mar = lastMonthBounds(LJ, new Date('2026-04-10T12:00:00Z'));
  check('lastMonthBounds March (DST starts) is 743h', mar.key === '2026-03' && mar.end - mar.start === 743 * HR && mar.start === Date.UTC(2026, 1, 28, 23), JSON.stringify(mar));
  const oct = lastMonthBounds(LJ, new Date('2026-11-05T12:00:00Z'));
  check('lastMonthBounds October (DST ends) is 745h', oct.key === '2026-10' && oct.end - oct.start === 745 * HR, JSON.stringify(oct));
  const decLast = lastMonthBounds(LJ, new Date('2027-01-15T12:00:00Z'));
  check('lastMonthBounds rolls January back to December', decLast.key === '2026-12' && decLast.start === Date.UTC(2026, 10, 30, 23) && decLast.end === Date.UTC(2026, 11, 31, 23), JSON.stringify(decLast));
  const decCur = currentMonthBounds(LJ, new Date('2026-12-15T12:00:00Z'));
  check('currentMonthBounds December is contiguous with the next month', decCur.key === '2026-12' && decCur.end === currentMonthBounds(LJ, new Date('2027-01-02T12:00:00Z')).start);
  // local month edge: 23:30Z on Oct 31 is already Nov 1 in Ljubljana (UTC+1)
  check('currentMonthBounds uses local time at the month edge', currentMonthBounds(LJ, new Date('2026-10-31T23:30:00Z')).key === '2026-11');
  check('monthLabel', monthLabel(currentMonthBounds(LJ, new Date('2026-11-15T12:00:00Z')), LJ) === 'November 2026' && monthLabel(decLast, LJ) === 'December 2026');
  const lens = ['2026-02', '2028-02', '2026-04', '2026-01'].map((k) => {
    const [yy, mm] = k.split('-').map(Number) as [number, number];
    const b = currentMonthBounds(LJ, new Date(Date.UTC(yy, mm - 1, 15, 12)));
    return monthDaySeries(b).length;
  });
  check('monthDaySeries lengths 28/29/30/31', lens.join() === '28,29,30,31', lens.join());
  const series = monthDaySeries(currentMonthBounds(LJ, new Date('2026-11-15T12:00:00Z')));
  check('monthDaySeries keys/labels', series[0]?.key === '2026-11-01' && series[0]?.label === '1' && series[29]?.key === '2026-11-30' && series[29]?.label === '30');

  // isMonthlyDue (Nov 1 2026 09:00 local = 08:00Z, UTC+1)
  check('isMonthlyDue false before the hour on day 1', !isMonthlyDue(LJ, 9, new Date('2026-11-01T07:59:00Z'), '2026-10'));
  check('isMonthlyDue true at the hour on day 1', isMonthlyDue(LJ, 9, new Date('2026-11-01T08:00:00Z'), '2026-10'));
  check('isMonthlyDue false when this month already sent', !isMonthlyDue(LJ, 9, new Date('2026-11-01T12:00:00Z'), '2026-11'));
  check('isMonthlyDue catches up later in the month', isMonthlyDue(LJ, 9, new Date('2026-11-20T12:00:00Z'), '2026-10'));
  check('isMonthlyDue with null last key', isMonthlyDue(LJ, 9, new Date('2026-11-20T12:00:00Z'), null));

  const msg = (userId: string, channelId: string, ts: number, words: number | null = 3) => ({ userId, channelId, ts, words, images: null, socialLinks: null });

  // night owls / early birds (Ljubljana is UTC+1 in January)
  const loc = (day: number, h: number, mi = 0) => Date.UTC(2026, 0, day, h - 1, mi); // local wall clock
  const hrRows = [
    msg('n1', 'c', loc(10, 0, 0)), msg('n1', 'c', loc(10, 4, 59)),
    msg('e1', 'c', loc(10, 5, 0)), msg('e1', 'c', loc(10, 7, 59)),
    msg('x', 'c', loc(10, 8, 0)), msg('x', 'c', loc(10, 23, 59)), msg('x', 'c', loc(10, 12, 0)),
  ];
  const owls = nightOwls(hrRows, LJ, 5);
  const birds = earlyBirds(hrRows, LJ, 5);
  check('nightOwls hour edges [0,5) in local tz', owls.length === 1 && owls[0]?.userId === 'n1' && owls[0]?.count === 2, JSON.stringify(owls));
  check('earlyBirds hour edges [5,8) in local tz', birds.length === 1 && birds[0]?.userId === 'e1' && birds[0]?.count === 2, JSON.stringify(birds));
  check('nightOwls in UTC sees different hours', nightOwls(hrRows, 'UTC', 5).map((r) => `${r.userId}:${r.count}`).join() === 'e1:1,n1:1', JSON.stringify(nightOwls(hrRows, 'UTC', 5)));
  const tied = nightOwls([msg('zed', 'c', loc(10, 1)), msg('amy', 'c', loc(10, 2)), msg('bob', 'c', loc(10, 3)), msg('bob', 'c', loc(10, 3, 5))], LJ, 2);
  check('nightOwls ranks desc, tie by userId, honours limit', tied.length === 2 && tied[0]?.userId === 'bob' && tied[1]?.userId === 'amy', JSON.stringify(tied));

  // conversation starters
  const T = 100 * HR;
  const convo = [
    msg('x', 'c1', T - 30 * MIN), msg('w', 'c2', T + 5 * MIN), msg('y', 'c1', T + 10 * MIN),
    msg('z', 'c1', T + 70 * MIN), msg('x', 'c1', T + 3 * HR), msg('q', 'c1', T + 10 * HR),
  ];
  const starters = conversationStarters(convo, T, T + 10 * HR, 10);
  check('conversationStarters: lookback suppresses, channels independent, exact gap counts, toTs exclusive',
    starters.map((s) => `${s.userId}:${s.count}`).join() === 'w:1,x:1,z:1', JSON.stringify(starters));
  check('conversationStarters: limit and no-previous', conversationStarters(convo, T, T + 10 * HR, 1).length === 1 && conversationStarters([msg('a', 'c', T)], T, T + HR, 5)[0]?.userId === 'a');

  // streaks
  const dayTs = (iso: string) => new Date(iso).getTime();
  const streakRows = [
    ...['2026-01-01', '2026-01-02', '2026-01-03', '2026-01-05', '2026-01-06'].map((d) => msg('u', 'c', dayTs(`${d}T12:00:00Z`))),
    msg('v', 'c', dayTs('2026-01-01T12:00:00Z')), msg('v', 'c', dayTs('2026-01-03T12:00:00Z')),
    msg('t', 'c', dayTs('2026-01-01T23:30:00Z')), msg('t', 'c', dayTs('2026-01-02T22:30:00Z')),
    msg('s', 'c', dayTs('2025-12-31T12:00:00Z')), msg('s', 'c', dayTs('2026-01-01T12:00:00Z')),
  ];
  const streaks = longestStreaks(streakRows, LJ, 10);
  check('longestStreaks: gap breaks run, year rollover, local-day boundaries, min 2 days',
    streaks.map((s) => `${s.userId}:${s.days}`).join() === 'u:3,s:2', JSON.stringify(streaks));
  check('longestStreaks: same rows in UTC count t as 2 days', longestStreaks(streakRows, 'UTC', 10).some((s) => s.userId === 't' && s.days === 2));

  // heatmap (2026-01-05 is a Monday)
  const hmRows = [
    ...[0, 1, 2].map((i) => msg('a', 'c', Date.UTC(2026, 0, 5, 10, i))),
    msg('a', 'c', Date.UTC(2026, 0, 6, 10, 0)),
    ...[0, 1].map((i) => msg('a', 'c', Date.UTC(2026, 0, 11, 23, i))),
  ];
  const grid = activityHeatmap(hmRows, 'UTC');
  check('activityHeatmap shape and totals', grid.length === 7 && grid.every((r) => r.length === 24) && grid.flat().reduce((s, v) => s + v, 0) === hmRows.length && grid[0]![10] === 3 && grid[1]![10] === 1 && grid[6]![23] === 2, JSON.stringify(grid));
  const peaks = heatmapPeaks(grid);
  check('heatmapPeaks', peaks?.peak.day === 0 && peaks.peak.hour === 10 && peaks.peak.count === 3 && peaks.busiestDay === 0 && peaks.busiestDayCount === 3 && peaks.busiestHour === 10 && peaks.busiestHourCount === 4, JSON.stringify(peaks));
  check('heatmapPeaks: empty grid is null', heatmapPeaks(activityHeatmap([], 'UTC')) === null);
  check('activityHeatmap respects tz', activityHeatmap([msg('a', 'c', Date.UTC(2026, 0, 5, 23, 30))], LJ)[1]![0] === 1);

  // voice
  const vs = (userId: string, channelId: string, start: number, end: number) => ({ userId, channelId, start, end });
  const sessions = [
    vs('a', 'ch1', -5 * HR, 2 * HR), vs('a', 'ch1', 1 * HR, 4 * HR), vs('a', 'ch2', 3 * HR, 5 * HR),
    vs('b', 'afk', 0, 10 * HR), vs('c', 'ch1', 8 * HR, 20 * HR), vs('d', 'ch1', 1 * HR, 1 * HR + 30_000),
  ];
  const vt = voiceTotals(sessions, 0, 10 * HR, 10, 'afk');
  check('voiceTotals: clip, merge overlaps, skip AFK, rank', vt.map((v) => `${v.userId}:${v.ms}`).join() === `a:${5 * HR},c:${2 * HR},d:30000`, JSON.stringify(vt));
  check('voiceTotals: limit and no AFK arg', voiceTotals(sessions, 0, 10 * HR, 1, 'afk').length === 1 && voiceTotals(sessions, 0, 10 * HR, 5)[0]?.userId === 'b');
  check('voiceTotalMs sums merged time', voiceTotalMs(sessions, 0, 10 * HR, 'afk') === 7 * HR + 30_000 && voiceTotalMs(sessions, 0, 10 * HR, null) === 17 * HR + 30_000);
  const buddies = voiceBuddies([
    vs('b', 'ch1', 2 * HR, 6 * HR), vs('a', 'ch1', 0, 4 * HR),
    vs('b', 'ch2', 5 * HR, 6 * HR), vs('a', 'ch2', 5 * HR, 6 * HR),
    vs('c', 'ch3', 0, 10 * HR), vs('a', 'ch4', 0, 10 * HR),
    vs('d', 'ch1', 2 * HR, 2 * HR + 30_000),
    vs('f', 'ch5', 0, MIN), vs('e', 'ch5', 0, MIN),
    vs('h', 'ch6', 0, MIN - 1), vs('g', 'ch6', 0, MIN - 1),
    vs('z', 'afk', 0, HR), vs('y', 'afk', 0, HR),
  ], 0, 10 * HR, 10, 'afk');
  check('voiceBuddies: same-channel overlap only, ordered pair, sums channels, drops <1 min',
    buddies.map((p) => `${p.a}-${p.b}:${p.ms}`).join() === `a-b:${3 * HR},e-f:${MIN}`, JSON.stringify(buddies));
  check('voiceBuddies: limit', voiceBuddies([vs('a', 'c', 0, HR), vs('b', 'c', 0, HR), vs('c', 'c', 0, HR)], 0, HR, 2).length === 2);

  // message length
  const many = (userId: string, words: (number | null)[]) => words.map((w) => msg(userId, 'c', 0, w));
  const rep = <T,>(n: number, v: T): T[] => new Array<T>(n).fill(v);
  const wordRows = [
    ...many('n', rep(20, 10)), ...many('m', rep(20, 3)), ...many('p', rep(19, 100)),
    ...many('q', [...rep(10, null), ...rep(10, 50)]),
    ...many('r', [...rep(20, 0), ...rep(20, 20)]),
  ];
  const nov = novelists(wordRows, 10);
  check('novelists: threshold, NULL/0 ignored, avg desc', nov.map((r) => `${r.userId}:${r.avgWords}:${r.messages}`).join() === 'r:20:20,n:10:20,m:3:20', JSON.stringify(nov));
  check('novelists: custom min and limit', novelists(wordRows, 1, 19).length === 1 && novelists(wordRows, 10, 19).some((r) => r.userId === 'p'));
  const oneRows = [
    ...many('n', [...rep(5, 1), ...rep(15, 3)]), ...many('m', [...rep(10, 1), ...rep(10, 3)]), ...many('k', rep(20, 4)),
    ...many('j', [...rep(10, 1), ...rep(30, 3)]), ...many('l', [...rep(20, 1), ...rep(10, null)]),
  ];
  const ow = oneWorders(oneRows, 10);
  check('oneWorders: share desc, then count, drops 0, threshold + NULL', ow.map((r) => `${r.userId}:${r.share}:${r.oneWord}:${r.messages}`).join() === 'l:1:20:20,m:0.5:10:20,j:0.25:10:40,n:0.25:5:20', JSON.stringify(ow));

  // typo kings: share of messages edited/deleted (needs min 20 messages by default)
  const typoRows = [...rep(20, msg('a', 'c', 0)), ...rep(100, msg('b', 'c', 0)), ...rep(2, msg('tiny', 'c', 0)), ...rep(30, msg('old', 'c', 0))];
  const typoEdits = [
    { userId: 'a', edits: 4, deletes: 1 }, { userId: 'b', edits: 15, deletes: 5 },
    { userId: 'tiny', edits: 2, deletes: 0 }, { userId: 'old', edits: 40, deletes: 5 },
    { userId: 'z', edits: 0, deletes: 0 },
  ];
  const kings = typoKings(typoEdits, typoRows, 10);
  check(
    'typoKings: rate per message (25% beats 20% volume), drops low-volume and zero-event users, score capped only by edits',
    kings.map((k) => `${k.userId}:${k.rate}:${k.messages}`).join() === 'old:1.5:30,a:0.25:20,b:0.2:100',
    JSON.stringify(kings),
  );
  const tieRows = [...rep(20, msg('t1', 'c', 0)), ...rep(20, msg('t2', 'c', 0)), ...rep(20, msg('t3', 'c', 0))];
  const ties = typoKings([{ userId: 't1', edits: 2, deletes: 2 }, { userId: 't2', edits: 4, deletes: 0 }, { userId: 't3', edits: 2, deletes: 2 }], tieRows, 10);
  check('typoKings: equal rate ties break on total, then edits, then user id', ties.map((k) => k.userId).join() === 't2,t1,t3', JSON.stringify(ties));
  check(
    'typoKings: limit and custom minMessages',
    typoKings(typoEdits, typoRows, 1).length === 1 && typoKings([{ userId: 'tiny', edits: 2, deletes: 0 }], typoRows, 10, 2)[0]?.userId === 'tiny' && typoKings([{ userId: 'tiny', edits: 2, deletes: 0 }], typoRows, 10).length === 0,
  );

  // photographers + influencers
  const mediaRows: MessageActivityRow[] = [
    { userId: 'a', channelId: 'c', ts: 1, words: 0, images: 2, socialLinks: 1 },
    { userId: 'a', channelId: 'c', ts: 2, words: 0, images: 2, socialLinks: 1 },
    { userId: 'b', channelId: 'c', ts: 3, words: 0, images: 1, socialLinks: 5 },
    { userId: 'c', channelId: 'c', ts: 4, words: 0, images: null, socialLinks: null },
    { userId: 'z', channelId: 'c', ts: 5, words: 0, images: 3, socialLinks: 0 },
    { userId: 'd', channelId: 'c', ts: 6, words: 0, images: 3, socialLinks: 0 },
  ];
  const ph = photographers(mediaRows, 10);
  check('photographers: threshold, ordering, NULL skip', ph.map((r) => `${r.userId}:${r.count}`).join() === 'a:4,d:3,z:3', JSON.stringify(ph));
  check('photographers: custom minimum and limit', photographers(mediaRows, 1, 4).map((r) => r.userId).join() === 'a' && photographers(mediaRows, 10, 4).length === 1);
  const inf = influencers(mediaRows, 10);
  check('influencers: threshold, ordering, NULL skip', inf.map((r) => `${r.userId}:${r.count}`).join() === 'b:5,a:2', JSON.stringify(inf));
  check('influencers: custom minimum and limit', influencers(mediaRows, 1, 5).map((r) => r.userId).join() === 'b' && influencers(mediaRows, 10, 6).length === 0);

  // image / social link counts round-trip through the DB
  {
    const mdb = new BotDatabase(join(tempDir('bojan-media-'), 'media.db'));
    mdb.recordMessage('g', 'c', 'u', 100, 'm1', 2, 3, 1);
    mdb.recordMessage('g', 'c', 'u', 200, 'm2', 1);
    const act = mdb.messageActivity('g', 0, 1000);
    check(
      'messages: image and social link counts round-trip',
      act[0]?.images === 3 && act[0]?.socialLinks === 1 && act[0]?.words === 2 && act[1]?.images === null && act[1]?.socialLinks === null,
      JSON.stringify(act),
    );
    mdb.close();
  }

  // charts
  let seed = 7;
  const rnd = (): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const monthDays = monthDaySeries(lastMonthBounds(LJ, new Date('2026-12-02T12:00:00Z'))).map((d, i) => ({
    label: d.label,
    count: Math.round((i % 7 >= 5 ? 180 : 420) * (0.5 + rnd()) + (i === 11 ? 600 : 0)),
  }));
  const monthPng = renderDailyChart(monthDays, { title: 'Messages per day' });
  check('31-day chart is PNG', monthDays.length === 30 && monthPng.subarray(0, 8).equals(PNG_MAGIC), `${monthPng.length} bytes`);
  const day31 = renderDailyChart(Array.from({ length: 31 }, (_, i) => ({ label: String(i + 1), count: i * 3 })));
  check('31-bar chart and all-zero 31-bar chart render', day31.subarray(0, 8).equals(PNG_MAGIC) && renderDailyChart(Array.from({ length: 31 }, (_, i) => ({ label: String(i + 1), count: 0 }))).length > 0);
  check('weekly (7-bar) chart still shows every value label', (renderDailyChartSvg(sampleDays).match(/font-size="26"/g) ?? []).length === 7);
  check('31-bar chart labels only the max bar', (renderDailyChartSvg(monthDays).match(/font-size="22" font-weight="bold"/g) ?? []).length === 1);
  const sampleGrid = Array.from({ length: 7 }, (_, d) => Array.from({ length: 24 }, (_, h) => {
    const evening = Math.exp(-(((h - 21) % 24) ** 2) / 18) * 60;
    const day = Math.exp(-((h - 14) ** 2) / 30) * 35;
    return Math.round((evening + day) * (d >= 5 ? 1.2 : 0.8) * (0.6 + rnd() * 0.8) * (h < 6 ? 0.3 : 1));
  }));
  const heatPng = renderHeatmap(sampleGrid);
  check('heatmap is PNG', heatPng.subarray(0, 8).equals(PNG_MAGIC), `${heatPng.length} bytes`);
  check('heatmap renders an all-zero grid', renderHeatmap(Array.from({ length: 7 }, () => new Array<number>(24).fill(0)), { title: 'Quiet month' }).subarray(0, 8).equals(PNG_MAGIC));
  check('heatmap svg has 168 cells and 8 hour labels', (renderHeatmapSvg(sampleGrid).match(/<rect x=/g) ?? []).length === 168 && /Activity by hour/.test(renderHeatmapSvg(sampleGrid)));
}

runChecks("monthly recap math and charts");
