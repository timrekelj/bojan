// Offline smoke test: exercises the DB layer, stats math and provider
// detection without needing a Discord token. Run with: npm run smoke
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { activityHeatmap, conversationStarters, earlyBirds, heatmapPeaks, influencers, longestStreaks, nightOwls, novelists, oneWorders, photographers, typoKings, voiceBuddies, voiceTotalMs, voiceTotals } from './recap.js';
import { ChannelType, GatewayIntentBits, MessageFlags, Partials } from 'discord.js';
import { renderDailyChart, renderDailyChartSvg, renderHeatmap, renderHeatmapSvg } from './chart.js';
import { awardsText, buildWeeklyStatsMessage } from './weekly.js';
import { gatherMonthlyData, gatherWeeklyData, humansPerChannel, isWeeklyDue, monthlyAction } from './scheduler.js';
import { buildMonthlyAwardsMessage, buildMonthlyRecapMessage, peakHoursText, type MonthlyRecapData } from './monthly.js';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { BotDatabase, clampLimitThreshold, clampSteps, DEFAULT_CHAT_STEPS, DEFAULT_PLAN_STEPS, DEFAULT_BUILD_STEPS, MAX_STEPS_LIMIT, type ActivityInput, type MessageActivityRow, type WebSessionRow } from './db.js';
import { buildActivityMessage, buildLeaderboardMessage } from './cards.js';
import { awardMessageXp, awardReactionXp, awardVoiceXp, buildLevelUpMessage, levelFromXp, levelProgress, levelTag, STEAM_LEVEL_OUTLINES, STEAM_LEVEL_SHAPES, steamLevelColors, steamLevelOutline, steamLevelShape, levelUpText, reactXpAmount, REACT_XP_CHANCE, rollXp, totalXpForLevel, voiceXpBlocks, voiceXpEligible, VOICE_XP_BLOCK_MS, weekendXpMultiplier, XP_BACKFILL_PER_MESSAGE, XP_COOLDOWN_MS } from './levels.js';
import { consumeBotDeleted, markBotDeleted, unmarkBotDeleted } from './botdeletes.js';
import { fmtHoursMinutes, currentMonthBounds, isMonthlyDue, lastMonthBounds, monthDaySeries, monthLabel, countImageAttachments, countSocialLinks, countWords, crowdPleasers, silentSpectators, daySeries, currentWeekBounds, lastWeekBounds, leaderboardLines, startOfDay, weekKey, weekRangeLabel, zonedToUtcMs } from './stats.js';
import { deltaPercent, historyPeriod, historyPeriods } from './history.js';
import { filterGames, isBetaTitle } from './freegames/filters.js';
import { buildFreeGameMessage, priceLine } from './freegames/cards.js';
import { buildChallengeCard } from './challenges/cards.js';
import { createAndPostChallenge, isForumChannelType } from './challenges/actions.js';
import { CHALLENGE_EVENT_LABELS, challengeButtonId, challengeEventText, challengeLogId, challengeStatus, challengeWindow, dayEndMs, entryChangeError, goalScoringError, personalBestLine, PUSHUP_FLAG_THRESHOLD, rewardRoleError, ROLE_TOO_HIGH, roleAssignable, dayStartMs, defaultEndDate, emptyDraft, formatChallengeTarget, formatChallengeValue, goalRemaining, goalShare, goalTargetValue, MAX_SET_VALUE, overallRankProgress, parseChallengeButtonId, parseChallengeLogId, parseEntryEdits, parseEntryValue, parseGoal, parseWizardStep, rankProgress, shouldFlagEntry } from './challenges/form.js';
import { CHALLENGE_AGGREGATIONS, aggregationLabel, CHALLENGE_METRICS, goalName, isChallengeAggregation, isManualMetric, isTimeMetric, metricLabel, metricTargetUnit } from './challenges/types.js';
import { bucketPoints, challengeDays, cumulativeSeries, dayIndex, intervalsToDaily, progressChartSvg } from './challenges/series.js';
import { DEFAULT_NUDGE_TEXT, HOUR_MS, nextNudge, parseNudgeSettings, parseNudgeText, parseSnapshot, renderNudgeText, snapshotMoved } from './challenges/nudge.js';
import { ALL_STORES, type FreeGame, type FreeSettings } from './freegames/types.js';
import { parseFreeForm } from './freegames/form.js';
import { builderSection, challengeDetailPage, challengeMetaGrid, challengesPage, challengeTabs, chromeParts, CLOUDS_URL, CLOUDS_VERSION, dashboardPage, deployPill, emojiGlyph, emojiHref, emojiList, emojiSection, errorPage, faviconSvg, fmtAgo, awardsGrid, channelLeaderboard, healthPills, historyHref, historyPage, leaderboard, levelBadge, levelBar, LIVE_SCRIPT, loginPage, monthAwardGroups, weekAwardGroups, logsPage, logsParts, medalFor, overviewHref, overviewParts, parseExpand, pickEmoji, requestsParts, settingsPage, toggleExpand, weekTabs, youSection, type ChallengeDetailData, type ChallengesPageData, type EmojiSectionData, type HistoryPageData, type OverviewData, type SettingsPageData } from './web/views.js';
import { summarizeDeployments, dokployEnabled, fetchDeployments } from './dokploy.js';
import { createHash, createHmac } from 'node:crypto';
import { generateKeyPairSync, sign } from 'node:crypto';
import { announceInGuild, markGamesPosted, titleDedupeKey, isGamePosted } from './freegames/actions.js';
import { createReplayGuard, freeStuffTimestampValid, normalizeFreeStuffProduct, verifyFreeStuffSignature } from './freegames/freestuff.js';
import {
  branchName, formatCost, formatTokens, formatUsage, isAdminLike, normalizeBuildResult, normalizePlanResult, parseAgentReply,
  parseModelRef, parsePrUrl, prInfoFromJson, prStateFromJson, stripBotMention, worktreeDirFor,
} from './builder/parse.js';
import {
  buildBuildingCard, buildCancelledCard, buildClosedCard, buildConflictFixCard, buildConflictFixedCard, buildConflictManualCard, buildQueuedCard, buildResumingCard, buildFailedCard, buildMergedCard, buildNoteCard, buildPlanCard, buildPrOpenedCard,
  type BuilderMessage,
} from './builder/cards.js';
import { builderBuildButtonId, canUseBuilderButton, parseBuilderButtonId } from './builder/buttons.js';
import { extractReply, isAuthError, lastConversationIsAssistant } from './builder/opencode.js';
import { addUsage, estimateCostUsd, goPriceFor, parseGoPrices } from './builder/pricing.js';
import { parseBuilderForm, parseChatLanguages, parseLimitThreshold, parseSteps } from './builder/form.js';
import { withSteps } from './builder/agents.js';
import { blockingLimit, formatLimitDenial, LimitGate } from './builder/limits.js';
import { BUILD_RESUME_PROMPT, canCancel, retryAction, isTransientAgentError, buildPrompt, CONFLICT_SETTLE_MS, FOLLOW_UP_HEADER, followUpPrompt, formatPlannerMessage, shouldHoldPlanReply, buildingActivity, reactionChannelFor, conflictAction, conflictFixPrompt, decideRecovery, freeSlots, guardPlanStatus, pickJobsToStart, planChanged, queuePosition, sortQueue } from './builder/queue.js';
import { chatThreadNameFor, chunkMessage, FEATURE_REQUEST_QUESTION, BUILD_BUTTON_RULE, formatChatMessage, featureRequestText, formatDecisionInput, formatInitialPrompt, formatJobStatus, formatThreadContext, sinceLastBotMessage, formatTranscript, isFeatureRequest, languageDirective, parseChatReply, pickReplyTarget, replaceBotMention, shouldRunDecision, decisionSkipReason, formatDecisionNote, formatUsageLine, formatSystemStatus, formatBuildNote, withLanguageRule, withBuildUiRule, withNotes, selectImages } from './builder/chat-parse.js';
import { requestsPage } from './web/views.js';
import { logsHref, pagerHtml, parsePageSize, rangeSummary, databaseHref, databasePage, formatDbValue, isSensitiveColumn } from './web/views.js';
import { cachePercent, fmtMs, sessionParts, tokensCell, type SessionPageData } from './web/views.js';
import { clipText, fetchTranscript, MAX_TEXT_CHARS, MAX_TOOL_INPUT_CHARS, MAX_TOOL_OUTPUT_CHARS, normalizeTranscript } from './builder/transcript.js';
import { detectProvider, extractUrl, extractUrlOutsideCode, transformUrl, isShortLink } from './embeds/providers.js';
import { buildColorMessage, rolesToSwap, sortColorRoles } from './colors.js';
import { CLIENT_INTENTS, CLIENT_PARTIALS } from './discord.js';

const dir = mkdtempSync(join(tmpdir(), 'bojan-smoke-'));
const db = new BotDatabase(join(dir, 'test.db'));

const G = 'guild1';
const now = Date.now();
const H = 3_600_000;
const D = 24 * H;

// Fake messages: alice 10 this week, bob 5 this week, carol 3 last week, dave 1 long ago
db.recordMessage(G, 'c1', 'alice', now - 1 * H, 'a0');
for (let i = 0; i < 9; i++) db.recordMessage(G, 'c1', 'alice', now - (2 + i) * H, `a${i + 1}`);
for (let i = 0; i < 5; i++) db.recordMessage(G, 'c1', 'bob', now - (3 + i) * H, `b${i}`);
for (let i = 0; i < 3; i++) db.recordMessage(G, 'c1', 'carol', now - 8 * D - i * H, `c${i}`);
db.recordMessage(G, 'c1', 'dave', now - 40 * D, 'd0');

let failures = 0;
function check(name: string, cond: boolean, detail = ''): void {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (!cond) failures++;
}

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

const week = lastWeekBounds('UTC');
const curWeek = currentWeekBounds('UTC');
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

const s = db.getSettings(G);
check('default settings', s.weeklyEnabled && s.weeklyDay === 1 && s.weeklyHour === 9 && s.timezone === 'UTC' && s.embedChannels.length === 0);
check('default challenge channel', s.challengeChannelId === null);
check('default challenge nudge settings', s.challengeNudgeEnabled && s.challengeNudgeIdleHours === 24 && s.challengeNudgeRepeatHours === 2 && s.challengeNudgeText === '');
db.saveSettings({ ...s, statsChannelId: 'chan9', weeklyDay: 5, weeklyHour: 18, timezone: 'Europe/Ljubljana', embedChannels: ['c1', 'c2'], challengeChannelId: 'ch9', challengeNudgeEnabled: false, challengeNudgeIdleHours: 12, challengeNudgeRepeatHours: 3, challengeNudgeText: 'Wake up {user}' });
const s2 = db.getSettings(G);
check('settings roundtrip', s2.statsChannelId === 'chan9' && s2.weeklyDay === 5 && s2.weeklyHour === 18 && s2.timezone === 'Europe/Ljubljana' && s2.embedChannels.join() === 'c1,c2' && s2.challengeChannelId === 'ch9');
check('settings roundtrip: challenge nudges', s2.challengeNudgeEnabled === false && s2.challengeNudgeIdleHours === 12 && s2.challengeNudgeRepeatHours === 3 && s2.challengeNudgeText === 'Wake up {user}');
const rawSettings = new DatabaseSync(join(dir, 'test.db'));
rawSettings.prepare('UPDATE settings SET embed_channels = ? WHERE guild_id = ?').run('{not json', G);
rawSettings.close();
check('settings tolerate invalid embed_channels JSON', db.getSettings(G).embedChannels.length === 0);
check('default leveling settings', s.levelingEnabled && s.levelupChannelId === null);

// ---- challenge inactivity nudges ---------------------------------------
const nudgeCfg = { enabled: true, idleHours: 24, repeatHours: 2, text: '' };
const nudgeT0 = 10_000_000;
const nudgeBase = nextNudge(null, { 1: 0 }, nudgeT0, nudgeCfg);
check('nudge: first check only records a baseline', nudgeBase.nudge === null && nudgeBase.state.lastActiveAt === nudgeT0 && nudgeBase.state.lastNudgeAt === null && nudgeBase.state.nudgeCount === 0);
const nudge23 = nextNudge(nudgeBase.state, { 1: 0 }, nudgeT0 + 23 * HOUR_MS, nudgeCfg);
check('nudge: nothing after 23 idle hours', nudge23.nudge === null && nudge23.state.lastActiveAt === nudgeT0);
const nudge24 = nextNudge(nudgeBase.state, { 1: 0 }, nudgeT0 + 24 * HOUR_MS, nudgeCfg);
check('nudge: first ping after 24 idle hours', nudge24.nudge?.count === 1 && nudge24.nudge?.idleMs === 24 * HOUR_MS && nudge24.state.lastNudgeAt === nudgeT0 + 24 * HOUR_MS && nudge24.state.lastActiveAt === nudgeT0);
const nudge25 = nextNudge(nudge24.state, { 1: 0 }, nudgeT0 + 25 * HOUR_MS, nudgeCfg);
check('nudge: no double ping before the repeat window', nudge25.nudge === null && nudge25.state.nudgeCount === 1);
const nudge26 = nextNudge(nudge24.state, { 1: 0 }, nudgeT0 + 26 * HOUR_MS, nudgeCfg);
check('nudge: repeats after 2 hours with an incremented count', nudge26.nudge?.count === 2 && nudge26.state.lastNudgeAt === nudgeT0 + 26 * HOUR_MS);
const nudgeMoved = nextNudge(nudge24.state, { 1: 7 }, nudgeT0 + 27 * HOUR_MS, nudgeCfg);
check('nudge: progress clears the idle timer and the count', nudgeMoved.nudge === null && nudgeMoved.state.lastActiveAt === nudgeT0 + 27 * HOUR_MS && nudgeMoved.state.lastNudgeAt === null && nudgeMoved.state.nudgeCount === 0 && nudgeMoved.state.snapshot[1] === 7);
const nudgePrev = nextNudge(nudgeBase.state, { 1: 5 }, nudgeT0 + HOUR_MS, nudgeCfg);
const nudgeDown = nextNudge(nudgePrev.state, { 1: 4 }, nudgeT0 + 24 * HOUR_MS, nudgeCfg);
check('nudge: a decrease does not count as progress', nudgeDown.nudge === null && nudgeDown.state.lastActiveAt === nudgeT0 + HOUR_MS && nudgeDown.state.snapshot[1] === 4);
check('snapshotMoved: increases only, per goal', snapshotMoved({ 1: 5 }, { 1: 5, 2: 0 }) === false && snapshotMoved({ 1: 5 }, { 1: 4 }) === false && snapshotMoved({ 1: 5 }, { 1: 6 }) === true && snapshotMoved({}, { 3: 1 }) === true);
check('parseSnapshot: numbers only, malformed -> empty', JSON.stringify(parseSnapshot('{"2":5,"x":3,"1":"a","0":9}')) === '{"2":5}' && JSON.stringify(parseSnapshot('nope')) === '{}' && JSON.stringify(parseSnapshot('[1]')) === '{}' && JSON.stringify(parseSnapshot(null)) === '{}');
check('parseNudgeText: trims, caps and falls back', parseNudgeText('  hi there  ') === 'hi there' && parseNudgeText('   ') === DEFAULT_NUDGE_TEXT && parseNudgeText(null) === DEFAULT_NUDGE_TEXT && parseNudgeText('x'.repeat(600)).length === 500);
check('parseNudgeSettings: clamps hours, keeps booleans and text', JSON.stringify(parseNudgeSettings({ enabled: '1', idleHours: '200', repeatHours: '0', text: ' yo ' })) === JSON.stringify({ enabled: true, idleHours: 168, repeatHours: 1, text: 'yo' }) &&
  JSON.stringify(parseNudgeSettings({ enabled: 0, idleHours: 'x', repeatHours: 99 }, nudgeCfg)) === JSON.stringify({ enabled: false, idleHours: 24, repeatHours: 24, text: '' }));
const nudgeRendered = renderNudgeText('{user} · {name} · {challenge} · {goals} · {hours}h · #{count}', { userId: 'u1', name: 'Ann', challenge: 'Push-ups', goals: 'Push-ups 120', hours: 26, count: 2 });
check('renderNudgeText: placeholders and mention', nudgeRendered === '<@u1> · Ann · Push-ups · Push-ups 120 · 26h · #2');
check('renderNudgeText: empty template uses the default, output capped', renderNudgeText('', { userId: 'u1', name: 'A', challenge: 'C', goals: 'g', hours: 1, count: 1 }).includes('<@u1>') && renderNudgeText('x'.repeat(3000), { userId: 'u1', name: 'A', challenge: 'C', goals: 'g', hours: 1, count: 1 }).length === 1900);
const nudgeChallenge = db.createChallenge({ guildId: G, name: 'Nudge test', description: '', metric: 'messages', activityName: null, target: 0, startsAt: now, endsAt: now + 86_400_000, channelId: 'c1', rewardRoleId: null, createdBy: 'alice' }, now);
db.saveChallengeNudge({ challengeId: nudgeChallenge.id, userId: 'alice', lastActiveAt: now, lastNudgeAt: null, nudgeCount: 0, snapshot: '{"1":2}' });
const nudgeRow = db.challengeNudges(nudgeChallenge.id).find((r) => r.userId === 'alice');
check('nudge DB: row roundtrip', nudgeRow?.lastActiveAt === now && nudgeRow?.lastNudgeAt === null && nudgeRow?.snapshot === '{"1":2}');
db.saveChallengeNudge({ challengeId: nudgeChallenge.id, userId: 'alice', lastActiveAt: now, lastNudgeAt: now + 1000, nudgeCount: 1, snapshot: '{}' });
const nudgeUpsert = db.challengeNudges(nudgeChallenge.id);
check('nudge DB: upsert keeps one row per member', nudgeUpsert.length === 1 && nudgeUpsert[0]?.lastNudgeAt === now + 1000 && nudgeUpsert[0]?.nudgeCount === 1);
check('nudge DB: delete removes one member', db.deleteChallengeNudge(nudgeChallenge.id, 'alice') && db.challengeNudges(nudgeChallenge.id).length === 0);
db.saveChallengeNudge({ challengeId: nudgeChallenge.id, userId: 'alice', lastActiveAt: now, lastNudgeAt: null, nudgeCount: 0, snapshot: '{}' });
db.saveChallengeNudge({ challengeId: nudgeChallenge.id, userId: 'bob', lastActiveAt: now, lastNudgeAt: null, nudgeCount: 0, snapshot: '{}' });
db.clearChallengeNudges(nudgeChallenge.id);
check('nudge DB: clear empties the challenge; deleting the challenge cascades', db.challengeNudges(nudgeChallenge.id).length === 0);
db.saveChallengeNudge({ challengeId: nudgeChallenge.id, userId: 'alice', lastActiveAt: now, lastNudgeAt: null, nudgeCount: 0, snapshot: '{}' });
db.deleteChallenge(nudgeChallenge.id);
check('nudge DB: deleting the challenge removes its nudge rows', db.challengeNudges(nudgeChallenge.id).length === 0);
check('nudge event label and text', CHALLENGE_EVENT_LABELS.nudge === 'Nudged' && challengeEventText('nudge', 'Ann', '#2 · 26h idle') === 'Ann nudged · #2 · 26h idle');

// ---- leveling (MEE6-style XP) ------------------------------------------
check('level thresholds', totalXpForLevel(0) === 0 && totalXpForLevel(1) === 100 && totalXpForLevel(2) === 300 && totalXpForLevel(3) === 600);
check('level from xp', levelFromXp(0) === 0 && levelFromXp(99) === 0 && levelFromXp(100) === 1 && levelFromXp(599) === 2 && levelFromXp(600) === 3);
let levelRoundTrip = true;
for (const xp of [0, 5, 99, 100, 101, 299, 300, 599, 600, 12345, 1_000_000, 10_000_000]) {
  const l = levelFromXp(xp);
  if (totalXpForLevel(l) > xp || totalXpForLevel(l + 1) <= xp) levelRoundTrip = false;
}
check('level/xp round trip', levelRoundTrip);
let levelCostsGrow = true;
for (let l = 1; l < 50; l++) {
  if (totalXpForLevel(l + 1) - totalXpForLevel(l) <= totalXpForLevel(l) - totalXpForLevel(l - 1)) levelCostsGrow = false;
}
check('each level costs more xp than the previous', levelCostsGrow);
check('xp roll bounds', rollXp(() => 0) === 5 && rollXp(() => 0.999999) === 10);
const prog = levelProgress(650);
check('level progress', prog.level === 3 && prog.intoLevel === 50 && prog.needed === 350 && prog.nextLevelXp === 1000, JSON.stringify(prog));
check(
  'level tag',
  levelTag(null) === null &&
    levelTag(0) === 'lvl 0 · 0/100' &&
    levelTag(100) === 'lvl 1 · 0/200' &&
    levelTag(600) === 'lvl 3 · 0/400' && // exactly at a level boundary: progress restarts from 0
    levelTag(650) === 'lvl 3 · 50/400' &&
    levelTag(242_000) === 'lvl 69 · 500/7,000',
  `${levelTag(242_000)}`,
);
check(
  'steam level badge colours cycle every 10 levels in each 100 band',
  steamLevelColors(0).from === steamLevelColors(9).from &&
    steamLevelColors(10).from !== steamLevelColors(9).from &&
    steamLevelColors(69).from === '#7d5fb8' &&
    steamLevelColors(69).to === '#4f3a86' &&
    steamLevelColors(100).from === steamLevelColors(0).from &&
    steamLevelColors(190).from === steamLevelColors(90).from &&
    steamLevelColors(90).from === '#a89536' &&
    steamLevelColors(500).from === steamLevelColors(0).from &&
    steamLevelColors(-5).from === steamLevelColors(0).from,
  JSON.stringify(steamLevelColors(69)),
);
check(
  'steam level badge shape changes every 100 levels',
  steamLevelShape(0) === 'circle' &&
    steamLevelShape(99) === 'circle' &&
    steamLevelShape(100) === 'hex' &&
    steamLevelShape(199) === 'hex' &&
    steamLevelShape(200) === 'squircle' &&
    steamLevelShape(800) === 'bevel' &&
    steamLevelShape(5000) === 'bevel' &&
    steamLevelShape(-5) === 'circle',
  `${steamLevelShape(0)} ${steamLevelShape(100)} ${steamLevelShape(200)} ${steamLevelShape(5000)}`,
);
check(
  'steam level badge outlines cover every shape',
  STEAM_LEVEL_SHAPES.every((s) => !!STEAM_LEVEL_OUTLINES[s]) &&
    steamLevelOutline(0).tag === 'circle' &&
    steamLevelOutline(200).tag === 'rect' &&
    steamLevelOutline(100).tag === 'polygon' &&
    steamLevelOutline(-5).tag === 'circle',
  JSON.stringify(steamLevelOutline(100)),
);
const badgeMarkup = levelBadge(69);
check(
  'level badge is a hollow SVG outline',
  badgeMarkup.startsWith('<svg class="levelbadge" viewBox="0 0 52 52"') &&
    badgeMarkup.includes('fill="none"') &&
    badgeMarkup.includes('stroke="currentColor"') &&
    badgeMarkup.includes('stroke-width="3"') &&
    !badgeMarkup.includes('linear-gradient') &&
    !badgeMarkup.includes('radial-gradient'),
  badgeMarkup,
);
check(
  'level badge centers the level number in the circle',
  /<text x="26" y="26"[^>]*text-anchor="middle"/.test(badgeMarkup) && badgeMarkup.includes('dominant-baseline="central"'),
  badgeMarkup,
);
check(
  'level badge shrinks the font for long level numbers',
  levelBadge(1050).includes('data-len="4"') &&
    levelBadge(1050).includes('font-size="12"') &&
    /<text x="26" y="26"[^>]*text-anchor="middle"/.test(levelBadge(1050)) &&
    levelBadge(1050).includes('dominant-baseline="central"'),
  levelBadge(1050),
);
const x1 = awardMessageXp(db, G, 'gamer', now);
check('first message earns 5-10 xp', x1 !== null && x1.xpGained >= 5 && x1.xpGained <= 10 && x1.xp === x1.xpGained && x1.newLevel === 0 && !x1.leveledUp, JSON.stringify(x1));
check('no xp row for a stranger', db.getUserXp(G, 'stranger') === null);
check('cooldown blocks a second award', awardMessageXp(db, G, 'gamer', now + 5_000) === null);
const x3 = awardMessageXp(db, G, 'gamer', now + XP_COOLDOWN_MS + 5_000);
check('xp accrues after the cooldown', x3 !== null && x1 !== null && x3.xp === x1.xp + x3.xpGained && !x3.leveledUp, JSON.stringify({ x1, x3 }));
// 95 xp is exactly one roll (5-10) short of level 1 (100 xp)
db.addUserXp(G, 'speedrunner', 95, now);
const up = awardMessageXp(db, G, 'speedrunner', now + XP_COOLDOWN_MS + 6_000);
check('level-up detected at the crossing', up !== null && up.leveledUp && up.newLevel === 1 && up.xp >= 100 && up.xp <= 105, JSON.stringify(up));
const up2 = awardMessageXp(db, G, 'speedrunner', now + 2 * XP_COOLDOWN_MS + 7_000);
check('no level-up without a crossing', up2 !== null && !up2.leveledUp && up2.newLevel === 1, JSON.stringify(up2));
const xpTotals = db.getUserXpTotals(G);
check(
  'xp totals map matches per-user rows',
  xpTotals.gamer === db.getUserXp(G, 'gamer')?.xp && xpTotals.speedrunner === db.getUserXp(G, 'speedrunner')?.xp && xpTotals.stranger === undefined && Object.keys(xpTotals).length === 2,
  JSON.stringify(xpTotals),
);
db.saveSettings({ ...s2, levelingEnabled: false, levelupChannelId: 'chan-lvl' });
const s4 = db.getSettings(G);
check('leveling settings roundtrip', s4.levelingEnabled === false && s4.levelupChannelId === 'chan-lvl');
const lvlData = { userId: 'u1', username: 'gamer', level: 3, xp: 650, nextLevelXp: 1000 };
const lvlMsg = buildLevelUpMessage(lvlData);
const lvlJson = JSON.stringify(lvlMsg.components.map((c) => c.toJSON()));
check(
  'level-up message is V2 with no pings',
  (lvlMsg.flags & MessageFlags.IsComponentsV2) !== 0 && lvlMsg.components.length === 1 && lvlMsg.allowedMentions.parse.length === 0 && lvlJson.includes('<@u1>') && lvlJson.includes('level 3') && !('embeds' in lvlMsg),
);
check('level-up text fits the text budget', levelUpText(lvlData).length < 4000);

// ---- reaction XP (1% chance, level + 1 XP per win) ------------------------
check('react xp amount is level + 1', reactXpAmount(0) === 1 && reactXpAmount(3) === 4 && reactXpAmount(49) === 50);
check('react xp chance is 1%', REACT_XP_CHANCE === 0.01);
check(
  'missed react roll awards nothing and writes no row',
  awardReactionXp(db, G, 'reactor', now, () => 0.5) === null && awardReactionXp(db, G, 'reactor', now, () => 0.01) === null && db.getUserXp(G, 'reactor') === null,
);
const rWin = awardReactionXp(db, G, 'reactor', now + 1_000, () => 0);
check('first winning react awards level + 1 xp', rWin !== null && rWin.xpGained === 1 && rWin.xp === 1 && rWin.newLevel === 0 && !rWin.leveledUp, JSON.stringify(rWin));
const rWin2 = awardReactionXp(db, G, 'reactor', now + 2_000, () => 0.001);
check('react xp has no cooldown', rWin2 !== null && rWin !== null && rWin2.xp === 2 && rWin2.xpGained === 1 && !rWin2.leveledUp, JSON.stringify(rWin2));
db.addUserXp(G, 'reactorLucky', 99, now); // 1 xp short of level 1 (100 xp)
const rUp = awardReactionXp(db, G, 'reactorLucky', now + 3_000, () => 0.009);
check('react level-up detected at the crossing', rUp !== null && rUp.leveledUp && rUp.newLevel === 1 && rUp.xp === 100 && rUp.xpGained === 1, JSON.stringify(rUp));
db.addUserXp(G, 'reactorGrind', totalXpForLevel(49), now);
const rHigh = awardReactionXp(db, G, 'reactorGrind', now + 4_000, () => 0);
check('level 49 member wins 50 xp per react', rHigh !== null && rHigh.xpGained === 50 && rHigh.xp === totalXpForLevel(49) + 50 && rHigh.newLevel === 49 && !rHigh.leveledUp, JSON.stringify(rHigh));
const rWin3 = awardReactionXp(db, G, 'gamer', now + 5 * XP_COOLDOWN_MS, () => 0);
check(
  'react win refreshes the message xp window',
  rWin3 !== null && rWin3.xpGained === 1 && awardMessageXp(db, G, 'gamer', now + 5 * XP_COOLDOWN_MS + 5_000) === null,
  JSON.stringify(rWin3),
);


// ---- weekend double XP (Sat/Sun in the guild time zone) -------------------
// Fixed instants: 2026-12-05 Sat, 2026-12-06 Sun, 2026-12-07 Mon (UTC).
const SAT_TS = Date.parse('2026-12-05T12:00:00Z');
const SUN_TS = Date.parse('2026-12-06T12:00:00Z');
const MON_TS = Date.parse('2026-12-07T12:00:00Z');
check(
  'weekend multiplier is 2 on Sat/Sun and 1 on Mon',
  weekendXpMultiplier('UTC', SAT_TS) === 2 && weekendXpMultiplier('UTC', SUN_TS) === 2 && weekendXpMultiplier('UTC', MON_TS) === 1,
);
check('doubled xp roll spans 10-20', rollXp(() => 0, 2) === 10 && rollXp(() => 0.999, 2) === 20);
const wSat = awardMessageXp(db, G, 'weekendMsg', SAT_TS, 'UTC');
check('weekend message earns 10-20 xp', wSat !== null && wSat.xpGained >= 10 && wSat.xpGained <= 20, JSON.stringify(wSat));
check('weekend message cooldown still 30s', awardMessageXp(db, G, 'weekendMsg', SAT_TS + 5_000, 'UTC') === null);
const wMon = awardMessageXp(db, G, 'weekdayMsg', MON_TS, 'UTC');
check('weekday message still earns 5-10 xp', wMon !== null && wMon.xpGained >= 5 && wMon.xpGained <= 10, JSON.stringify(wMon));
db.addUserXp(G, 'weekendReact', 3, SAT_TS);
const wReact = awardReactionXp(db, G, 'weekendReact', SAT_TS, () => 0, 'UTC');
check('weekend reaction xp is doubled', wReact !== null && wReact.xpGained === 2 && wReact.xp === 5, JSON.stringify(wReact));
db.addUserXp(G, 'weekendReact3', totalXpForLevel(3), SAT_TS);
const wReact3 = awardReactionXp(db, G, 'weekendReact3', SUN_TS, () => 0, 'UTC');
check('level 3 weekend reaction earns 8 xp', wReact3 !== null && wReact3.xpGained === 8, JSON.stringify(wReact3));
check(
  'weekend missed react roll still writes nothing',
  awardReactionXp(db, G, 'weekendMiss', SAT_TS, () => 0.5, 'UTC') === null && db.getUserXp(G, 'weekendMiss') === null,
);

// ---- voice XP (10 xp per 10 min in voice) --------------------------------
check('voice xp blocks: partial blocks are dropped', voiceXpBlocks(0) === 0 && voiceXpBlocks(599_999) === 0 && voiceXpBlocks(VOICE_XP_BLOCK_MS) === 1 && voiceXpBlocks(1_800_000) === 3);
db.recordVoiceState(G, 'voiceGuy', 'vc1', now);
const voiceOpen = db.openVoiceSessions(G).find((r) => r.userId === 'voiceGuy');
check('voice session starts with no awarded blocks', voiceOpen !== undefined && voiceOpen.channelId === 'vc1' && voiceOpen.awardedBlocks === 0, JSON.stringify(voiceOpen));
check('no voice xp before a full block', voiceOpen !== undefined && awardVoiceXp(db, G, 'voiceGuy', voiceOpen, now + 599_999) === null);
const voiceOpen2 = db.openVoiceSessions(G).find((r) => r.userId === 'voiceGuy');
const vFirst = voiceOpen2 ? awardVoiceXp(db, G, 'voiceGuy', voiceOpen2, now + 600_000) : null;
check('10 xp at the first complete block', vFirst !== null && vFirst.xpGained === 10 && vFirst.xp === 10 && !vFirst.leveledUp, JSON.stringify(vFirst));
const voiceOpen3 = db.openVoiceSessions(G).find((r) => r.userId === 'voiceGuy');
check('a paid block is not paid twice', voiceOpen3 !== undefined && voiceOpen3.awardedBlocks === 1 && awardVoiceXp(db, G, 'voiceGuy', voiceOpen3, now + 600_000) === null);
const voiceOpen4 = db.openVoiceSessions(G).find((r) => r.userId === 'voiceGuy');
const vLate = voiceOpen4 ? awardVoiceXp(db, G, 'voiceGuy', voiceOpen4, now + 1_860_000) : null;
check('late blocks pay the missed ones', vLate !== null && vLate.xpGained === 20 && vLate.xp === 30, JSON.stringify(vLate));
db.addUserXp(G, 'voiceLucky', 95, now); // 5 xp short of level 1
db.recordVoiceState(G, 'voiceLucky', 'vc1', now);
const voiceLucky = db.openVoiceSessions(G).find((r) => r.userId === 'voiceLucky');
const vUp = voiceLucky ? awardVoiceXp(db, G, 'voiceLucky', voiceLucky, now + 600_000) : null;
check('voice xp level-up detected at the crossing', vUp !== null && vUp.leveledUp && vUp.newLevel === 1 && vUp.xp === 105, JSON.stringify(vUp));
check('voice xp needs 2+ members', !voiceXpEligible(0) && !voiceXpEligible(1) && voiceXpEligible(2) && voiceXpEligible(3));
{
  const hc = humansPerChannel([
    { channelId: 'v1', bot: false },
    { channelId: 'v1', bot: true },
    { channelId: 'v1', bot: false },
    { channelId: null, bot: false },
    { channelId: 'v2', bot: false },
    { channelId: 'v3', bot: true },
  ]);
  check('humansPerChannel: bots and null channels excluded', hc.get('v1') === 2 && !hc.has('v3') && hc.size === 2);
  check('humansPerChannel: channels counted separately', hc.get('v2') === 1);
  check('humansPerChannel: empty input -> empty map', humansPerChannel([]).size === 0);
}
// solo time is not banked: the elapsed block is skipped without XP
db.recordVoiceState(G, 'voiceSolo', 'vcSolo', now);
const soloOpen = db.openVoiceSessions(G).find((r) => r.userId === 'voiceSolo');
check('solo voice block awards no xp', soloOpen !== undefined && awardVoiceXp(db, G, 'voiceSolo', soloOpen, now + 600_000, false) === null);
const soloOpen2 = db.openVoiceSessions(G).find((r) => r.userId === 'voiceSolo');
check(
  'solo voice block advances the cursor without xp',
  soloOpen2 !== undefined && soloOpen2.awardedBlocks === 1 && (db.getUserXp(G, 'voiceSolo')?.xp ?? 0) === 0,
  JSON.stringify(soloOpen2),
);
const vSolo = soloOpen2 ? awardVoiceXp(db, G, 'voiceSolo', soloOpen2, now + 1_200_000) : null;
check('only blocks after joining pay xp', vSolo !== null && vSolo.xpGained === 10 && vSolo.xp === 10, JSON.stringify(vSolo));
const soloOpen3 = db.openVoiceSessions(G).find((r) => r.userId === 'voiceSolo');
check('an eligible block is recorded once', soloOpen3 !== undefined && soloOpen3.awardedBlocks === 2 && awardVoiceXp(db, G, 'voiceSolo', soloOpen3, now + 1_200_000) === null);
db.recordVoiceState(G, 'voiceGuy', null, now + 2_000_000);
check('closed voice session drops out of the ticker', !db.openVoiceSessions(G).some((r) => r.userId === 'voiceGuy'));

// ---- one-time XP backfill (/backfill xp) ---------------------------------
// G has 21 recorded messages (alice 10, bob 5, carol 3, dave 1, erin 2).
// alice gets 50 earned XP first, gamer/speedrunner have roll XP but no messages.
db.recordMessage('guild2', 'c1', 'alice', now, 'g2a');
db.recordMessage('guild2', 'c1', 'alice', now + 1, 'g2b');
const bfTs = now + 3 * XP_COOLDOWN_MS;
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
db.recordReaction({ guildId: G, channelId: 'c1', messageId: 'a0', authorId: 'alice', reactorId: 'bob', emojiKey: '👍', emojiLabel: '👍', ts: now }); // duplicate add
check('reaction dedup', db.countReactions(G) === 4, `got ${db.countReactions(G)}`);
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

// Weekly recap data: last week's messages spread over 7 days across two channels,
// plus last-week reactions with known givers/receivers
const lwk = lastWeekBounds('UTC');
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

// Weekly message (Components V2) + PNG chart
const sampleDays = [0, 763, 1171, 639, 755, 164, 98].map((count, i) => ({ label: `${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][i]} ${16 + i}`, count }));
const png = renderDailyChart(sampleDays);
writeFileSync('/tmp/bojan-weekly-chart.png', png);
check('chart is PNG', png.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), `${png.length} bytes`);
check('chart handles all-zero data', renderDailyChart(sampleDays.map((d) => ({ ...d, count: 0 }))).length > 0);
const weekly = buildWeeklyStatsMessage({
  week: lwk, timeZone: 'UTC', weekTotal: 31, weekReactions: 3, activeMembers: 4, total: 21,
  topMessagers: db.topUsers(G, 5, lwk.start, lwk.end), topChannels: chans, topGiven: given, topReceived: received, perDay,
  guildIconUrl: 'https://example.com/icon.png',
});
const weeklyJson = JSON.stringify(weekly.components.map((c) => c.toJSON()));
writeFileSync('/tmp/bojan-weekly-payload.json', JSON.stringify(weekly.components.map((c) => c.toJSON()), null, 2));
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

// Weekly awards
{
  const AG = 'awards-guild';
  const t0 = 1_000_000;
  const rx = (messageId: string, authorId: string, reactorId: string, ts: number, emoji = '👍'): void =>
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
  console.log(`Awards content:\n${awText}`);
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
writeFileSync('/tmp/bojan-activity-chart.png', (actFile as unknown as { attachment: Buffer }).attachment);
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

// timezone math: 2026-11-18 is a Wednesday; week key should be Monday 2026-11-16
const wk = weekKey('Europe/Ljubljana', new Date('2026-11-18T12:00:00Z'));
check('weekKey Ljubljana', wk === '2026-11-16', wk);
const lw = lastWeekBounds('Europe/Ljubljana', new Date('2026-11-18T12:00:00Z'));
check('lastWeek label', weekRangeLabel(lw, 'Europe/Ljubljana') === '9 Nov – 15 Nov 2026', weekRangeLabel(lw, 'Europe/Ljubljana'));
// Ljubljana is UTC+1 in November: Monday 2026-11-09 00:00 local == 2026-11-08 23:00 UTC
check('zonedToUtcMs', new Date(zonedToUtcMs('Europe/Ljubljana', 2026, 11, 9)).toISOString() === '2026-11-08T23:00:00.000Z', new Date(zonedToUtcMs('Europe/Ljubljana', 2026, 11, 9)).toISOString());
// summer: UTC+2
const summer = zonedToUtcMs('Europe/Ljubljana', 2026, 7, 1);
check('zonedToUtcMs DST', new Date(summer).toISOString() === '2026-06-30T22:00:00.000Z', new Date(summer).toISOString());
check('currentWeekBounds', currentWeekBounds('UTC', new Date('2026-11-18T12:00:00Z')).key === '2026-11-16');
// isWeeklyDue: Monday 10:00 Ljubljana (UTC+1 in Nov) == 09:00 UTC; weeklyDay 1 = Monday
{
  const tz = 'Europe/Ljubljana';
  const d = (s: string): Date => new Date(s);
  check('isWeeklyDue before time', !isWeeklyDue(tz, 1, 10, d('2026-11-23T08:59:00Z'), '2026-11-16'));
  check('isWeeklyDue at hour', isWeeklyDue(tz, 1, 10, d('2026-11-23T09:00:00Z'), '2026-11-16'));
  check('isWeeklyDue catch-up Wednesday', isWeeklyDue(tz, 1, 10, d('2026-11-25T15:00:00Z'), '2026-11-16'));
  check('isWeeklyDue already sent', !isWeeklyDue(tz, 1, 10, d('2026-11-25T15:00:00Z'), '2026-11-23'));
  check('isWeeklyDue never sent', isWeeklyDue(tz, 1, 10, d('2026-11-23T09:30:00Z'), null));
  // Sunday schedule: last day of the Monday-based week (2026-11-29 10:00 local == 09:00 UTC)
  check('isWeeklyDue Sunday before', !isWeeklyDue(tz, 0, 10, d('2026-11-29T08:59:00Z'), '2026-11-16'));
  check('isWeeklyDue Sunday mid-week not due', !isWeeklyDue(tz, 0, 10, d('2026-11-25T15:00:00Z'), '2026-11-16'));
  check('isWeeklyDue Sunday at hour', isWeeklyDue(tz, 0, 10, d('2026-11-29T09:00:00Z'), '2026-11-16'));
}
const sod = new Date(startOfDay('Europe/Ljubljana', new Date('2026-11-23T10:30:00Z'))).toISOString();
check('startOfDay Ljubljana', sod === '2026-11-22T23:00:00.000Z', sod);

// countMessages with a lone bound (deterministic: own guild, fixed timestamps)
const GB = 'guild-bounds';
db.recordMessage(GB, 'c1', 'u', 1000, 'x0');
db.recordMessage(GB, 'c1', 'u', 2000, 'x1');
db.recordMessage(GB, 'c1', 'u', 3000, 'x2');
check('countMessages lone fromTs', db.countMessages(GB, 2000) === 2, `got ${db.countMessages(GB, 2000)}`);
check('countMessages lone toTs', db.countMessages(GB, undefined, 2000) === 1, `got ${db.countMessages(GB, undefined, 2000)}`);
check('countMessages both bounds', db.countMessages(GB, 1000, 3000) === 2, `got ${db.countMessages(GB, 1000, 3000)}`);
check('countMessages no bounds', db.countMessages(GB) === 3, `got ${db.countMessages(GB)}`);

check('extractUrl', extractUrl('check this https://x.com/foo/status/123 out') === 'https://x.com/foo/status/123');
check('extractUrl strips punctuation', extractUrl('look https://youtu.be/abc123.') === 'https://youtu.be/abc123');
check('url in inline code ignored', extractUrlOutsideCode('see `https://x.com/foo/status/123` lol') === null);
check('url in code block ignored', extractUrlOutsideCode('```\nhttps://x.com/foo/status/123\n```') === null);
check('url outside code found', extractUrlOutsideCode('ahoj https://x.com/foo/status/123 `code`') === 'https://x.com/foo/status/123');
check('bare url found', extractUrlOutsideCode('https://x.com/foo/status/123') === 'https://x.com/foo/status/123');
check('code url plus real url', extractUrlOutsideCode('`https://x.com/a/status/1` and https://vm.tiktok.com/ZN8aa1dqy/') === 'https://vm.tiktok.com/ZN8aa1dqy/');
check('detect x', detectProvider('https://x.com/foo/status/123')?.name === 'x');
check('detect twitter', detectProvider('https://twitter.com/foo/status/123')?.name === 'x');
check('detect mobile.twitter', detectProvider('https://mobile.twitter.com/foo/status/123')?.name === 'x');
check('detect tiktok', detectProvider('https://www.tiktok.com/@foo/video/7312345678901234567')?.name === 'tiktok');
check('detect tiktok share link (vm.)', detectProvider('https://vm.tiktok.com/ZN8aa1dqy/')?.name === 'tiktok');
check('detect instagram', detectProvider('https://www.instagram.com/reel/ABC123/')?.name === 'instagram');
check('detect instagr.am', detectProvider('https://instagr.am/p/ABC123/')?.name === 'instagram');
check('detect reddit', detectProvider('https://www.reddit.com/r/test/comments/abc123/title/')?.name === 'reddit');
check('short link flags', isShortLink('https://vm.tiktok.com/ZN8aa1dqy/') && isShortLink('https://t.co/abc123') && !isShortLink('https://www.tiktok.com/@foo/video/123') && !isShortLink('https://x.com/a/status/1'));
check('ignore youtube (native embed)', detectProvider('https://youtu.be/dQw4w9WgXcQ') === null);
check('ignore spotify (native embed)', detectProvider('https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC') === null);
check('ignore plain link', detectProvider('https://example.com/article') === null);

// embeddo-style mirror rewrites (path and query preserved)
check('transform x', transformUrl('https://x.com/GameJoker_/status/2122004700644200505?a=wGngWqYCkNzMmNE29c&s=20') === 'https://fxtwitter.com/GameJoker_/status/2122004700644200505?a=wGngWqYCkNzMmNE29c&s=20');
check('transform twitter', transformUrl('https://twitter.com/foo/status/123') === 'https://fxtwitter.com/foo/status/123');
check('transform instagram (www dropped, like embeddo)', transformUrl('https://www.instagram.com/reel/ABC123/') === 'https://kkinstagram.com/reel/ABC123/');
check('transform tiktok (www dropped)', transformUrl('https://www.tiktok.com/@foo/video/7312345678901234567') === 'https://kktiktok.com/@foo/video/7312345678901234567');
check('transform tiktok share link', transformUrl('https://vm.tiktok.com/ZN8aa1dqy/') === 'https://kktiktok.com/ZN8aa1dqy/');
check('transform reddit (www dropped)', transformUrl('https://www.reddit.com/r/test/comments/abc123/title/') === 'https://vxreddit.com/r/test/comments/abc123/title/');
check('no transform for plain link', transformUrl('https://example.com/a') === null);

db.close();
rmSync(dir, { recursive: true, force: true });
// ---- activity session overlap fixes ----
{
  const dir2 = mkdtempSync(join(tmpdir(), 'bojan-smoke-act-'));
  const db = new BotDatabase(join(dir2, 'test.db'));
  const MIN = 60_000;
  const T0 = Date.UTC(2026, 0, 10, 12, 0);
  const act = (details: string): { name: string; type: number; details: string | null; state: string | null; applicationId: string | null; startedAt: number | null } =>
    ({ name: 'OverlapGame', type: 0, details, state: null, applicationId: 'app1', startedAt: T0 });
  db.recordPresence(G, 'ovl', [act('m0')], T0);
  db.recordPresence(G, 'ovl', [act('m1')], T0 + 10 * MIN);
  db.recordPresence(G, 'ovl', [act('m2')], T0 + 20 * MIN);
  db.recordPresence(G, 'ovl', [act('m3')], T0 + 30 * MIN);
  db.recordPresence(G, 'ovl', [], T0 + 40 * MIN);
  const sum = db.activitySummary(G, 'ovl', 'OverlapGame', T0 + 50 * MIN);
  check('split sessions do not overlap', sum?.totalMs === 40 * MIN && sum.sessions === 4, `totalMs=${sum?.totalMs} sessions=${sum?.sessions}`);

  // Hand-inserted overlapping rows (legacy data), repaired idempotently
  const raw = new DatabaseSync(join(dir2, 'test.db'));
  const ins = raw.prepare('INSERT INTO activity_sessions (guild_id, user_id, name, type, details, state, application_id, started_at, ended_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  ins.run(G, 'rep', 'Legacy', 0, 'a', null, null, T0, T0 + 10 * MIN, T0 + 10 * MIN);
  ins.run(G, 'rep', 'Legacy', 0, 'b', null, null, T0, T0 + 20 * MIN, T0 + 20 * MIN);
  ins.run(G, 'rep', 'Legacy', 0, 'c', null, null, T0, T0 + 30 * MIN, T0 + 30 * MIN);
  raw.close();
  const before = db.activitySummary(G, 'rep', 'Legacy', T0 + H)?.totalMs ?? 0;
  const fixed1 = db.repairActivityOverlaps();
  const after = db.activitySummary(G, 'rep', 'Legacy', T0 + H)?.totalMs ?? 0;
  const fixed2 = db.repairActivityOverlaps();
  check('repair fixes overlaps', before === 60 * MIN && after === 30 * MIN && fixed1 === 2, `before=${before / MIN}m after=${after / MIN}m fixed=${fixed1}`);
  check('repair is idempotent', fixed2 === 0, `second run changed ${fixed2}`);

  // Per-day split across local midnight
  const tz = 'UTC';
  const mid = Date.UTC(2026, 0, 20);
  db.recordPresence(G, 'day', [{ name: 'Night', type: 0, details: null, state: null, applicationId: null, startedAt: mid - 2 * H }], mid - 2 * H);
  db.recordPresence(G, 'day', [], mid + 3 * H);
  const days = db.activityMinutesPerDay(G, 'day', 'Night', mid - 2 * D, mid + 2 * D, tz);
  check('session spanning midnight splits', days.length === 2 && days[0]?.count === 120 && days[1]?.count === 180, JSON.stringify(days));
  const longStart = Date.UTC(2026, 1, 1, 0);
  db.recordPresence(G, 'day', [{ name: 'Long', type: 0, details: null, state: null, applicationId: null, startedAt: longStart }], longStart);
  db.recordPresence(G, 'day', [], longStart + 30 * H);
  const longDays = db.activityMinutesPerDay(G, 'day', 'Long', longStart - D, longStart + 3 * D, tz);
  check('30h session never exceeds 1440 min/day', longDays.length === 2 && longDays[0]?.count === 1440 && longDays[1]?.count === 360 && longDays.every((d) => d.count <= 1440) && longDays.reduce((s, d) => s + d.count, 0) === 1800, JSON.stringify(longDays));
  db.close();
  rmSync(dir2, { recursive: true, force: true });
}

// ---- free games (offline fixtures) ----------------------------------------
{
  const mk = (key: string, title: string, o: Partial<FreeGame> = {}): FreeGame => ({
    key, title, description: '', store: 'steam', kind: 'game', platform: 'pc', url: `https://x/${key}`, imageUrl: null, worth: null, endsAt: null, ...o,
  });
  const fixtures: FreeGame[] = [
    mk('fs:e1', 'Free Epic Game', { store: 'epic', worth: '$19.99', imageUrl: 'https://img/w.jpg' }),
    mk('fs:1', 'Cool Game', { worth: '$4.99', endsAt: Date.UTC(2026, 10, 30, 23, 59) }),
    mk('fs:3', 'Shiny DLC', { store: 'gog', kind: 'dlc' }),
    mk('fs:4', 'Phone Game', { store: 'other', platform: 'mobile' }),
    mk('fs:6', 'Early Thing', { store: 'itch' }),
  ];
  const byKey = new Map(fixtures.map((g) => [g.key, g]));

  const defaults: FreeSettings = { guildId: G, channelId: null, pingRoleId: null, stores: [...ALL_STORES], includeDlc: false, includeBeta: false, includeMobile: false };
  const keys = (f: FreeSettings): string => filterGames(fixtures, f).map((g) => g.key).sort().join(',');
  check('filter: defaults = PC full games only', keys(defaults) === 'fs:1,fs:6,fs:e1', keys(defaults));
  check('filter: includeDlc', keys({ ...defaults, includeDlc: true }) === 'fs:1,fs:3,fs:6,fs:e1');
  check('filter: mobile', keys({ ...defaults, includeMobile: true }) === 'fs:1,fs:4,fs:6,fs:e1');
  check('filter: store disabled', keys({ ...defaults, stores: ['epic'] }) === 'fs:e1', keys({ ...defaults, stores: ['epic'] }));

  const cool = byKey.get('fs:1')!;
  check('price line', priceLine(cool).startsWith('~~$4.99~~ **FREE** until <t:') && priceLine({ ...cool, worth: null, endsAt: null }) === '**FREE**');
  const card = buildFreeGameMessage(cool, { pingRoleId: '123' });
  const cardJson = JSON.stringify(card.components.map((c) => c.toJSON()));
  check('announcement card: V2 flag, role ping, attribution, link button',
    card.flags === MessageFlags.IsComponentsV2 && cardJson.includes('<@&123>') && cardJson.includes('via FreeStuff') && cardJson.includes('Open on Steam') && JSON.stringify(card.allowedMentions) === '{"roles":["123"]}');
  const plain = buildFreeGameMessage(fixtures[0]!);
  check('announcement card: no ping → no mentions', 'parse' in plain.allowedMentions && plain.allowedMentions.parse.length === 0);

  // ---- name colours ---------------------------------------------------
  const swap = rolesToSwap(['r1', 'x'], ['r1', 'r2', 'r3'], 'r2');
  check('colors: rolesToSwap drops other colour roles and adds the chosen one', swap.remove.join() === 'r1' && swap.add.join() === 'r2');
  const same = rolesToSwap(['r2'], ['r1', 'r2'], 'r2');
  check('colors: rolesToSwap is a no-op when the colour is already worn', same.remove.length === 0 && same.add.length === 0);
  const unrelated = rolesToSwap(['x'], ['r1', 'r2'], 'r1');
  check('colors: rolesToSwap leaves unrelated roles alone', unrelated.remove.length === 0 && unrelated.add.join() === 'r1');
  check('colors: sortColorRoles by position then name',
    sortColorRoles([{ name: 'b', position: 1 }, { name: 'a', position: 3 }, { name: 'a', position: 1 }]).map((r) => `${r.name}${r.position}`).join() === 'a3,a1,b1');
  check('colors: reaction partials are enabled', CLIENT_PARTIALS.includes(Partials.Message) && CLIENT_PARTIALS.includes(Partials.Reaction));
  check('colors: reaction intent is enabled', CLIENT_INTENTS.includes(GatewayIntentBits.GuildMessageReactions));
  const colorMsg = buildColorMessage('r9');
  const colorJson = JSON.stringify(colorMsg.components.map((c) => c.toJSON()));
  check('colors: picker message is a V2 card mentioning the role without pings',
    colorMsg.flags === MessageFlags.IsComponentsV2 && colorJson.includes('<@&r9>') && JSON.stringify(colorMsg.allowedMentions) === '{"parse":[],"repliedUser":false}');

  const cdir = mkdtempSync(join(tmpdir(), 'bojan-colors-'));
  const cdb = new BotDatabase(join(cdir, 'colors.db'));
  check('colors: settings default to no channel and no roles', cdb.getColorSettings(G).channelId === null && cdb.getColorRoles(G).length === 0);
  cdb.saveColorSettings({ guildId: G, channelId: 'ch1' });
  check('colors: selection saved', cdb.saveColorSelection(G, ['r1', 'r2', 'r3']).length === 0 && cdb.getColorRoles(G).length === 3 && cdb.getColorSettings(G).channelId === 'ch1');
  cdb.setColorMessage(G, 'r1', 'm1');
  cdb.setColorMessage(G, 'r2', 'm2');
  check('colors: picker message maps back to its role',
    cdb.colorRoleForMessage(G, 'm1') === 'r1' && cdb.colorRoleForMessage(G, 'm2') === 'r2' && cdb.colorRoleForMessage(G, 'nope') === null);
  const droppedColors = cdb.saveColorSelection(G, ['r1', 'r3']);
  check('colors: unselected role is dropped with its message',
    droppedColors.length === 1 && droppedColors[0]!.roleId === 'r2' && droppedColors[0]!.messageId === 'm2' && cdb.getColorRoles(G).length === 2);
  const clearedColors = cdb.clearColorMessages(G);
  check('colors: a channel change clears stored messages',
    clearedColors.length === 1 && clearedColors[0]!.roleId === 'r1' && cdb.getColorRoles(G).every((r) => r.messageId === null));
  cdb.close();
  rmSync(cdir, { recursive: true, force: true });

  const fdir = mkdtempSync(join(tmpdir(), 'bojan-free-'));
  const fdb = new BotDatabase(join(fdir, 'free.db'));
  const fs0 = fdb.getFreeSettings(G);
  check('free settings defaults', fs0.channelId === null && fs0.stores.length === ALL_STORES.length && !fs0.includeDlc && !fs0.includeBeta && !fs0.includeMobile);
  fdb.saveFreeSettings({ ...fs0, channelId: 'ch1', pingRoleId: 'r1', stores: ['epic', 'steam'], includeDlc: true, includeBeta: true });
  const fs1 = fdb.getFreeSettings(G);
  check('free settings round-trip', fs1.channelId === 'ch1' && fs1.pingRoleId === 'r1' && fs1.stores.join() === 'epic,steam' && fs1.includeDlc && fs1.includeBeta && !fs1.includeMobile);
  fdb.saveFreeSettings({ ...fs1, channelId: null, pingRoleId: null });
  check('free settings update/clear', fdb.getFreeSettings(G).channelId === null && fdb.getFreeSettings(G).pingRoleId === null);
  check('free_posted: mark + dedupe', fdb.markFreePosted(G, ['fs:e1', 'fs:1']) === 2 && fdb.markFreePosted(G, ['fs:e1', 'fs:3']) === 1 && fdb.isFreePosted(G, 'fs:3') && !fdb.isFreePosted(G, 'fs:9') && !fdb.isFreePosted('other', 'fs:3') && fdb.countFreePosted(G) === 3);
  fdb.close();

  // beta classification
  const betaGames = [
    mk('b:101', 'Scallywags Playtest', { kind: isBetaTitle('Scallywags Playtest') ? 'beta' : 'game' }),
    mk('b:102', 'Zero King (Beta)', { kind: isBetaTitle('Zero King (Beta)') ? 'beta' : 'game' }),
    mk('b:103', 'DungeonLoot: Open Beta Has Arrived!', { kind: isBetaTitle('DungeonLoot: Open Beta Has Arrived!') ? 'beta' : 'game' }),
    mk('b:105', 'Cozy Farm'),
    mk('b:106', 'Betrayal at Club Low', { kind: isBetaTitle('Betrayal at Club Low') ? 'beta' : 'game' }),
    mk('b:107', 'Alphabet Adventure', { kind: isBetaTitle('Alphabet Adventure') ? 'beta' : 'game' }),
  ];
  const bk = new Map(betaGames.map((g) => [g.key, g]));
  check('beta: playtest/beta titles classified beta', ['b:101', 'b:102', 'b:103'].every((k) => bk.get(k)?.kind === 'beta'), betaGames.map((g) => `${g.key}=${g.kind}`).join(' '));
  check('beta: word boundary false positives stay game', bk.get('b:106')?.kind === 'game' && bk.get('b:107')?.kind === 'game' && !isBetaTitle('Betrayal at Club Low') && isBetaTitle('Foo DEMO') && isBetaTitle('Bar Test Key') && isBetaTitle('Baz Closed Beta'));
  const betaKeys = (f: FreeSettings): string => filterGames(betaGames, f).map((g) => g.key).join(',');
  check('beta: excluded by default', betaKeys(defaults) === 'b:105,b:106,b:107', betaKeys(defaults));
  check('beta: includeBeta admits them (platform rules still apply)', betaKeys({ ...defaults, includeBeta: true }).split(',').length === 6 && betaKeys({ ...defaults, includeBeta: true, stores: ['epic'] }) === '');
  check('beta: label on card', JSON.stringify(buildFreeGameMessage(bk.get('b:101')!).components.map((c) => c.toJSON())).includes('Beta / playtest'));

  rmSync(fdir, { recursive: true, force: true });

  // dashboard form parsing
  const chans = new Set(['c1', 'c2']);
  const roles = new Set(['r1']);
  const pf = parseFreeForm({ channel: 'c1', pingRole: 'r1', stores: ['steam', 'bogus', 'epic'], includeDlc: '1' }, G, chans, roles);
  check('form: parses valid input', pf.channelId === 'c1' && pf.pingRoleId === 'r1' && pf.stores.join() === 'epic,steam' && pf.includeDlc && !pf.includeBeta && !pf.includeMobile);
  const pbad = parseFreeForm({ channel: 'nope', pingRole: 'nope', stores: 'gog' }, G, chans, roles);
  check('form: unknown channel/role -> null, single store string ok', pbad.channelId === null && pbad.pingRoleId === null && pbad.stores.join() === 'gog');
  check('form: empty form = disabled, no stores', parseFreeForm({}, G, chans, roles).stores.length === 0 && parseFreeForm({}, G, chans, roles).channelId === null);
}

// ---- FreeStuff webhook ------------------------------------------------------
{
  const fsDir = mkdtempSync(join(tmpdir(), 'bojan-smoke-fs-'));
  const kp = generateKeyPairSync('ed25519');
  const pub = (kp.publicKey.export({ type: 'spki', format: 'der' }) as Buffer).toString('base64');
  const other = (generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'der' }) as Buffer).toString('base64');
  const mk = (id: string, ts: string, body: string): string => `v1a,${sign(null, Buffer.from(`${id}.${ts}.${body}`), kp.privateKey).toString('base64')}`;
  const tsNow = String(Math.floor(Date.now() / 1000));
  const tsCustom = String(Math.floor((Date.now() - 1735689600000) / 1000));
  const body = '{"type":"fsb:event:ping","timestamp":1,"data":{}}';
  const v = (o: Partial<Parameters<typeof verifyFreeStuffSignature>[0]> = {}): boolean =>
    verifyFreeStuffSignature({ publicKey: pub, id: 'w1', timestamp: tsNow, signature: mk('w1', tsNow, body), rawBody: body, ...o });
  check('freestuff sig: valid', v());
  check('freestuff sig: valid among several entries', v({ signature: `v1,abc v1a,@@@ ${mk('w1', tsNow, body)}` }));
  check('freestuff sig: tampered body', !v({ rawBody: body + ' ' }));
  check('freestuff sig: wrong key', !v({ publicKey: other }));
  check('freestuff sig: garbage key', !v({ publicKey: 'not-a-key' }));
  check('freestuff sig: missing header', !v({ signature: undefined }) && !v({ id: undefined }) && !v({ timestamp: undefined }));
  check('freestuff sig: garbled header', !v({ signature: 'garbage' }) && !v({ signature: 'v1a,' }) && !v({ signature: 'v1,' + mk('w1', tsNow, body).slice(4) }));
  const stale = String(Math.floor(Date.now() / 1000) - 3600);
  check('freestuff sig: stale timestamp rejected', !v({ timestamp: stale, signature: mk('w1', stale, body) }));
  check('freestuff ts: unix seconds accepted', freeStuffTimestampValid(tsNow));
  check('freestuff ts: custom-epoch seconds accepted', freeStuffTimestampValid(tsCustom) && v({ timestamp: tsCustom, signature: mk('w1', tsCustom, body) }));
  check('freestuff ts: garbage rejected', !freeStuffTimestampValid('abc') && !freeStuffTimestampValid('') && !freeStuffTimestampValid(undefined));
  const rg = createReplayGuard(1000);
  check('freestuff replay guard', !rg.seen('a', 0) && rg.seen('a', 500) && !rg.seen('a', 2000));

  const prod = (o: Record<string, unknown> = {}): Record<string, unknown> => ({
    id: 1, title: 'Cool Game', kind: 'game', type: 'keep', store: 'epic', flags: 0,
    prices: [{ currency: 'EUR', oldValue: 599, newValue: 0 }, { currency: 'USD', oldValue: 499, newValue: 0 }],
    images: [{ url: 'https://i/sq.png', flags: 0, priority: 9 }, { url: 'https://i/wide.png', flags: 2, priority: 1 }],
    description: [{ lang: 'de', text: 'Hallo', priority: 9 }, { lang: 'en-US', text: 'Hello', priority: 1 }],
    urls: [{ url: 'https://s/low', priority: 1 }, { url: 'https://s/high', priority: 5 }],
    until: 1800000000000, ...o,
  });
  const g1 = normalizeFreeStuffProduct(prod());
  check('freestuff normalize: keep game', !!g1 && g1.key === 'fs:1' && g1.kind === 'game' && g1.store === 'epic' && g1.platform === 'pc' && g1.url === 'https://s/high' && g1.imageUrl === 'https://i/wide.png' && g1.worth === '$4.99' && g1.endsAt === 1800000000000 && g1.description === 'Hello', JSON.stringify(g1));
  check('freestuff normalize: EUR worth when no USD', normalizeFreeStuffProduct(prod({ prices: [{ currency: 'EUR', oldValue: 599 }] }))?.worth === '€5.99');
  check('freestuff normalize: no until / no wide image / no prices', (() => { const g = normalizeFreeStuffProduct(prod({ until: 0, images: [{ url: 'x', flags: 0 }], prices: [] })); return !!g && g.endsAt === null && g.imageUrl === null && g.worth === null; })());
  check('freestuff normalize: dlc/loot/storeitem -> dlc', ['dlc', 'loot', 'storeitem'].every((k) => normalizeFreeStuffProduct(prod({ kind: k }))?.kind === 'dlc'));
  check('freestuff normalize: bundle -> game, playtest -> beta', normalizeFreeStuffProduct(prod({ kind: 'bundle' }))?.kind === 'game' && normalizeFreeStuffProduct(prod({ title: 'X Playtest Steam Key' }))?.kind === 'beta');
  check('freestuff normalize: mobile', normalizeFreeStuffProduct(prod({ type: 'mobile', store: 'gplay' }))?.platform === 'mobile' && normalizeFreeStuffProduct(prod({ urls: [{ url: 'u', platforms: ['ios'] }] }))?.platform === 'mobile');
  check('freestuff normalize: console -> null', normalizeFreeStuffProduct(prod({ store: 'playstation' })) === null && normalizeFreeStuffProduct(prod({ urls: [{ url: 'u', platforms: ['xbox'] }] })) === null && normalizeFreeStuffProduct(prod({ urls: [{ url: 'u', platforms: ['ps5'] }] })) === null);
  check('freestuff normalize: store mapping', normalizeFreeStuffProduct(prod({ store: 'ubi' }))?.store === 'ubisoft' && normalizeFreeStuffProduct(prod({ store: 'origin' }))?.store === 'ea' && normalizeFreeStuffProduct(prod({ store: 'humble' }))?.store === 'other' && normalizeFreeStuffProduct(prod({ store: 'gog' }))?.store === 'gog');
  check('freestuff normalize: skips timed/prime/gamepass/assets/unknown type', ['timed', 'prime', 'gamepass', 'playstation', 'assets', 'news', 'unknown', 'debug', 'zzz'].every((t) => normalizeFreeStuffProduct(prod({ type: t })) === null));
  check('freestuff normalize: skips TRASH / FIRSTPARTY flags', normalizeFreeStuffProduct(prod({ flags: 1 })) === null && normalizeFreeStuffProduct(prod({ flags: 16 })) === null);
  check('freestuff normalize: skips unknown kind, missing url/title/id, junk', normalizeFreeStuffProduct(prod({ kind: 'software' })) === null && normalizeFreeStuffProduct(prod({ urls: [] })) === null && normalizeFreeStuffProduct(prod({ urls: undefined })) === null && normalizeFreeStuffProduct(prod({ title: '' })) === null && normalizeFreeStuffProduct(prod({ id: undefined })) === null && normalizeFreeStuffProduct(null) === null && normalizeFreeStuffProduct('x') === null);
  const card = JSON.stringify(buildFreeGameMessage(g1!).components.map((c) => c.toJSON()));
  check('freestuff card: via FreeStuff attribution', card.includes('via FreeStuff'));

  // cross-source dedupe
  const epicCopy = { ...g1!, key: 'fs:x', title: 'COOL game!' };
  check('titleDedupeKey: same game across sources', titleDedupeKey(epicCopy) === titleDedupeKey(g1!) && titleDedupeKey(g1!) === 't:pc:epic:coolgame');
  check('titleDedupeKey: differs by store/platform/title', titleDedupeKey({ ...g1!, store: 'steam' }) !== titleDedupeKey(g1!) && titleDedupeKey({ ...g1!, platform: 'mobile' }) !== titleDedupeKey(g1!) && titleDedupeKey({ ...g1!, title: 'Other' }) !== titleDedupeKey(g1!));
  const ddb = new BotDatabase(join(fsDir, 'dedupe.db'));
  markGamesPosted(ddb, 'gd', [epicCopy]);
  check('dedupe: posted via epic -> freestuff copy counts as posted', isGamePosted(ddb, 'gd', g1!) && !isGamePosted(ddb, 'gd', { ...g1!, title: 'Another' }));

  // announce helper with fake discord objects
  const sent: unknown[] = [];
  const fakeClient = {
    guilds: { cache: new Map([['gd', { channels: { fetch: async () => ({ isSendable: () => true, send: async (m: unknown) => { sent.push(m); } }) } }]]) },
  } as never;
  const fs0: FreeSettings = { guildId: 'gd', channelId: 'ch', pingRoleId: null, stores: [...ALL_STORES], includeDlc: false, includeBeta: false, includeMobile: false };
  const fresh2 = { ...g1!, key: 'fs:2', title: 'Brand New' };
  const n = await announceInGuild(fakeClient, ddb, 'gd', fs0, [g1!, fresh2, { ...fresh2, key: 'fs:9' }]);
  check('announceInGuild: skips title-posted game, sends new once, marks both keys', n === 1 && sent.length === 1 && ddb.isFreePosted('gd', 'fs:2') && ddb.isFreePosted('gd', titleDedupeKey(fresh2)), `n=${n}`);
  check('announceInGuild: second run sends nothing', (await announceInGuild(fakeClient, ddb, 'gd', fs0, [fresh2])) === 0 && sent.length === 1);
  ddb.close();

  // real HTTP route through the Hono app
  process.env.DISCORD_TOKEN ??= 't'; process.env.CLIENT_ID ??= 'c'; process.env.CLIENT_SECRET ??= 's'; process.env.GUILD_ID ??= 'gd';
  process.env.DASHBOARD_URL ??= 'http://localhost:3000'; process.env.SESSION_SECRET ??= 'x';
  const { createWebApp, botAvatarTarget, sessionState } = await import('./web/server.js');
  {
    const REC = 15 * 60_000;
    const sess = { expiresAt: 10_000_000, checkedAt: 1_000_000 };
    check('sessionState: fresh session is valid', sessionState(sess, 1_000_000 + REC, REC) === 'valid');
    check('sessionState: needs a recheck after the interval', sessionState(sess, 1_000_000 + REC + 1, REC) === 'recheck');
    check('sessionState: never-checked (restored) session is rechecked', sessionState({ expiresAt: 10_000_000, checkedAt: 0 }, 2_000_000, REC) === 'recheck');
    check('sessionState: expired exactly at and after expiresAt', sessionState(sess, 10_000_000, REC) === 'expired' && sessionState(sess, 10_000_001, REC) === 'expired' && sessionState(sess, 9_999_999, REC) !== 'expired');
  }
  const wdb = new BotDatabase(join(fsDir, 'web.db'));
  wdb.saveFreeSettings(fs0);
  const wsent: unknown[] = [];
  const wClient = { guilds: { cache: new Map([['gd', { id: 'gd', channels: { fetch: async () => ({ isSendable: () => true, send: async (m: unknown) => { wsent.push(m); } }) } }]]) } } as never;
  const app = createWebApp(wClient, wdb, { freestuffPublicKey: pub });
  const post = (b: string, id: string, o: { ts?: string; sig?: string; compat?: string | null } = {}) => {
    const ts = o.ts ?? tsNow;
    const headers: Record<string, string> = { 'webhook-id': id, 'webhook-timestamp': ts, 'webhook-signature': o.sig ?? mk(id, ts, b), 'content-type': 'application/json' };
    if (o.compat !== null) headers['x-compatibility-date'] = o.compat ?? '2026-11-15';
    return app.request('/webhooks/freestuff', { method: 'POST', body: b, headers });
  };
  const rPing = await post(body, 'p1');
  check('route: valid ping -> 204, empty body, X-Set-Compatibility-Date', rPing.status === 204 && (await rPing.text()) === '' && rPing.headers.get('x-set-compatibility-date') === '2026-11-15', `status=${rPing.status}`);
  const rBad = await post(body, 'p2', { sig: mk('p2', tsNow, body + 'x') });
  check('route: bad signature -> 401', rBad.status === 401, `status=${rBad.status}`);
  check('route: missing signature -> 401', (await app.request('/webhooks/freestuff', { method: 'POST', body })).status === 401);
  const rCompat = await post(body, 'p3', { compat: '2025-01-01' });
  check('route: wrong compatibility date -> 409 with header', rCompat.status === 409 && rCompat.headers.get('x-set-compatibility-date') === '2026-11-15', `status=${rCompat.status}`);
  check('route: missing compatibility date -> 409', (await post(body, 'p3b', { compat: null })).status === 409);
  const annBody = JSON.stringify({ type: 'fsb:event:announcement_created', timestamp: 1, data: { resolvedProducts: [prod({ id: 77, title: 'Webhook Game' }), prod({ id: 78, type: 'timed' })] } });
  const rAnn = await post(annBody, 'a1');
  await new Promise((r) => setTimeout(r, 100));
  check('route: announcement -> 204 then announced once (timed skipped)', rAnn.status === 204 && wsent.length === 1 && wdb.isFreePosted('gd', 'fs:77'), `status=${rAnn.status} sent=${wsent.length}`);
  const rRep = await post(annBody, 'a1');
  await new Promise((r) => setTimeout(r, 100));
  check('route: replayed Webhook-Id -> 204, nothing new sent', rRep.status === 204 && wsent.length === 1);
  const rAnn2 = await post(annBody, 'a2');
  await new Promise((r) => setTimeout(r, 100));
  check('route: resend with new id -> deduped by key, still one message', rAnn2.status === 204 && wsent.length === 1);
  const upd = JSON.stringify({ type: 'fsb:event:product_updated', timestamp: 1, data: {} });
  check('route: product_updated / unknown / invalid JSON -> 204', (await post(upd, 'u1')).status === 204 && (await post('{"type":"x"}', 'u2')).status === 204 && (await post('not json', 'u3')).status === 204);
  const off = createWebApp(wClient, wdb, { freestuffPublicKey: null });
  const rOff = await off.request('/webhooks/freestuff', { method: 'POST', body, headers: { 'webhook-id': 'p1', 'webhook-timestamp': tsNow, 'webhook-signature': mk('p1', tsNow, body), 'x-compatibility-date': '2026-11-15' } });
  check('route: no public key configured -> 404', rOff.status === 404, `status=${rOff.status}`);

  // dashboard routes: favicon, auth gates, the four pages, live refresh and settings redirects
  {
    const { config: cfg } = await import('./config.js');
    const dClient = { guilds: { cache: new Map() }, users: { cache: new Map() }, ws: { ping: 7 } } as never;
    // Restored sessions are rechecked on first use: answer Discord's admin check from a stub
    // (token 'gone' is rejected, 'down' simulates an outage); other URLs pass through.
    const realFetch = globalThis.fetch;
    let discordCalls = 0;
    globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
      const url = String(input);
      if (!url.startsWith('https://discord.com/api/users/@me')) return realFetch(input, init);
      discordCalls++;
      const auth = new Headers(init?.headers).get('authorization');
      if (auth === 'Bearer down') return new Response('unavailable', { status: 503 });
      if (auth === 'Bearer gone') return new Response('unauthorized', { status: 401 });
      if (url.endsWith('/users/@me')) return Response.json({ id: 'uview', username: 'v' });
      return Response.json({ roles: [], permissions: '8' });
    }) as typeof fetch;
    wdb.saveWebSession({ sid: 'sv1', userId: 'uview', username: 'Viewer <i>', avatar: '', accessToken: 't', createdAt: now, expiresAt: now + D });
    const dash = createWebApp(dClient, wdb, { freestuffPublicKey: null });
    const cookie = `sid=sv1.${createHmac('sha256', cfg.sessionSecret).update('sv1').digest('hex')}`;
    const get = (path: string, auth = true) => dash.request(path, auth ? { headers: { cookie } } : {});
    const postForm = (path: string, body: string) => dash.request(path, { method: 'POST', body, headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' } });

    const fav = await get('/favicon.svg', false);
    check('route: /favicon.svg is public, svg, cached', fav.status === 200 && (fav.headers.get('content-type') ?? '').startsWith('image/svg+xml') && /max-age=\d{6,}/.test(fav.headers.get('cache-control') ?? '') && (await fav.text()) === faviconSvg());
    const cloudsRes = await get('/assets/clouds.png', false);
    const cloudsBytes = Buffer.from(await cloudsRes.arrayBuffer());
    check(
      'route: /assets/clouds.png is public, png, immutable, and matches the versioned url',
      cloudsRes.status === 200 && cloudsRes.headers.get('content-type') === 'image/png' && (cloudsRes.headers.get('cache-control') ?? '').includes('max-age=31536000') && (cloudsRes.headers.get('cache-control') ?? '').includes('immutable') &&
        cloudsBytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' && cloudsBytes.readUInt32BE(16) === 2000 && cloudsBytes[24] === 1 && cloudsBytes[25] === 3 && cloudsBytes.length < 150_000 &&
        createHash('sha256').update(cloudsBytes).digest('hex').startsWith(CLOUDS_VERSION) && CLOUDS_URL === `/assets/clouds.png?v=${CLOUDS_VERSION}` && (await get(CLOUDS_URL, false)).status === 200,
      `status=${cloudsRes.status} bytes=${cloudsBytes.length}`,
    );
    const ico = await get('/favicon.ico', false);
    check('route: /favicon.ico redirects to /bot-avatar', ico.status === 302 && ico.headers.get('location') === '/bot-avatar');
    const av = await get('/bot-avatar', false);
    check('route: /bot-avatar is public, falls back to /favicon.svg without a bot user', av.status === 302 && av.headers.get('location') === '/favicon.svg' && /max-age=\d+/.test(av.headers.get('cache-control') ?? ''), `status=${av.status} loc=${av.headers.get('location')}`);
    check('botAvatarTarget: avatar url or the svg fallback', botAvatarTarget('https://cdn.discordapp.com/avatars/1/a.png?size=128') === 'https://cdn.discordapp.com/avatars/1/a.png?size=128' && botAvatarTarget(null) === '/favicon.svg');
    const liveAnon = await get('/dashboard/live?view=overview', false);
    check('route: unauthenticated /dashboard/live -> 401 json, not a redirect', liveAnon.status === 401 && (liveAnon.headers.get('content-type') ?? '').includes('application/json') && liveAnon.headers.get('location') === null);
    const setAnon = await get('/dashboard/settings', false);
    check('route: unauthenticated /dashboard/settings -> login', setAnon.status === 302 && setAnon.headers.get('location') === '/login');

    // session recheck: demoted/revoked sessions are dropped, outages keep them
    {
      const sign = (sid: string) => createHmac('sha256', cfg.sessionSecret).update(sid).digest('hex');
      const mk = (sid: string, token: string) => wdb.saveWebSession({ sid, userId: `u-${sid}`, username: sid, avatar: '', accessToken: token, createdAt: now, expiresAt: now + D });
      mk('sg1', 'gone');
      mk('sd1', 'down');
      mk('sx1', 'ok');
      wdb.saveWebSession({ sid: 'sx2', userId: 'u-sx2', username: 'sx2', avatar: '', accessToken: 'ok', createdAt: now - 2 * D, expiresAt: now - 1 });
      const recheckApp = createWebApp(dClient, wdb, { freestuffPublicKey: null });
      const req = (sid: string, path = '/dashboard/settings') => recheckApp.request(path, { headers: { cookie: `sid=${sid}.${sign(sid)}` } });
      const gone = await req('sg1');
      check('session recheck: rejected token -> redirect to login and row deleted', gone.status === 302 && gone.headers.get('location') === '/login' && !wdb.loadWebSessions().some((s) => s.sid === 'sg1'));
      const down = await req('sd1');
      check('session recheck: Discord outage keeps the session', down.status === 200 && wdb.loadWebSessions().some((s) => s.sid === 'sd1'));
      const before = discordCalls;
      await Promise.all([req('sx1'), req('sx1'), req('sx1')]);
      const burst = discordCalls - before;
      await req('sx1');
      check('session recheck: concurrent requests share one check, then no recheck until due', burst === 2 && discordCalls - before === 2, `calls=${discordCalls - before}`);
      const liveGone = await recheckApp.request('/dashboard/live?view=overview', { headers: { cookie: `sid=sg1.${sign('sg1')}` } });
      check('session recheck: dropped session stays rejected (json 401)', liveGone.status === 401);
      check('session expiry: expired rows are not restored', (await req('sx2')).status === 302);
      for (const sid of ['sg1', 'sd1', 'sx1', 'sx2']) wdb.deleteWebSession(sid); // keep the shared test DB clean for the web-session tests
    }

    for (const [messageId, reactorId] of [['em1', 'bob'], ['em1', 'carol'], ['em2', 'bob']] as const) {
      wdb.recordReaction({ guildId: cfg.guildId, channelId: 'c1', messageId, authorId: 'alice', reactorId, emojiKey: '🎯', emojiLabel: '🎯', ts: now });
    }
    const ovRes = await get('/dashboard');
    const ov = await ovRes.text();
    check('route: overview renders shell + live regions, no settings forms', ovRes.status === 200 && ov.includes('data-live="overview"') && ['live-health', 'live-kpis', 'live-you', 'live-week', 'live-all', 'live-react', 'live-emojis'].every((id) => ov.includes(`id="${id}"`)) && !ov.includes('<form') && ov.includes('Viewer &lt;i&gt;') && !ov.includes('Viewer <i>'));
    const liveRes = await get('/dashboard/live?view=overview&week=last');
    const liveJson = (await liveRes.json()) as { parts: Record<string, string> };
    check(
      'route: /dashboard/live returns the overview regions as html',
      liveRes.status === 200 && ['live-health', 'live-kpis', 'live-you', 'live-week', 'live-all', 'live-react', 'live-emojis'].every((id) => typeof liveJson.parts[id] === 'string') && liveJson.parts['live-week']!.includes('<span class="tab" aria-current="page">Last week</span>') && liveJson.parts['live-emojis']!.includes('id="h-emoji-users"') && liveJson.parts['live-emojis']!.includes('class="emojilb"') && ov.includes(liveJson.parts['live-kpis']!) && !('live-deploy' in liveJson.parts),
    );
    const liveLogs = (await (await get('/dashboard/live?view=logs&level=error')).json()) as { parts: Record<string, string> };
    const liveReqs = (await (await get('/dashboard/live?view=requests')).json()) as { parts: Record<string, string> };
    const liveSet = (await (await get('/dashboard/live?view=settings')).json()) as { parts: Record<string, string> };
    check('route: live logs / requests / settings parts', typeof liveLogs.parts['live-logs'] === 'string' && typeof liveReqs.parts['live-reqs'] === 'string' && typeof liveReqs.parts['live-chat-kpis'] === 'string' && Object.keys(liveSet.parts).length === 0 && (await get('/dashboard/live?view=nope')).status === 400);

    const setRes = await get('/dashboard/settings?saved=1');
    const setHtml = await setRes.text();
    check('route: settings page renders the three forms + saved flash', setRes.status === 200 && setHtml.includes('action="/settings"') && setHtml.includes('action="/free-settings"') && setHtml.includes('action="/builder-settings"') && setHtml.includes('Settings saved.') && setHtml.includes('<a href="/dashboard/settings" aria-current="page">'));
    const logsRes = await get('/dashboard/logs');
    const reqRes = await get('/dashboard/requests');
    check('route: logs + requests pages render', logsRes.status === 200 && (await logsRes.text()).includes('id="live-logs"') && reqRes.status === 200 && (await reqRes.text()).includes('id="live-reqs"'));

    const emojiRes = await get('/dashboard/emojis');
    check('route: /dashboard/emojis redirects to the overview emoji section', emojiRes.status === 302 && emojiRes.headers.get('location') === '/dashboard#h-emoji-users', `status=${emojiRes.status} loc=${emojiRes.headers.get('location')}`);
    const emojiSel = await get('/dashboard/emojis?emoji=%F0%9F%8E%AF&all=1');
    check('route: /dashboard/emojis keeps emoji/all in the redirect', emojiSel.status === 302 && emojiSel.headers.get('location') === '/dashboard?emoji=%F0%9F%8E%AF&all=1#h-emoji-users', `status=${emojiSel.status} loc=${emojiSel.headers.get('location')}`);
    const ovEmoji = await (await get('/dashboard?emoji=%F0%9F%8E%AF&all=1')).text();
    check(
      'route: overview renders the emoji leaderboard below reactions',
      ovEmoji.includes('id="h-emojis"') && ovEmoji.includes('id="h-emoji-users"') && ovEmoji.includes('class="emojilb"') && !ovEmoji.includes('href="/dashboard/emojis"'),
      `list=${ovEmoji.includes('class="emojilb"')} oldLink=${ovEmoji.includes('href="/dashboard/emojis"')}`,
    );
    const liveEmojiRes = await get('/dashboard/live?view=emojis');
    check('route: /dashboard/live?view=emojis is gone', liveEmojiRes.status === 400);

    const p1 = await postForm('/settings', 'weeklyEnabled=1&monthlyEnabled=1&statsChannel=c1&weeklyDay=3&weeklyHour=18&timezone=Europe%2FLjubljana&embedChannels=c1&embedChannels=c2&levelingEnabled=1&levelupChannel=&challengeChannel=ch5&challengeNudgeEnabled=1&challengeNudgeIdleHours=12&challengeNudgeRepeatHours=3&challengeNudgeText=Wake+up+%7Buser%7D');
    const saved = wdb.getSettings(cfg.guildId);
    check('route: POST /settings saves and redirects to the settings page', p1.status === 302 && p1.headers.get('location') === '/dashboard/settings?saved=1' && saved.weeklyDay === 3 && saved.weeklyHour === 18 && saved.statsChannelId === 'c1' && saved.embedChannels.join() === 'c1,c2' && saved.levelingEnabled && saved.levelupChannelId === null && saved.challengeChannelId === 'ch5');
    check('route: POST /settings saves the challenge nudge fields', saved.challengeNudgeEnabled === true && saved.challengeNudgeIdleHours === 12 && saved.challengeNudgeRepeatHours === 3 && saved.challengeNudgeText === 'Wake up {user}');
    check('route: POST /settings stores monthlyEnabled', saved.monthlyEnabled === true && saved.weeklyEnabled === true);
    await postForm('/settings', 'weeklyEnabled=1&statsChannel=c1&weeklyDay=3&weeklyHour=18&timezone=Europe%2FLjubljana&challengeNudgeText=');
    const partial = wdb.getSettings(cfg.guildId);
    check('route: unchecked monthly toggle saves false', partial.monthlyEnabled === false && partial.weeklyEnabled === true);
    check('route: POST /settings without the challenge field keeps the saved channel', partial.challengeChannelId === 'ch5');
    check('route: POST /settings keeps nudge hours, disables the unchecked toggle and blanks back to the default text', partial.challengeNudgeIdleHours === 12 && partial.challengeNudgeRepeatHours === 3 && partial.challengeNudgeEnabled === false && partial.challengeNudgeText === DEFAULT_NUDGE_TEXT, JSON.stringify({ idle: partial.challengeNudgeIdleHours, repeat: partial.challengeNudgeRepeatHours, enabled: partial.challengeNudgeEnabled, text: partial.challengeNudgeText }));
    const p2 = await postForm('/free-settings', 'channel=&pingRole=&stores=steam&includeBeta=1');
    check('route: POST /free-settings redirects to #free', p2.status === 302 && p2.headers.get('location') === '/dashboard/settings?freeSaved=1#free' && wdb.getFreeSettings(cfg.guildId).includeBeta === true && wdb.getFreeSettings(cfg.guildId).stores.join() === 'steam');
    const p3 = await postForm('/builder-settings', 'chatEnabled=1&chatModel=opencode-go%2Fa&chatDecisionModel=opencode-go%2Fb&chatLanguages=English&model=opencode-go%2Fc&maxParallelBuilds=2&limitThreshold=90&chatSteps=0&planSteps=250&buildSteps=400');
    check('route: POST /builder-settings redirects to #builder', p3.status === 302 && p3.headers.get('location') === '/dashboard/settings?builderSaved=1#builder' && wdb.getBuilderSettings().limitThreshold === 90 && wdb.getBuilderSettings().maxParallelBuilds === 2 && wdb.getBuilderSettings().chatSteps === 0 && wdb.getBuilderSettings().planSteps === 250 && wdb.getBuilderSettings().buildSteps === 400);
    const p4 = await postForm('/builder-settings', 'model=not-a-model-ref');
    check('route: POST /builder-settings error flag keeps the anchor', p4.status === 302 && /^\/dashboard\/settings\?builderError=.+#builder$/.test(p4.headers.get('location') ?? ''), p4.headers.get('location') ?? '');
    const p5 = await postForm('/weekly/send-now', '');
    check('route: POST /weekly/send-now redirects to the settings page', p5.status === 302 && (p5.headers.get('location') ?? '').startsWith('/dashboard/settings?weekly=error&reason='), p5.headers.get('location') ?? '');
    const p6 = await postForm('/monthly/send-now', '');
    check('route: POST /monthly/send-now redirects to the settings page', p6.status === 302 && (p6.headers.get('location') ?? '').startsWith('/dashboard/settings?monthly=error&reason='), p6.headers.get('location') ?? '');
    const p6Anon = await dash.request('/monthly/send-now', { method: 'POST', body: '', headers: { 'content-type': 'application/x-www-form-urlencoded' } });
    check('route: POST /monthly/send-now needs an admin session', p6Anon.status !== 200 && !(p6Anon.headers.get('location') ?? '').startsWith('/dashboard/settings?monthly='), `status=${p6Anon.status} loc=${p6Anon.headers.get('location')}`);
    const flashPage = await (await get('/dashboard/settings?monthly=error&reason=boom%20%3Cb%3E')).text();
    check('route: ?monthly=error becomes a flash on the settings page, escaped', flashPage.includes("Couldn't send monthly recap: boom &lt;b&gt;") && !flashPage.includes('boom <b>') && (await (await get('/dashboard/settings?monthly=sent')).text()).includes('Monthly recap sent.'));
    wdb.deleteWebSessionsForUser('uview');
  }

  // ---- emoji usage leaderboard ---------------------------------------------
{
  const edir = mkdtempSync(join(tmpdir(), 'bojan-emoji-'));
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

// dashboard sessions persist in the DB so redeploys don't force a re-login
  const mkSess = (sid: string, userId: string, username: string, expiresAt: number): WebSessionRow => ({ sid, userId, username, avatar: `a-${sid}.png`, accessToken: `tok-${sid}`, createdAt: now, expiresAt });
  wdb.saveWebSession(mkSess('s1', 'u1', 'Ann', now + D));
  wdb.saveWebSession(mkSess('s2', 'u1', 'Ann', now - 1)); // already expired
  wdb.saveWebSession(mkSess('s3', 'u2', 'Bob', now + 2 * D));
  const live = wdb.loadWebSessions(now);
  check('web sessions: expired row pruned, live rows loaded in order', live.length === 2 && live[0]?.sid === 's1' && live[0]?.username === 'Ann' && live[0]?.avatar === 'a-s1.png' && live[0]?.accessToken === 'tok-s1' && live[1]?.sid === 's3', JSON.stringify(live.map((x) => x.sid)));
  check('web sessions: second load keeps pruning to the same rows', wdb.loadWebSessions(now).length === 2);
  wdb.saveWebSession({ ...mkSess('s1', 'u1', 'Ann', now + D), username: 'Ann R.' });
  const replaced = wdb.loadWebSessions(now).find((x) => x.sid === 's1');
  check('web sessions: same sid is replaced, not duplicated', wdb.loadWebSessions(now).length === 2 && replaced?.username === 'Ann R.', replaced?.username ?? 'missing');
  wdb.deleteWebSessionsForUser('u1');
  const afterLogout = wdb.loadWebSessions(now);
  check("web sessions: logout deletes all of the user's rows, other users untouched", afterLogout.length === 1 && afterLogout[0]?.userId === 'u2', JSON.stringify(afterLogout.map((x) => x.sid)));

  // a fresh app instance (simulated redeploy) restores the surviving session
  const afterRestart = new BotDatabase(join(fsDir, 'web.db'));
  check('web sessions: survive a restart (new DB handle, same file)', afterRestart.loadWebSessions(now).length === 1 && afterRestart.loadWebSessions(now)[0]?.sid === 's3');
  afterRestart.close();
  wdb.close();
  rmSync(fsDir, { recursive: true, force: true });
}

// ---- userRank + dashboard "you" highlight --------------------------------
{
  const rdir = mkdtempSync(join(tmpdir(), 'bojan-rank-'));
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

  // ---- history: completed periods, deltas, page ----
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
      months.map((p) => p.key).join() === '2026-11,2026-10,2026-09' && months[0]!.label === 'November 2026' && months[0]!.short === 'Nov 26',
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
    check(
      'historyPage: nav active, period links, pager and adjacent navigation',
      hHtml.includes('href="/dashboard/history" aria-current="page"') &&
        hHtml.includes('/dashboard/history?kind=week&amp;key=2026-11-23') &&
        hHtml.includes('/dashboard/history?kind=month') &&
        hHtml.includes('Page 2 of 3') && hHtml.includes('page=3') &&
        hHtml.includes('href="/dashboard/history?kind=week&amp;key=2026-11-16">← Older</a>') &&
        hHtml.includes('<span class="pager-btn" aria-disabled="true">Newer →</span>'),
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
        monthGrid.includes('&lt;b&gt;evil&lt;/b&gt;') && (monthGrid.match(/—/g) ?? []).length >= 13,
    );
    check('awardsGrid: an empty group shows a dash', awardsGrid([{ title: 'Empty', subtitle: 'nothing', lines: [] }]).includes('—'));
  }

  // ---- dashboard shell, settings page, favicon, deployment pill ----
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
      settings: { enabled: true, model: 'opencode-go/m"1', chatEnabled: false, chatModel: 'opencode-go/c', chatDecisionModel: 'opencode-go/d', chatLanguages: ['Slovenian', 'English'], maxParallelBuilds: 2, limitThreshold: 90, chatSteps: 25, planSteps: 50, buildSteps: 0 },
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
      aiForm.includes('name="chatModel" value="opencode-go/c"') && aiForm.includes('name="chatDecisionModel" value="opencode-go/d"') &&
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
      ['statsChannel', 'timezone', 'levelupChannel', 'challengeChannel', 'challengeNudgeIdleHours', 'challengeNudgeRepeatHours', 'challengeNudgeText', 'freeChannel', 'freeRole', 'chatModel', 'chatDecisionModel', 'chatLanguages', 'chatSteps', 'builderModel', 'maxParallelBuilds', 'limitThreshold', 'planSteps', 'buildSteps'].every((id) => setHtmlV.includes(`<label for="${id}">`) && setHtmlV.includes(` id="${id}"`)) &&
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
    chDet.includes('aria-label="Challenge sections"') && chDet.includes('<span class="tab" aria-current="page">Overview</span>') &&
      chDet.includes('href="/dashboard/challenges/7?tab=progress"') && chDet.includes('href="/dashboard/challenges/7?tab=entries"') && chDet.includes('href="/dashboard/challenges/7?tab=activity"') &&
      chDet.includes('Goal standings') && chDet.includes('Messages') && chDet.includes('Push-ups') && chDet.includes('Ana &lt;x&gt;') && chDet.includes('David &lt;y&gt;') && chDet.includes('120 / 500') && chDet.includes('120 / 100') &&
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
  const ldb = new BotDatabase(join(mkdtempSync(join(tmpdir(), 'bojan-logs-')), 'logs.db'));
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

  // ---- Dokploy deployment summary ----
  const dep = (o: Record<string, unknown>): Record<string, unknown> => ({ deploymentId: 'd', title: 'Deploy', status: 'done', createdAt: '2026-11-20T10:00:00.000Z', startedAt: '2026-11-20T10:00:01.000Z', finishedAt: '2026-11-20T10:02:00.000Z', ...o });
  const sRun = summarizeDeployments([dep({ title: 'new one', status: 'running', createdAt: '2026-11-24T08:00:00.000Z', startedAt: '2026-11-24T08:00:02.000Z', finishedAt: null }), dep({})]);
  check('summarizeDeployments: running', sRun.state === 'running' && sRun.title === 'new one' && sRun.startedAt === Date.parse('2026-11-24T08:00:02.000Z') && sRun.finishedAt === null);
  const sDone = summarizeDeployments([dep({ title: '  Manual deployment ' })]);
  check('summarizeDeployments: done, title trimmed, ISO dates -> ms', sDone.state === 'done' && sDone.title === 'Manual deployment' && sDone.startedAt === Date.parse('2026-11-20T10:00:01.000Z') && sDone.finishedAt === Date.parse('2026-11-20T10:02:00.000Z'));
  const sErr = summarizeDeployments([dep({ status: 'error', title: '', description: 'Commit: abc', startedAt: null, finishedAt: null })]);
  check('summarizeDeployments: error; falls back to description and createdAt', sErr.state === 'error' && sErr.title === 'Commit: abc' && sErr.startedAt === Date.parse('2026-11-20T10:00:00.000Z') && sErr.finishedAt === null);
  const unknownSummary = JSON.stringify({ state: 'unknown', title: null, startedAt: null, finishedAt: null });
  check('summarizeDeployments: empty list', JSON.stringify(summarizeDeployments([])) === unknownSummary);
  check(
    'summarizeDeployments: garbage input never throws',
    [null, undefined, 42, 'nope', {}, { data: 'x' }, [null, 3, 'a', []], { message: 'Unauthorized' }].every((x) => JSON.stringify(summarizeDeployments(x)) === unknownSummary) &&
      summarizeDeployments([{ status: 7, title: 9, createdAt: 'not a date', startedAt: {}, finishedAt: [] }]).state === 'unknown' &&
      summarizeDeployments([{ status: 'DONE', title: null }]).state === 'done' && summarizeDeployments([{ status: 'DONE', title: null }]).title === null,
  );
  const older = dep({ title: 'older', status: 'error', createdAt: '2026-11-01T00:00:00.000Z' });
  const newer = dep({ title: 'newer', status: 'done', createdAt: '2026-11-22T00:00:00.000Z' });
  check('summarizeDeployments: newest createdAt wins regardless of order', summarizeDeployments([older, newer]).title === 'newer' && summarizeDeployments([newer, older]).title === 'newer' && summarizeDeployments([older, newer]).state === 'done');
  check('summarizeDeployments: undated rows keep the API order (newest first)', summarizeDeployments([{ status: 'running', title: 'first' }, { status: 'done', title: 'second' }]).title === 'first');
  const cancelled = dep({ title: 'cancelled one', status: 'cancelled', createdAt: '2026-11-23T00:00:00.000Z' });
  check('summarizeDeployments: a cancelled newest deployment is skipped; all cancelled -> unknown', summarizeDeployments([cancelled, newer, older]).title === 'newer' && JSON.stringify(summarizeDeployments([cancelled])) === unknownSummary);
  check('summarizeDeployments: queued counts as in progress, idle is unknown', summarizeDeployments([dep({ status: 'queued' })]).state === 'running' && summarizeDeployments([dep({ status: 'idle' })]).state === 'unknown');
  check('summarizeDeployments: wrapper objects', summarizeDeployments({ deployments: [newer] }).title === 'newer' && summarizeDeployments({ result: { data: { json: [older] } } }).state === 'error' && summarizeDeployments({ data: [newer, older] }).state === 'done');
  const dkOff = { url: 'https://d.test', apiKey: null, composeId: 'c' };
  const dkRes = await fetchDeployments(dkOff);
  check('dokploy: all three settings are required; unconfigured fetch fails without a request', !dokployEnabled(dkOff) && !dokployEnabled({ url: null, apiKey: 'k', composeId: 'c' }) && dokployEnabled({ url: 'https://d.test', apiKey: 'k', composeId: 'c' }) && !dkRes.ok && dkRes.error === 'not configured');
}

// ---- self-building (builder) ---------------------------------------------
{
  const json = (o: unknown): string => `\`\`\`json\n${JSON.stringify(o)}\n\`\`\``;
  const r1 = parseAgentReply(`Looks good.\n\n${json({ status: 'approved', title: 'T', plan: 'line1\nline2 "q"', questions: [] })}\n\n  \n`);
  check('parseAgentReply: visible text + json with escaped newlines/quotes', r1.visible === 'Looks good.' && r1.result?.status === 'approved' && r1.result?.plan === 'line1\nline2 "q"');
  const r2 = parseAgentReply('Just text, no block.  \n');
  check('parseAgentReply: missing block', r2.visible === 'Just text, no block.' && r2.result === null);
  const r3 = parseAgentReply('Hi\n```json\n{not valid}\n```');
  check('parseAgentReply: invalid JSON', r3.visible === 'Hi' && r3.result === null);
  const r4 = parseAgentReply(`a\n${json({ status: 'needs_input' })}\nb\n${json({ status: 'approved' })}`);
  check('parseAgentReply: last block wins', r4.result?.status === 'approved' && r4.visible.includes('b'));
  check('parseAgentReply: crlf + empty input', parseAgentReply('x\r\n```json\r\n{"a":1}\r\n```\r\n').result?.a === 1 && parseAgentReply('').result === null);
  check('parseAgentReply: non-object json ignored', parseAgentReply('x\n```json\n[1,2]\n```').result === null);

  const plan = normalizePlanResult({ status: 'needs_input', title: ' T ', plan: 'p', questions: ['a', '', 5, ' b '] });
  check('normalizePlanResult', plan?.title === 'T' && plan.questions.join('|') === 'a|b' && normalizePlanResult({ status: 'nope' }) === null && normalizePlanResult(null) === null);
  const bOk = normalizeBuildResult({ status: 'pr_opened', pr_url: 'https://github.com/timrekelj/bojan/pull/12', summary: ' done ' });
  check('normalizeBuildResult: pr_opened', bOk?.status === 'pr_opened' && bOk.summary === 'done');
  check('normalizeBuildResult: failed / invalid', normalizeBuildResult({ status: 'failed', reason: 'x' })?.status === 'failed' && normalizeBuildResult({ status: 'pr_opened', pr_url: 'nope' }) === null && normalizeBuildResult({ status: 'x' }) === null);

  check('branchName/worktreeDirFor', branchName(7) === 'bot/7' && worktreeDirFor(7) === '/workspace/jobs/7');
  const pr = parsePrUrl('https://github.com/timrekelj/bojan/pull/34');
  check('parsePrUrl: valid', pr?.owner === 'timrekelj' && pr.repo === 'bojan' && pr.number === 34 && parsePrUrl('https://github.com/a/b/pull/5/files')?.number === 5);
  check('parsePrUrl: invalid', parsePrUrl('https://github.com/a/b/issues/5') === null && parsePrUrl('http://github.com/a/b/pull/5') === null && parsePrUrl('') === null);
  const mr = parseModelRef('opencode-go/glm-5.3');
  check('parseModelRef', mr?.providerID === 'opencode-go' && mr.id === 'glm-5.3' && parseModelRef('a/b/c')?.id === 'b/c' && parseModelRef('nope') === null && parseModelRef('/x') === null && parseModelRef('x/') === null);
  check('stripBotMention', stripBotMention('<@123> do it', '123') === 'do it' && stripBotMention('do it <@!123>', '123') === 'do it' && stripBotMention('<@456> x', '123') === '<@456> x');
  check('formatTokens/formatCost/formatUsage', formatTokens(950) === '950' && formatTokens(1500) === '1.5k' && formatTokens(25_400) === '25k' && formatTokens(2_300_000) === '2.3M' && formatCost(0.01234) === '$0.0123' && formatUsage({ input: 1200, output: 300, reasoning: 0, cacheRead: 0, cacheWrite: 0, costUsd: 0.5 }) === '1.2k in · 300 out · $0.5000');
  check('isAdminLike', isAdminLike(true, [], null) && isAdminLike(false, ['r1'], 'r1') && !isAdminLike(false, ['r2'], 'r1') && !isAdminLike(false, ['r1'], null));
  check('prStateFromJson', prStateFromJson({ state: 'closed', merged: true }) === 'merged' && prStateFromJson({ state: 'closed', merged_at: '2026-01-01T00:00:00Z' }) === 'merged' && prStateFromJson({ state: 'closed', merged: false }) === 'closed' && prStateFromJson({ state: 'open' }) === 'open');

  const reply = extractReply([
    { id: 'm2', type: 'assistant', content: [{ type: 'reasoning', text: 'hmm' }, { type: 'text', text: 'one' }, { type: 'text', text: 'two' }], finish: 'stop' },
    { id: 'm1', type: 'assistant', content: [{ type: 'text', text: 'old' }] },
  ]);
  check('extractReply: newest assistant text parts', reply.id === 'm2' && reply.text === 'one\ntwo' && reply.finish === 'stop' && reply.error === null);
  const errReply = extractReply([{ id: 'm3', type: 'assistant', content: [], finish: 'error', error: { type: 'auth', message: 'bad key' } }]);
  check('extractReply: surfaces error; empty list', errReply.error === 'auth: bad key' && extractReply([]).id === null);

  const textLen = (m: BuilderMessage): number =>
    m.components.reduce((n, c) => n + c.components.reduce((k, t) => k + ((t as unknown as { data: { content?: string } }).data.content?.length ?? 0), 0), 0);
  const huge = 'word '.repeat(3000);
  const usage = { input: 1, output: 2, reasoning: 0, cacheRead: 0, cacheWrite: 0, costUsd: 0.01 };
  const cards: [string, BuilderMessage][] = [
    ['plan', buildPlanCard({ jobId: 1, title: 'T'.repeat(150), plan: huge, questions: Array.from({ length: 20 }, () => 'q'.repeat(300)) })],
    ['note', buildNoteCard(huge)],
    ['building', buildBuildingCard('Title')],
    ['pr', buildPrOpenedCard({ title: 'T', prUrl: 'https://github.com/a/b/pull/1', summary: huge, usage })],
    ['merged', buildMergedCard({ title: 'T', prUrl: 'https://github.com/a/b/pull/1', usage })],
    ['closed', buildClosedCard({ title: 'T', prUrl: 'https://github.com/a/b/pull/1', usage })],
    ['failed', buildFailedCard({ reason: huge, usage })],
    ['cancelled', buildCancelledCard(usage)],
    ['queued', buildQueuedCard({ title: 'T', position: 2 })],
    ['resuming', buildResumingCard('T')],
    ['conflict fix', buildConflictFixCard('T')],
    ['conflict fixed', buildConflictFixedCard({ title: 'T', prUrl: 'https://github.com/a/b/pull/1' })],
    ['conflict manual', buildConflictManualCard({ title: 'T', prUrl: 'https://github.com/a/b/pull/1', reason: huge })],
  ];
  for (const [name, card] of cards) {
    check(`builder card "${name}" stays under 4000 chars, no mentions, V2`, textLen(card) > 0 && textLen(card) < 4000 && (card.allowedMentions.parse as string[]).length === 0 && card.flags === MessageFlags.IsComponentsV2, String(textLen(card)));
  }
  const planCard = buildPlanCard({ jobId: 42, title: 'My title', plan: huge, questions: ['first?', 'second?'] });
  const planJson = JSON.stringify(planCard.components[0]!.toJSON());
  check(
    'plan card keeps heading, numbered questions and footer when trimming',
    planJson.includes('### My title') && planJson.includes('1. first?') && planJson.includes('2. second?') &&
      planJson.includes('Reply with feedback to revise the plan, or press the button to start building.'),
  );
  check(
    'plan card carries the Approve & build button for its job',
    planJson.includes('builder:build:42') && planJson.includes('Approve & build') && planJson.includes('"style":3'),
  );
  const noQuestionPlan = JSON.stringify(buildPlanCard({ jobId: 7, title: '', plan: 'p', questions: [] }).components[0]!.toJSON());
  check('plan card without questions still has the footer and button', noQuestionPlan.includes('### Feature plan') && noQuestionPlan.includes('Reply with feedback') && noQuestionPlan.includes('builder:build:7'));
  check('builder button id round-trip', builderBuildButtonId(42) === 'builder:build:42' && JSON.stringify(parseBuilderButtonId('builder:build:42')) === JSON.stringify({ action: 'build', jobId: 42 }));
  check('builder button id: invalid custom ids are ignored', ['builder:build:', 'builder:build:0', 'builder:build:-1', 'builder:build:1x', 'builder:build:1.5', 'builder:other:1', 'challenge:join:1', ''].every((id) => parseBuilderButtonId(id) === null) && parseBuilderButtonId(`builder:build:${Number.MAX_SAFE_INTEGER}`)?.jobId === Number.MAX_SAFE_INTEGER);
  check('canUseBuilderButton: requester or admin only', canUseBuilderButton({ userId: 'u1', requesterId: 'u1', admin: false }) && canUseBuilderButton({ userId: 'u2', requesterId: 'u1', admin: true }) && !canUseBuilderButton({ userId: 'u2', requesterId: 'u1', admin: false }));
  const prJson = JSON.stringify(cards[3]![1].components[0]!.toJSON());
  check('PR card has link and usage line', prJson.includes('pull/1') && prJson.includes('$0.0100'));

  // DB: build_jobs + settings
  const bdb = new BotDatabase(join(mkdtempSync(join(tmpdir(), 'bojan-builder-')), 'b.db'));
  check('builder settings defaults', !bdb.getBuilderSettings().enabled && bdb.getBuilderSettings().model === 'opencode-go/glm-5.3' && !bdb.getBuilderSettings().chatEnabled && bdb.getBuilderSettings().chatModel === 'opencode-go/glm-5.3-flash' && bdb.getBuilderSettings().chatLanguages.length === 0);
  bdb.setBuilderSettings({ enabled: true, model: ' prov/model ', chatEnabled: true, chatModel: ' p/chat ', chatDecisionModel: ' p/decide ', chatLanguages: ['Slovenian', 'English'], maxParallelBuilds: 3, limitThreshold: 95, chatSteps: 0, planSteps: 250, buildSteps: 1200 });
  check('decision model setting: default, roundtrip', new BotDatabase(join(mkdtempSync(join(tmpdir(), 'bojan-dm-')), 'd.db')).getBuilderSettings().chatDecisionModel === 'opencode-go/jev-1.14' && bdb.getBuilderSettings().chatDecisionModel === 'p/decide');
  check('builder settings roundtrip', bdb.getBuilderSettings().enabled && bdb.getBuilderSettings().model === 'prov/model' && bdb.getBuilderSettings().chatEnabled && bdb.getBuilderSettings().chatModel === 'p/chat' && JSON.stringify(bdb.getBuilderSettings().chatLanguages) === JSON.stringify(['Slovenian', 'English']));
  bdb.setBuilderSettings({ enabled: false, model: '', chatEnabled: false, chatModel: '', chatDecisionModel: '', chatLanguages: [], maxParallelBuilds: 99, limitThreshold: 95, chatSteps: 60, planSteps: 120, buildSteps: 300 });
  check('builder settings: empty decision model falls back to default', bdb.getBuilderSettings().chatDecisionModel === 'opencode-go/jev-1.14');
  check('builder settings: empty models fall back to defaults', !bdb.getBuilderSettings().enabled && bdb.getBuilderSettings().model === 'opencode-go/glm-5.3' && bdb.getBuilderSettings().chatModel === 'opencode-go/glm-5.3-flash' && bdb.getBuilderSettings().chatLanguages.length === 0);
  bdb.setState('chat:languages', 'not json');
  check('chat languages: invalid state means no constraint', bdb.getBuilderSettings().chatLanguages.length === 0);
  bdb.setState('chat:languages', '["ok", 7, " "]');
  check('chat languages: only valid strings survive the state roundtrip', JSON.stringify(bdb.getBuilderSettings().chatLanguages) === JSON.stringify(['ok']));
  bdb.setBuilderSettings({ enabled: false, model: '', chatEnabled: false, chatModel: '', chatDecisionModel: '', chatLanguages: ['Slovenian', 'English'], maxParallelBuilds: 99, limitThreshold: 95, chatSteps: 5, planSteps: 5, buildSteps: 5 });
  check('no active job initially', bdb.activeBuildJobInThread('t1') === null && bdb.recentBuildJobs(G, 100).length === 0);
  check('builder settings: maxParallelBuilds default 1, roundtrip, clamped', new BotDatabase(join(mkdtempSync(join(tmpdir(), 'bojan-mp-')), 'm.db')).getBuilderSettings().maxParallelBuilds === 1 && bdb.getBuilderSettings().maxParallelBuilds === 5);
  check('builder settings: step limits default 60/120/300', (() => { const s = new BotDatabase(join(mkdtempSync(join(tmpdir(), 'bojan-st-')), 's.db')).getBuilderSettings(); return s.chatSteps === 60 && s.planSteps === 120 && s.buildSteps === 300; })());
  bdb.setBuilderSettings({ enabled: false, model: '', chatEnabled: false, chatModel: '', chatDecisionModel: '', chatLanguages: [], maxParallelBuilds: 1, limitThreshold: 95, chatSteps: 0, planSteps: 250, buildSteps: 5000 });
  check('builder settings: step limits roundtrip, 0 means unlimited and 5000 clamps to 1000', bdb.getBuilderSettings().chatSteps === 0 && bdb.getBuilderSettings().planSteps === 250 && bdb.getBuilderSettings().buildSteps === MAX_STEPS_LIMIT && bdb.getBuilderSettings().buildSteps === 1000);
  check('builder settings: negative step limits clamp to 0', (() => { bdb.setState('chat:steps', '-3'); return bdb.getBuilderSettings().chatSteps === 0; })());
  const j1 = bdb.createBuildJob({ guildId: G, threadId: 't1', channelId: 'c1', requesterId: 'u1', request: 'add ping' }, 1000);
  check('createBuildJob defaults', j1.id > 0 && j1.status === 'planning' && j1.tokensInput === 0 && j1.costUsd === 0 && j1.sessionId === null && j1.createdAt === 1000);
  check('getBuildJobByThread / active', bdb.getBuildJobByThread('t1')?.id === j1.id && bdb.getBuildJobByThread('nope') === null && bdb.activeBuildJobInThread('t1')?.id === j1.id);
  bdb.updateBuildJob(j1.id, { sessionId: 'ses_1', worktreeDir: '/w/1', branch: 'bot/1', title: 'Ping' }, 2000);
  bdb.setBuildJobStatus(j1.id, 'awaiting_input', 2500);
  const j1b = bdb.getBuildJob(j1.id)!;
  check('updateBuildJob / setBuildJobStatus', j1b.sessionId === 'ses_1' && j1b.branch === 'bot/1' && j1b.title === 'Ping' && j1b.status === 'awaiting_input' && j1b.updatedAt === 2500 && bdb.activeBuildJobInThread('t1')?.id === j1.id);
  bdb.setBuildJobUsage(j1.id, { input: 100, output: 20, reasoning: 5, cacheRead: 7, cacheWrite: 3, costUsd: 0.25 });
  bdb.updateBuildJob(j1.id, { prUrl: 'https://github.com/a/b/pull/9' });
  bdb.setBuildJobStatus(j1.id, 'pr_open');
  check('pr_open frees the slot; listBuildJobsByStatus', bdb.activeBuildJobInThread('t1') === null && bdb.listBuildJobsByStatus(['pr_open']).length === 1 && bdb.getBuildJob(j1.id)!.prUrl === 'https://github.com/a/b/pull/9' && bdb.listBuildJobsByStatus([]).length === 0);
  const j2 = bdb.createBuildJob({ guildId: G, threadId: 't2', channelId: 'c1', requesterId: 'u2', request: 'second' });
  bdb.setBuildJobUsage(j2.id, { input: 10, output: 2, reasoning: 0, cacheRead: 0, cacheWrite: 0, costUsd: 0.05 });
  const tot = bdb.buildUsageTotals(G);
  check('buildUsageTotals', tot.jobs === 2 && tot.input === 110 && tot.output === 22 && tot.reasoning === 5 && tot.cacheRead === 7 && tot.cacheWrite === 3 && Math.abs(tot.costUsd - 0.3) < 1e-9);
  check('recentBuildJobs newest first + paging', bdb.recentBuildJobs(G, 10)[0]!.id === j2.id && bdb.recentBuildJobs(G, 1, 1)[0]!.id === j1.id && bdb.recentBuildJobs('other', 10).length === 0);
  // A thread may hold several jobs over time; the newest one wins.
  const j3 = bdb.createBuildJob({ guildId: G, threadId: 't1', channelId: 'c', requesterId: 'u', request: 'again' });
  check('several build jobs per thread; getBuildJobByThread returns the newest', j3.id > j2.id && bdb.getBuildJobByThread('t1')?.id === j3.id && bdb.recentBuildJobs(G, 100).length === 3);
  bdb.setBuildJobStatus(j3.id, 'cancelled');
  bdb.updateBuildJob(j1.id, { model: 'opencode-go/glm-5.3' });
  check('build job model column', bdb.getBuildJob(j1.id)!.model === 'opencode-go/glm-5.3' && bdb.getBuildJob(j2.id)!.model === null);
  // chat_threads
  check('chat totals empty', bdb.chatUsageTotals(G).threads === 0 && bdb.getChatThread('ct1') === null && bdb.recentChatThreads(G, 10).length === 0);
  const c1 = bdb.createChatThread({ threadId: 'ct1', guildId: G, channelId: 'c1', sessionId: 'ses_c1', startedBy: 'u1', model: 'opencode-go/glm-5.3-flash' }, 100);
  check('createChatThread defaults', c1.sessionId === 'ses_c1' && !c1.oneOff && c1.tokensInput === 0 && c1.costUsd === 0 && c1.createdAt === 100 && c1.lastActiveAt === 100);
  bdb.setChatThreadUsage('ct1', { input: 1000, output: 50, reasoning: 10, cacheRead: 200, cacheWrite: 0, costUsd: 0.002 }, 500);
  bdb.createChatThread({ threadId: 'ct1:m9', guildId: G, channelId: 'c1', sessionId: 'ses_o', startedBy: 'u2', model: null, oneOff: true }, 200);
  bdb.setChatThreadUsage('ct1:m9', { input: 10, output: 5, reasoning: 0, cacheRead: 0, cacheWrite: 0, costUsd: 0.001 }, 300);
  const ctot = bdb.chatUsageTotals(G);
  check('chatUsageTotals counts threads and one-offs separately', ctot.threads === 1 && ctot.oneOffs === 1 && ctot.input === 1010 && ctot.output === 55 && ctot.reasoning === 10 && ctot.cacheRead === 200 && Math.abs(ctot.costUsd - 0.003) < 1e-9 && bdb.chatUsageTotals('other').threads === 0);
  check('recentChatThreads by last activity; one-off flag; getChatThread exact id', bdb.recentChatThreads(G, 10)[0]!.threadId === 'ct1' && bdb.recentChatThreads(G, 10)[1]!.oneOff && bdb.recentChatThreads(G, 1).length === 1 && bdb.recentChatThreads(G, 1, 1)[0]!.threadId === 'ct1:m9' && bdb.recentChatThreads(G, 1, 2).length === 0 && bdb.getChatThread('ct1')!.lastActiveAt === 500 && bdb.getChatThread('ct1:m9')!.oneOff);
  // chat notes in the DB
  check('addChatNote: unknown thread -> false', !bdb.addChatNote('nope', 'x'));
  check('chat notes: queue, survive reopen order, consume only the sent ones', (() => { bdb.addChatNote('ct1', 'n1'); bdb.addChatNote('ct1', 'n2'); const sent = bdb.pendingChatNotes('ct1'); bdb.addChatNote('ct1', 'n3'); bdb.consumeChatNotes('ct1', sent.length); return sent.join(',') === 'n1,n2' && bdb.pendingChatNotes('ct1').join(',') === 'n3'; })());
  let cdup = false;
  try { bdb.createChatThread({ threadId: 'ct1', guildId: G, channelId: 'c', sessionId: 's', startedBy: 'u', model: null }); } catch { cdup = true; }
  check('chat thread id is unique', cdup);
  const html = requestsPage({ jobs: bdb.recentBuildJobs(G, 50), totals: bdb.buildUsageTotals(G), chatTotals: bdb.chatUsageTotals(G), chats: bdb.recentChatThreads(G, 50), page: 1, pages: 1, pageSize: 50, chatPage: 1, chatPages: 1, chatPageSize: 20, guildId: G, timezone: 'UTC', members: { u1: '<b>Ann</b>' }, user: { username: 'x', avatar: 'a' } });
  check('requestsPage renders chat summary + rows', html.includes('Chat threads') && html.includes('$0.0030') && html.includes(`discord.com/channels/${G}/ct1"`) && html.includes('one-off'));
  check('requestsPage renders rows, cost and escapes names', html.includes('$0.2500') && html.includes('&lt;b&gt;Ann&lt;/b&gt;') && !html.includes('<b>Ann</b>') && html.includes(`discord.com/channels/${G}/t1`));
  bdb.close();

  // Migration: a build_jobs table from before the model column gets it on open.
  const mdir = mkdtempSync(join(tmpdir(), 'bojan-builder-model-'));
  const mraw = new DatabaseSync(join(mdir, 'm.db'));
  mraw.exec('CREATE TABLE build_jobs (id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL, thread_id TEXT NOT NULL UNIQUE, channel_id TEXT NOT NULL, requester_id TEXT NOT NULL, request TEXT NOT NULL, title TEXT, status TEXT NOT NULL, session_id TEXT, worktree_dir TEXT, branch TEXT, pr_url TEXT, error TEXT, tokens_input INTEGER NOT NULL DEFAULT 0, tokens_output INTEGER NOT NULL DEFAULT 0, tokens_reasoning INTEGER NOT NULL DEFAULT 0, tokens_cache_read INTEGER NOT NULL DEFAULT 0, tokens_cache_write INTEGER NOT NULL DEFAULT 0, cost_usd REAL NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)');
  mraw.close();
  const mdb = new BotDatabase(join(mdir, 'm.db'));
  const mj = mdb.createBuildJob({ guildId: G, threadId: 'm1', channelId: 'c', requesterId: 'u', request: 'x' });
  mdb.updateBuildJob(mj.id, { model: 'a/b' });
  check('model column migration on old build_jobs', mdb.getBuildJob(mj.id)!.model === 'a/b');
  // The same old table also had a UNIQUE thread_id: the migration rebuilt it, keeping rows.
  const mj2 = mdb.createBuildJob({ guildId: G, threadId: 'm1', channelId: 'c', requesterId: 'u', request: 'second in same thread' });
  check('old build_jobs: UNIQUE thread_id dropped by migration, rows kept', mj2.id > mj.id && mdb.getBuildJobByThread('m1')?.id === mj2.id && mdb.getBuildJob(mj.id)!.request === 'x' && mdb.getBuildJob(mj.id)!.model === 'a/b');
  mdb.close();
  const mdb2 = new BotDatabase(join(mdir, 'm.db'));
  check('thread_id migration is idempotent', mdb2.recentBuildJobs(G, 100).length === 2);
  mdb2.close();

  // Pricing
  const prices = parseGoPrices({
    data: [
      { id: 'glm-5.3', cost: { text: { input: { price: 1.4, cache: { read: 0.26 } }, output: { price: 4.4 } } } },
      { id: 'kimi', cost: { text: { input: { price: 1, cache: { read: 0.1, write: 1.25 } }, output: { price: 3 } } } },
      { id: 'nocache', cost: { text: { input: { price: 2 }, output: { price: 5 } } } },
      { id: 'noprice', cost: { text: {} } },
      { cost: {} },
      null,
    ],
  });
  check('parseGoPrices: complete entries', prices.size === 3 && JSON.stringify(prices.get('glm-5.3')) === JSON.stringify({ input: 1.4, output: 4.4, cacheRead: 0.26, cacheWrite: null }) && prices.get('kimi')!.cacheWrite === 1.25);
  check('parseGoPrices: missing cache -> input price; garbage tolerated', prices.get('nocache')!.cacheRead === 2 && parseGoPrices(null).size === 0 && parseGoPrices({ data: 'x' }).size === 0);
  const glm = prices.get('glm-5.3')!;
  const est = estimateCostUsd({ input: 8561, output: 286, reasoning: 773, cacheRead: 9472, cacheWrite: 0 }, glm);
  check('estimateCostUsd glm-5.3 example', Math.abs(est - 0.01910772) < 1e-9, String(est));
  check('estimateCostUsd cache write fallback', Math.abs(estimateCostUsd({ input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 1_000_000 }, glm) - 1.4) < 1e-9 && Math.abs(estimateCostUsd({ input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 1_000_000 }, prices.get('kimi')!) - 1.25) < 1e-9);
  check('goPriceFor: only opencode-go/*', goPriceFor('opencode-go/glm-5.3', prices) === glm && goPriceFor('anthropic/glm-5.3', prices) === null && goPriceFor('opencode-go/none', prices) === null && goPriceFor(null, prices) === null);

  // Settings form
  const cur = { enabled: false, model: 'opencode-go/glm-5.3', chatEnabled: false, chatModel: 'opencode-go/glm-5.3-flash', chatDecisionModel: 'opencode-go/jev-1.14', chatLanguages: [] as string[], maxParallelBuilds: 1, limitThreshold: 95, chatSteps: 60, planSteps: 120, buildSteps: 300 };
  check('parseBuilderForm: valid', JSON.stringify(parseBuilderForm({ enabled: '1', model: ' p/m ', chatEnabled: '1', chatModel: 'q/c' }, cur)) === JSON.stringify({ settings: { enabled: true, model: 'p/m', chatEnabled: true, chatModel: 'q/c', chatDecisionModel: 'opencode-go/jev-1.14', chatLanguages: [], maxParallelBuilds: 1, limitThreshold: 95, chatSteps: 60, planSteps: 120, buildSteps: 300 }, modelError: null }));
  check('parseBuilderForm: decision model valid / empty -> default / invalid keeps current + error', parseBuilderForm({ chatDecisionModel: ' a/b ' }, cur).settings.chatDecisionModel === 'a/b' && parseBuilderForm({ chatDecisionModel: '' }, { ...cur, chatDecisionModel: 'x/y' }).settings.chatDecisionModel === 'opencode-go/jev-1.14' && (() => { const r = parseBuilderForm({ chatDecisionModel: 'bad model' }, { ...cur, chatDecisionModel: 'x/y' }); return r.settings.chatDecisionModel === 'x/y' && r.modelError !== null && r.modelError.startsWith('Decision model'); })());
  check('parseBuilderForm: invalid model keeps current + error', (() => { const r = parseBuilderForm({ model: 'nomodel' }, { ...cur, enabled: true, model: 'x/y' }); return !r.settings.enabled && r.settings.model === 'x/y' && r.modelError !== null; })());
  check('parseBuilderForm: invalid chat model keeps current + error', (() => { const r = parseBuilderForm({ chatEnabled: '1', chatModel: 'bad model/x' }, { ...cur, chatModel: 'x/chat' }); return r.settings.chatEnabled && r.settings.chatModel === 'x/chat' && r.modelError !== null && r.modelError.startsWith('Chat model'); })());
  check('parseBuilderForm: empty -> defaults', (() => { const r = parseBuilderForm({ enabled: '1', model: '', chatModel: '' }, { ...cur, model: 'x/y', chatModel: 'x/z' }); return r.settings.model === 'opencode-go/glm-5.3' && r.settings.chatModel === 'opencode-go/glm-5.3-flash' && !r.settings.chatEnabled; })());
  check('parseChatLanguages: trims, dedupes case-insensitively, drops empties', JSON.stringify(parseChatLanguages(' Slovenian ,english,, SLOVENIAN , English ')) === JSON.stringify(['Slovenian', 'english']) && JSON.stringify(parseChatLanguages(['a', 'b, a'])) === JSON.stringify(['a', 'b']));
  check('parseChatLanguages: missing/garbage -> none; whitespace flattened; clipped at 30', parseChatLanguages(undefined).length === 0 && parseChatLanguages(7).length === 0 && parseChatLanguages('  neo   latin  ').join('|') === 'neo latin' && parseChatLanguages('x'.repeat(50))[0]!.length === 30);
  check('parseChatLanguages: capped at 8 entries', parseChatLanguages(Array.from({ length: 12 }, (_, i) => `l${i}`).join(',')).length === 8 && parseChatLanguages(Array.from({ length: 12 }, (_, i) => `l${i}`)).length === 8);
  check('parseBuilderForm: chat languages parsed from the form', parseBuilderForm({ chatLanguages: ' Slovenian, English ' }, cur).settings.chatLanguages.join(',') === 'Slovenian,English');

  check('parseBuilderForm: maxParallelBuilds parsed, clamped to 1..5, invalid keeps current', parseBuilderForm({ maxParallelBuilds: '3' }, cur).settings.maxParallelBuilds === 3 && parseBuilderForm({ maxParallelBuilds: '0' }, cur).settings.maxParallelBuilds === 1 && parseBuilderForm({ maxParallelBuilds: '-4' }, cur).settings.maxParallelBuilds === 1 && parseBuilderForm({ maxParallelBuilds: '99' }, cur).settings.maxParallelBuilds === 5 && parseBuilderForm({ maxParallelBuilds: 'abc' }, { ...cur, maxParallelBuilds: 4 }).settings.maxParallelBuilds === 4 && parseBuilderForm({ maxParallelBuilds: '2.5' }, { ...cur, maxParallelBuilds: 4 }).settings.maxParallelBuilds === 4 && parseBuilderForm({}, { ...cur, maxParallelBuilds: 2 }).settings.maxParallelBuilds === 2);

  // OpenCode Go limit gate
  check('clampLimitThreshold: 50..100, default 95', clampLimitThreshold(95) === 95 && clampLimitThreshold(50) === 50 && clampLimitThreshold(20) === 50 && clampLimitThreshold(120) === 100 && clampLimitThreshold(94.6) === 95 && clampLimitThreshold(NaN) === 95);
  check('parseLimitThreshold: parsed, clamped, invalid keeps current', parseLimitThreshold('90', 95) === 90 && parseLimitThreshold('20', 95) === 50 && parseLimitThreshold('200', 95) === 100 && parseLimitThreshold('abc', 80) === 80 && parseLimitThreshold(undefined, 80) === 80 && parseLimitThreshold('95.5', 80) === 80);
  check('parseBuilderForm: limitThreshold parsed', parseBuilderForm({ limitThreshold: '85' }, cur).settings.limitThreshold === 85 && parseBuilderForm({ limitThreshold: '10' }, cur).settings.limitThreshold === 50 && parseBuilderForm({}, { ...cur, limitThreshold: 90 }).settings.limitThreshold === 90);
  check('clampSteps: 0..1000, default fallback', clampSteps(0) === 0 && clampSteps(5000) === 1000 && clampSteps(NaN) === DEFAULT_CHAT_STEPS && clampSteps(NaN, DEFAULT_BUILD_STEPS) === DEFAULT_BUILD_STEPS && clampSteps(-7) === 0 && clampSteps(120.9) === 120 && MAX_STEPS_LIMIT === 1000);
  check('parseSteps: parsed, clamped, invalid/empty keeps current', parseSteps('0', 60) === 0 && parseSteps('250', 60) === 250 && parseSteps('5000', 60) === 1000 && parseSteps('', 60) === 60 && parseSteps('x', 60) === 60 && parseSteps(undefined, 45) === 45 && parseSteps('12.5', 45) === 45);
  check('parseBuilderForm: step limits parsed', parseBuilderForm({ chatSteps: '0', planSteps: '250', buildSteps: '9999' }, cur).settings.chatSteps === 0 && parseBuilderForm({ chatSteps: '0', planSteps: '250', buildSteps: '9999' }, cur).settings.planSteps === 250 && parseBuilderForm({ planSteps: '250', buildSteps: '9999' }, cur).settings.buildSteps === 1000 && parseBuilderForm({}, { ...cur, chatSteps: 7 }).settings.chatSteps === 7);
  const agentMd = '---\ndescription: Test agent\nmodel: p/m\nsteps: 40\n---\n\nBody line\n';
  check('withSteps: replaces the steps line, keeps the rest', (() => { const out = withSteps(agentMd, 100); return out === '---\ndescription: Test agent\nmodel: p/m\nsteps: 100\n---\n\nBody line\n' && out.split('\n').length === agentMd.split('\n').length; })());
  check('withSteps: unchanged text is returned as-is', withSteps(agentMd, 40) === agentMd && withSteps('no frontmatter\nsteps: 40\n', 100) === 'no frontmatter\nsteps: 40\n');
  check('withSteps: inserts when missing (after other frontmatter)', withSteps('---\nmodel: p/m\n---\nbody\n', 30) === '---\nmodel: p/m\nsteps: 30\n---\nbody\n');
  check('withSteps: 0 removes the line (unlimited)', withSteps(agentMd, 0) === '---\ndescription: Test agent\nmodel: p/m\n---\n\nBody line\n' && withSteps('---\nmodel: p/m\n---\nbody\n', 0) === '---\nmodel: p/m\n---\nbody\n');
  const meter = (percent: number, resetsAt: number, limited = false) => ({ percent, limited, resetsAt });
  const limitsAt = (rolling: number, weekly: number, monthly: number, t = now) => ({ rolling: meter(rolling, t + H), weekly: meter(weekly, t + 2 * D), monthly: meter(monthly, t + 20 * D) });
  check('blockingLimit: below threshold and missing limits allow', blockingLimit(null, 95) === null && blockingLimit({}, 95) === null && blockingLimit(limitsAt(94, 0, 0), 95) === null && blockingLimit(limitsAt(0, 0, 0), 50) === null);
  check('blockingLimit: at or above threshold blocks each window', blockingLimit(limitsAt(95, 0, 0), 95)?.kind === 'rolling' && blockingLimit(limitsAt(0, 99, 0), 95)?.kind === 'weekly' && blockingLimit(limitsAt(0, 0, 100), 95)?.kind === 'monthly');
  check('blockingLimit: limited flag blocks below the threshold', blockingLimit({ rolling: meter(12, now + H, true), weekly: meter(0, now + D), monthly: meter(0, now + 20 * D) }, 95)?.kind === 'rolling');
  check('blockingLimit: several blocked -> the latest reset wins', (() => { const b = blockingLimit({ rolling: meter(99, now + H), weekly: meter(96, now + 2 * D), monthly: meter(10, now + 20 * D) }, 95); return b?.kind === 'weekly' && b.resetsAt === now + 2 * D; })());
  check('blockingLimit: custom threshold', blockingLimit(limitsAt(60, 0, 0), 60)?.kind === 'rolling' && blockingLimit(limitsAt(59, 0, 0), 60) === null);
  check('formatLimitDenial: percent, reset time and countdown', (() => { const r = formatLimitDenial({ kind: 'monthly', percent: 97.4, resetsAt: now + 3 * D }, 'UTC', now); return r.includes('monthly limit') && r.includes('97%') && r.includes('Next reset:') && r.includes('in 3d') && formatLimitDenial({ kind: 'rolling', percent: 100, resetsAt: 0 }, 'UTC', now).includes('5h'); })());
  let gateNow = now;
  let limitCalls = 0;
  const gate = new LimitGate(30_000, () => gateNow);
  const busyLimits = { limitMeters: async () => { limitCalls++; return limitsAt(96, 0, 0, gateNow); } };
  const denied = await gate.check(busyLimits, 95, 'UTC');
  check('LimitGate: blocks over the threshold and caches the answer', denied !== null && (await gate.check(busyLimits, 95, 'UTC')) === denied && limitCalls === 1, String(denied));
  gateNow = now + 31_000;
  const idleLimits = { limitMeters: async () => { limitCalls++; return limitsAt(0, 0, 0, gateNow); } };
  check('LimitGate: allows again after the TTL once the limit reset', (await gate.check(idleLimits, 95, 'UTC')) === null && limitCalls === 2);
  check('LimitGate: read failure allows requests', (await new LimitGate(0, () => gateNow).check({ limitMeters: async () => { throw new Error('boom'); } }, 95, 'UTC')) === null);

  {
    const lg = new LimitGate(0, () => gateNow);
    check('LimitGate: lastLimits null before any reading', lg.lastLimits === null);
    const reading = limitsAt(42, 18, 7, gateNow);
    await lg.check({ limitMeters: async () => reading }, 95, 'UTC');
    check('LimitGate: remembers the last reading', lg.lastLimits === reading);
    await lg.check({ limitMeters: async () => { throw new Error('boom'); } }, 95, 'UTC');
    check('LimitGate: keeps the last reading on a failed read', lg.lastLimits === reading);
    await lg.check({ limitMeters: async () => null }, 95, 'UTC');
    check('LimitGate: keeps the last reading when none is returned', lg.lastLimits === reading);
  }
  const skipBase = { directed: true, admin: true, buildingEnabled: true, text: 'x' };
  check('decisionSkipReason: null when it runs', decisionSkipReason(skipBase) === null);
  check('decisionSkipReason: each reason', decisionSkipReason({ ...skipBase, jobActive: true }) === 'job_active' && decisionSkipReason({ ...skipBase, directed: false }) === 'not_directed' && decisionSkipReason({ ...skipBase, buildingEnabled: false }) === 'building_disabled' && decisionSkipReason({ ...skipBase, admin: false }) === 'not_admin' && decisionSkipReason({ ...skipBase, text: '  ' }) === 'empty');
  check('formatDecisionNote: failed', formatDecisionNote({ kind: 'failed', error: 'Model not found: opencode-go/jev-1.14' }) === 'This message was not started as a feature build: the feature-request check failed (Model not found: opencode-go/jev-1.14).');
  check('formatDecisionNote: low score', formatDecisionNote({ kind: 'not_feature', probability: 0.39 }) === 'This message was not started as a feature build: the check scored it 0.39, below 0.5.' && formatDecisionNote({ kind: 'not_feature', probability: null }).includes('no answer'));
  check('formatDecisionNote: skip reasons', formatDecisionNote({ kind: 'skipped', reason: 'building_disabled' }).includes('building is disabled in the dashboard') && formatDecisionNote({ kind: 'skipped', reason: 'not_admin' }).includes('only admins can request builds') && formatDecisionNote({ kind: 'skipped', reason: 'job_active' }).includes('a build job is already active in this thread') && formatDecisionNote({ kind: 'skipped', reason: 'not_directed' }).includes('not addressed') && formatDecisionNote({ kind: 'skipped', reason: 'empty' }).includes('no text'));
  check('formatDecisionNote: feature', formatDecisionNote({ kind: 'feature' }).includes('was started as a feature build'));
  check('formatUsageLine: full limits', (() => { const u = formatUsageLine(limitsAt(42, 18, 7), 95, 'UTC', now); return u.startsWith('OpenCode Go usage: 5h 42% (resets ') && u.includes('weekly 18%') && u.includes('monthly 7%') && u.includes('in 1h') && u.endsWith('requests are refused at 95%.'); })());
  check('formatUsageLine: partial limits', (() => { const u = formatUsageLine({ weekly: meter(18, now + 2 * D) }, 90, 'UTC', now); return u.includes('weekly 18%') && !u.includes('5h') && !u.includes('monthly') && u.includes('90%'); })());
  check('formatUsageLine: null/empty -> unknown', formatUsageLine(null, 95, 'UTC', now) === 'OpenCode Go usage: unknown.' && formatUsageLine({}, 95, 'UTC', now) === 'OpenCode Go usage: unknown.');
  check('formatSystemStatus: one block with usage and reason', (() => { const s = formatSystemStatus({ outcome: { kind: 'skipped', reason: 'not_admin' }, limits: null, limitThreshold: 95, timeZone: 'UTC', now }); return s.startsWith('[system status] OpenCode Go usage: unknown.') && s.includes('only admins can request builds') && !s.includes('\n'); })());

  // Chat assistant: pure helpers
  const cr1 = parseChatReply('Node 24 is the LTS.\nSource: https://nodejs.org\n```json\n{"reply": true, "feature_request": null}\n```');
  check('parseChatReply: reply true', cr1.reply && cr1.visible.startsWith('Node 24') && !cr1.visible.includes('```') && !cr1.missingBlock);
  const cr2 = parseChatReply('ignored text\n```json\n{"reply": false}\n```');
  check('parseChatReply: reply false in the block no longer hides the text', cr2.reply && cr2.visible === 'ignored text' && !cr2.missingBlock);
  const cr4 = parseChatReply('Just some text without a block');
  check('parseChatReply: missing block -> never posted, flagged', !cr4.reply && cr4.visible === '' && cr4.missingBlock);
  const cr5 = parseChatReply('Text\n```json\n{not json}\n```');
  check('parseChatReply: invalid json -> never posted, flagged', !cr5.reply && cr5.visible === '' && cr5.missingBlock);
  check('parseChatReply: empty -> flagged; block with no text -> no reply', !parseChatReply('').reply && parseChatReply('').missingBlock && !parseChatReply('```json\n{"reply": true}\n```').reply);
  check('isFeatureRequest: threshold 0.5, null = no', isFeatureRequest(0.96) && isFeatureRequest(0.5) && !isFeatureRequest(0.49) && !isFeatureRequest(null) && !isFeatureRequest(NaN) && isFeatureRequest(0.7, 0.7));
  check('FEATURE_REQUEST_QUESTION: shape, stated wants count, no "ship this" needed', FEATURE_REQUEST_QUESTION.name === 'feature_request' && FEATURE_REQUEST_QUESTION.instructions.includes('stated want') && FEATURE_REQUEST_QUESTION.instructions.includes('No "build it" or "ship this" is needed') && FEATURE_REQUEST_QUESTION.instructions.includes('should be based on messages sent') && FEATURE_REQUEST_QUESTION.criteria.false.includes('question about how the bot works') && !FEATURE_REQUEST_QUESTION.criteria.false.includes('discussing'));
  check('BUILD_BUTTON_RULE: prepended, never promises a plan', withBuildUiRule('body').startsWith(BUILD_BUTTON_RULE) && withBuildUiRule('body').endsWith('body') && BUILD_BUTTON_RULE.includes('Approve & build') && BUILD_BUTTON_RULE.includes('no plan is being made') && BUILD_BUTTON_RULE.includes('Never say you will make, post or start a plan') && BUILD_BUTTON_RULE.includes('@bojan build it') && !BUILD_BUTTON_RULE.includes("you'll make a plan"));
  check('formatDecisionInput: plain message only', formatDecisionInput({ text: ' add a beer reaction ' }) === 'Latest message (the one to classify):\nadd a beer reaction');
  check('formatDecisionInput: with reply line', formatDecisionInput({ text: 'do this', replyTo: { name: 'Ana', text: 'we need dark mode' } }) === 'The latest message replies to Ana: we need dark mode\n\nLatest message (the one to classify):\ndo this' && formatDecisionInput({ text: 'x', replyTo: { name: 'Ana', text: '  ' } }) === 'Latest message (the one to classify):\nx');
  const di = formatDecisionInput({ text: 'ship this', history: [{ name: 'Ana', text: 'what about a /joke command?' }, { name: 'Bob', text: 'multi\nline   idea' }, { name: 'Cy', text: '  ' }] });
  check('formatDecisionInput: history oldest first, then the latest message', di.startsWith('Recent thread messages') && di.indexOf('Ana: what about a /joke command?') < di.indexOf('Bob: multi line idea') && !di.includes('Cy:') && di.endsWith('Latest message (the one to classify):\nship this'));
  const diBig = formatDecisionInput({ text: 'go', history: Array.from({ length: 20 }, (_, i) => ({ name: 'U', text: `${i} ${'q'.repeat(400)}` })), maxChars: 1000 });
  check('formatDecisionInput: history clipped by dropping oldest', !diBig.includes('U: 0 ') && diBig.includes(`U: 19 `) && diBig.length < 1400);
  const sl = sinceLastBotMessage([{ authorId: 'u1', text: 'a' }, { authorId: 'bot', text: 'b' }, { authorId: 'u2', text: 'c' }, { authorId: 'u1', text: 'd' }], 'bot');
  check('sinceLastBotMessage: keeps only messages after the bot\'s last one', sl.map((m) => m.text).join('') === 'cd');
  check('sinceLastBotMessage: bot never spoke -> all; bot last -> none; empty -> empty', sinceLastBotMessage([{ authorId: 'u1', text: 'a' }, { authorId: 'u2', text: 'b' }], 'bot').length === 2 && sinceLastBotMessage([{ authorId: 'u1', text: 'a' }, { authorId: 'bot', text: 'b' }], 'bot').length === 0 && sinceLastBotMessage([], 'bot').length === 0);
  const tc = formatThreadContext(['Ann (1): hi', '  ', 'Bob (2): ship it?']);
  check('formatThreadContext: header + lines, empty -> empty', tc === 'Other messages in the thread since your last reply (context, not addressed to you):\nAnn (1): hi\nBob (2): ship it?' && formatThreadContext([]) === '' && formatThreadContext(['  ']) === '');
  check('formatThreadContext: keeps newest lines within limits', formatThreadContext(Array.from({ length: 40 }, (_, i) => `L${i}`), { maxLines: 3 }).endsWith('L37\nL38\nL39') && !formatThreadContext(Array.from({ length: 40 }, (_, i) => `L${i}`), { maxLines: 3 }).includes('L36'));
  check('featureRequestText: plain and with reply', featureRequestText({ text: ' add x ' }) === 'add x' && featureRequestText({ text: 'do this', replyTo: { name: 'Ana', text: 'dark mode' } }) === 'In reply to Ana: dark mode\n\ndo this');
  check('shouldRunDecision: needs directed + admin + enabled + text', shouldRunDecision({ directed: true, admin: true, buildingEnabled: true, text: 'x' }) && !shouldRunDecision({ directed: false, admin: true, buildingEnabled: true, text: 'x' }) && !shouldRunDecision({ directed: true, admin: false, buildingEnabled: true, text: 'x' }) && !shouldRunDecision({ directed: true, admin: true, buildingEnabled: false, text: 'x' }) && !shouldRunDecision({ directed: true, admin: true, buildingEnabled: true, text: '  ' }));

  const long = Array.from({ length: 60 }, (_, i) => `line ${i} ${'x'.repeat(60)}`).join('\n');
  const chunks = chunkMessage(long, 2000);
  check('chunkMessage: <=2000 each, split at line boundaries, nothing lost', chunks.length > 1 && chunks.every((c) => c.length <= 2000) && chunks.join('\n') === long && chunks.every((c) => c.split('\n').every((l) => l.startsWith('line '))));
  check('chunkMessage: short text is one chunk; empty -> none', chunkMessage('hello').length === 1 && chunkMessage('  ').length === 0);
  const wall = chunkMessage(`${'word '.repeat(900)}`.trim(), 2000);
  check('chunkMessage: a single long line is split at spaces', wall.length === 3 && wall.every((c) => c.length <= 2000 && !c.startsWith(' ') && !c.endsWith(' ')));
  check('chunkMessage: unbroken text is hard-split', chunkMessage('y'.repeat(4500), 2000).map((c) => c.length).join(',') === '2000,2000,500');

  check('formatChatMessage', formatChatMessage({ name: 'Ann', id: '42', text: ' hi ' }) === 'Ann (42): hi' && formatChatMessage({ name: 'Ann', id: '42', text: 'see', extras: ['[attachment] a.png: https://cdn/x.png'] }) === 'Ann (42): see\n  [attachment] a.png: https://cdn/x.png');
  const ip = formatInitialPrompt({ channelName: 'general', trigger: { name: 'Bob', id: '7', text: '@bojan what is this?' }, referenced: { name: 'Ann', id: '42', text: 'look at this', extras: ['[embed] Title — https://e.com'] } });
  check('formatInitialPrompt: reference first, then the mention', ip.includes('#general') && ip.indexOf('Ann (42): look at this') < ip.indexOf('Bob (7): @bojan what is this?') && ip.includes('https://e.com'));
  check('formatInitialPrompt: no reference, no channel', (() => { const p = formatInitialPrompt({ channelName: null, trigger: { name: 'Bob', id: '7', text: 'hey' }, referenced: null }); return !p.includes('replied to') && !p.includes('#') && p.includes('Bob (7): hey'); })());
  const entries = Array.from({ length: 30 }, (_, i) => ({ name: 'U', id: String(i), text: `message ${i}` }));
  const tr = formatTranscript(entries).split('\n');
  check('formatTranscript: all 30 recent messages kept (limit 50), oldest first', tr.length === 30 && tr[0] === 'U (0): message 0' && tr[29] === 'U (29): message 29' && formatTranscript(Array.from({ length: 80 }, (_, i) => ({ name: 'U', id: String(i), text: `m${i}` }))).split('\n').length === 50);
  const bigTr = formatTranscript([{ name: 'A', id: '1', text: 'a'.repeat(900) }, { name: 'B', id: '2', text: 'multi\nline   text' }], { perMessage: 100 });
  check('formatTranscript: trims long messages, flattens whitespace', bigTr.split('\n').length === 2 && bigTr.split('\n')[0]!.length <= 'A (1): '.length + 100 && bigTr.endsWith('B (2): multi line text'));
  const capped = formatTranscript(Array.from({ length: 20 }, (_, i) => ({ name: 'U', id: String(i), text: 'z'.repeat(400) })), { maxChars: 1000 });
  check('formatTranscript: drops oldest to stay under maxChars', capped.length <= 1000 && capped.endsWith('U (19): ' + 'z'.repeat(400)) && capped.split('\n').length < 20);
  check('chatThreadNameFor', chatThreadNameFor('  what is\nnode?  ') === 'what is node?' && chatThreadNameFor('') === 'chat' && chatThreadNameFor('a'.repeat(300)).length === 100);
  const bn = formatBuildNote({ jobId: 7, title: 'Ping', event: 'pr_opened', prUrl: 'https://github.com/a/b/pull/9', summary: 'Adds\n/ping.' });
  check('formatBuildNote: pr_opened', bn === '[build update] job #7 "Ping": PR opened https://github.com/a/b/pull/9 — Adds /ping.');
  check('formatBuildNote: approved includes plan, others', formatBuildNote({ jobId: 1, title: null, event: 'approved', plan: '- do x' }).includes('plan approved, building now. Plan:\n- do x') && formatBuildNote({ jobId: 1, title: 'T', event: 'merged', prUrl: 'u' }) === '[build update] job #1 "T": PR merged u' && formatBuildNote({ jobId: 1, title: 'T', event: 'closed' }).includes('closed without merging') && formatBuildNote({ jobId: 1, title: 'T', event: 'failed', reason: 'boom\nbad' }) === '[build update] job #1 "T": failed — boom bad' && formatBuildNote({ jobId: 1, title: 'T', event: 'cancelled' }).endsWith('cancelled'));
  check('formatBuildNote: long plan clipped', formatBuildNote({ jobId: 1, title: 'T', event: 'approved', plan: 'p'.repeat(5000) }).length < 2700);
  const js = (status: string, extra: Partial<{ queuePosition: number | null; sinceMs: number; prUrl: string | null; title: string | null }> = {}) =>
    formatJobStatus({ jobId: 4, title: 'Ping', request: 'add /ping', status, queuePosition: null, sinceMs: 7 * 60_000, prUrl: null, ...extra });
  check('formatJobStatus: planning', js('planning').startsWith('[build status] job #4 "Ping"') && js('planning').includes('context') && js('planning').includes('add /ping'));
  check('formatJobStatus: awaiting_input', js('awaiting_input').includes('reply to the posted plan'));
  check('formatJobStatus: queued', js('queued', { queuePosition: 2 }).includes('position 2') && !js('queued').includes('position'));
  check('formatJobStatus: building', js('building').includes('7 min') && js('building', { title: null }).includes('job #4 —'));
  check('formatJobStatus: pr_open', js('pr_open', { prUrl: 'https://x/pull/1' }).includes('https://x/pull/1'));
  check('formatJobStatus: other statuses empty', js('merged') === '' && js('failed') === '');
  check('withNotes', withNotes([], 'hi') === 'hi' && withNotes(['a', 'b'], 'hi') === 'a\nb\n\nhi');
  check('languageDirective: empty list -> no rule', languageDirective([]) === '' && languageDirective(['Slovenian']).length > 0);
  check('withLanguageRule: untouched without languages, rule first otherwise', withLanguageRule('hi', []) === 'hi' && withLanguageRule('hi', ['Slovenian', 'English']).startsWith('[language rule]') && withLanguageRule('hi', ['Slovenian', 'English']).includes('Slovenian, English') && withLanguageRule('hi', ['Slovenian', 'English']).endsWith('\n\nhi'));
  check('replaceBotMention', replaceBotMention('<@123> and <@!123> hi <@456>', '123', 'bojan') === '@bojan and @bojan hi <@456>');


  // ---- build queue, resume, conflict fix (pure) ----
  const qj = (id: number, approvedAt: number | null, createdAt = 0) => ({ id, approvedAt, createdAt });
  const queue = [qj(5, 300), qj(3, 100), qj(4, 100), qj(9, null, 50)];
  check('sortQueue: approval time then id (null approvedAt falls back to createdAt)', sortQueue(queue).map((j) => j.id).join(',') === '9,3,4,5');
  check('queuePosition: 1-based, 0 when absent', queuePosition(queue, 9) === 1 && queuePosition(queue, 5) === 4 && queuePosition(queue, 77) === 0);
  check('freeSlots', freeSlots(0, 1) === 1 && freeSlots(1, 1) === 0 && freeSlots(3, 2) === 0 && freeSlots(1, 3) === 2);
  check('pickJobsToStart: FIFO up to free slots', pickJobsToStart(queue, 0, 2).map((j) => j.id).join(',') === '9,3' && pickJobsToStart(queue, 1, 1).length === 0 && pickJobsToStart(queue, 1, 3).map((j) => j.id).join(',') === '9,3' && pickJobsToStart([], 0, 3).length === 0);

  check('prInfoFromJson: dirty open PR is a conflict', JSON.stringify(prInfoFromJson({ state: 'open', mergeable: false, mergeable_state: 'dirty' })) === '{"state":"open","mergeability":"conflict"}');
  check('prInfoFromJson: mergeable null / unknown is unknown', prInfoFromJson({ state: 'open', mergeable: null, mergeable_state: 'unknown' }).mergeability === 'unknown' && prInfoFromJson({ state: 'open' }).mergeability === 'unknown' && prInfoFromJson({ state: 'open', mergeable: true, mergeable_state: 'unknown' }).mergeability === 'unknown');
  check('prInfoFromJson: clean / blocked / behind are ok', ['clean', 'blocked', 'behind', 'unstable'].every((m) => prInfoFromJson({ state: 'open', mergeable: true, mergeable_state: m }).mergeability === 'ok'));
  check('prInfoFromJson: merged and closed ignore mergeability; prStateFromJson unchanged', prInfoFromJson({ state: 'closed', merged: true, mergeable_state: 'dirty' }).state === 'merged' && prInfoFromJson({ state: 'closed', merged: true, mergeable_state: 'dirty' }).mergeability === 'ok' && prInfoFromJson({ state: 'closed', mergeable: null }).state === 'closed' && prInfoFromJson({ state: 'closed', mergeable: null }).mergeability === 'ok' && prStateFromJson({ state: 'open', mergeable_state: 'dirty' }) === 'open');

  check('lastConversationIsAssistant: skips idle/other message types', lastConversationIsAssistant([{ type: 'idle' }, { type: 'agent-switched' }, { type: 'assistant' }, { type: 'user' }]) && !lastConversationIsAssistant([{ type: 'system' }, { type: 'user' }, { type: 'assistant' }]) && !lastConversationIsAssistant([{ type: 'user' }]) && lastConversationIsAssistant([]) && lastConversationIsAssistant([{ type: 'idle' }]));
  {
    const tagged = Object.assign(new Error('Authentication required'), { _tag: 'UnauthorizedError' });
    check('isAuthError: tagged UnauthorizedError, 401 status, message, nested cause', isAuthError(tagged) && isAuthError({ status: 401 }) && isAuthError({ response: { status: 401 } }) && isAuthError(new Error('Authentication required')) && isAuthError(new Error('x', { cause: tagged })));
    check('isAuthError: other errors are not auth errors', !isAuthError(new Error('connection refused')) && !isAuthError({ status: 500 }) && !isAuthError(null) && !isAuthError('Authentication required'));
  }
  const okBuild = `done\n${json({ status: 'pr_opened', pr_url: 'https://github.com/a/b/pull/1', summary: 's' })}`;
  const okPlan = `plan\n${json({ status: 'needs_input', title: 'T', plan: 'p', questions: [] })}`;
  const rep = (text: string, finish: string | null = 'stop', error: string | null = null) => ({ text, finish, error });
  check('decideRecovery: valid build result is handled', decideRecovery({ kind: 'build', reply: rep(okBuild), lastIsAssistant: true, resumeCount: 0 }).action === 'handle' && decideRecovery({ kind: 'build', reply: rep(okBuild), lastIsAssistant: true, resumeCount: 2 }).action === 'handle');
  check('decideRecovery: build without json block resumes', decideRecovery({ kind: 'build', reply: rep('working on it'), lastIsAssistant: true, resumeCount: 0 }).action === 'resume' && decideRecovery({ kind: 'build', reply: rep('x\n```json\n{bad}\n```'), lastIsAssistant: true, resumeCount: 1 }).action === 'resume');
  check('decideRecovery: error finish or unanswered prompt resumes even with a (stale) valid result', decideRecovery({ kind: 'build', reply: rep(okBuild, 'error', 'boom'), lastIsAssistant: true, resumeCount: 0 }).action === 'resume' && decideRecovery({ kind: 'build', reply: rep(okBuild), lastIsAssistant: false, resumeCount: 0 }).action === 'resume' && decideRecovery({ kind: 'build', reply: rep(okBuild, 'tool-calls'), lastIsAssistant: true, resumeCount: 0 }).action === 'resume');
  const failDec = decideRecovery({ kind: 'build', reply: rep('nope'), lastIsAssistant: true, resumeCount: 2 });
  check('decideRecovery: fails after 2 resume attempts with a reason', failDec.action === 'fail' && failDec.reason.includes('2 resume attempts'), JSON.stringify(failDec));
  check('decideRecovery: plan with valid result handled; clean plain text handled; empty/interrupted resumes', decideRecovery({ kind: 'plan', reply: rep(okPlan), lastIsAssistant: true, resumeCount: 0 }).action === 'handle' && decideRecovery({ kind: 'plan', reply: rep('Which store?'), lastIsAssistant: true, resumeCount: 0 }).action === 'handle' && decideRecovery({ kind: 'plan', reply: rep(''), lastIsAssistant: true, resumeCount: 0 }).action === 'resume' && decideRecovery({ kind: 'plan', reply: rep('half', null, 'x'), lastIsAssistant: true, resumeCount: 1 }).action === 'resume' && decideRecovery({ kind: 'plan', reply: rep(''), lastIsAssistant: true, resumeCount: 2 }).action === 'fail');
  {
    check('planner message attribution', formatPlannerMessage('Game Explorer', 'add medals') === 'Message from Discord user "Game Explorer": add medals');
    check('planner message quote in name', formatPlannerMessage('Ga"me', 'x') === `Message from Discord user "Ga'me": x`);
    const p = followUpPrompt(['Tim: a', 'Tim: b'], ['Bob: hi'], 'CTX:');
    check('follow-up prompt', p.startsWith('CTX:\nBob: hi\n\n') && p.includes(`${FOLLOW_UP_HEADER}\nTim: a\nTim: b`) && p.includes('can not approve') && followUpPrompt(['x']) === `${FOLLOW_UP_HEADER}\nx`);
    check('shouldHoldPlanReply', !shouldHoldPlanReply({ pendingFollowUps: 0, error: false, planStatus: 'needs_input' }) && !shouldHoldPlanReply({ pendingFollowUps: 1, error: true, planStatus: null }) && !shouldHoldPlanReply({ pendingFollowUps: 1, error: false, planStatus: 'cancelled' }) && shouldHoldPlanReply({ pendingFollowUps: 1, error: false, planStatus: 'needs_input' }) && shouldHoldPlanReply({ pendingFollowUps: 2, error: false, planStatus: 'approved' }) && shouldHoldPlanReply({ pendingFollowUps: 1, error: false, planStatus: null }));
    check('follow-up approval downgraded', guardPlanStatus({ status: 'approved', planPostedAt: 2000, latestUserMessageAt: 1000 }) === 'needs_input');
  }
  check('transient agent errors', isTransientAgentError('aborted: Step interrupted') && isTransientAgentError('APIError: 503 Service Unavailable') && isTransientAgentError('The model run ended with an error.') && isTransientAgentError('fetch failed') && isTransientAgentError('overloaded_error: Overloaded'));
  check('permanent agent errors', !isTransientAgentError(null) && !isTransientAgentError('ProviderAuthError: invalid api key') && !isTransientAgentError('ContextOverflowError: prompt is too long') && !isTransientAgentError('MessageOutputLengthError: output length exceeded') && !isTransientAgentError('something odd'));
  check('resume / conflict prompts', BUILD_RESUME_PROMPT.includes('gh pr view') && BUILD_RESUME_PROMPT.includes('json block') && conflictFixPrompt('https://github.com/a/b/pull/1').includes('git merge origin/main') && conflictFixPrompt('https://github.com/a/b/pull/1').includes('no force push') && conflictFixPrompt('https://github.com/a/b/pull/1').includes('https://github.com/a/b/pull/1'));
  const ca = (o: Partial<Parameters<typeof conflictAction>[0]>) => conflictAction({ conflict: 'conflict', fixAttempts: 0, notified: false, slotFree: true, sinceUpdateMs: 10 * CONFLICT_SETTLE_MS, ...o });
  check('conflictAction: fix when slot free, wait otherwise, unknown/ok do nothing', ca({}) === 'fix' && ca({ slotFree: false }) === 'wait' && ca({ conflict: 'unknown' }) === 'none' && ca({ conflict: 'ok' }) === 'none');
  check('conflictAction: after the attempt notify once (after settling), never a second fix', ca({ fixAttempts: 1 }) === 'notify' && ca({ fixAttempts: 1, notified: true }) === 'none' && ca({ fixAttempts: 1, sinceUpdateMs: 1000 }) === 'none' && ca({ fixAttempts: 1, slotFree: false }) === 'notify');

  const nt = (event: Parameters<typeof formatBuildNote>[0]['event'], extra: object = {}) => formatBuildNote({ jobId: 4, title: 'T', event, ...extra });
  check('formatBuildNote: queued / resumed', nt('queued', { position: 2, plan: '- x' }) === '[build update] job #4 "T": plan approved, queued for a build slot (#2 in line). Plan:\n- x' && nt('resumed').includes('restarted') && nt('resumed').includes('resuming'));
  check('formatBuildNote: conflict started / fixed / failed', nt('conflict_fix_started', { prUrl: 'u' }).includes('merge conflicts with main; trying to fix') && nt('conflict_fixed', { prUrl: 'u' }) === '[build update] job #4 "T": merge conflicts fixed. u' && nt('conflict_failed', { prUrl: 'u', reason: 'bad\nmerge' }).includes('needs a manual merge. u bad merge'));

  check('guardPlanStatus: approval needs a plan card and a later user message', guardPlanStatus({ status: 'approved', planPostedAt: null, latestUserMessageAt: 5 }) === 'needs_input' && guardPlanStatus({ status: 'approved', planPostedAt: 10, latestUserMessageAt: 5 }) === 'needs_input' && guardPlanStatus({ status: 'approved', planPostedAt: 10, latestUserMessageAt: 10 }) === 'needs_input' && guardPlanStatus({ status: 'approved', planPostedAt: 10, latestUserMessageAt: null }) === 'needs_input' && guardPlanStatus({ status: 'approved', planPostedAt: 10, latestUserMessageAt: 11 }) === 'approved');
  check('guardPlanStatus: cancelled and needs_input unaffected', guardPlanStatus({ status: 'cancelled', planPostedAt: null, latestUserMessageAt: null }) === 'cancelled' && guardPlanStatus({ status: 'needs_input', planPostedAt: 1, latestUserMessageAt: 2 }) === 'needs_input');
  check('planChanged: first plan, whitespace-only diff, real diff, empty next', planChanged(null, 'a') && !planChanged('- a\n- b', '-  a   - b\n') && planChanged('- a', '- a\n- c') && !planChanged('- a', '  ') && planChanged(null, ''));

  // Several planning jobs run in parallel (different threads); one non-terminal job per thread.
  const pdb = new BotDatabase(join(mkdtempSync(join(tmpdir(), 'bojan-par-')), 'p.db'));
  const pj1 = pdb.createBuildJob({ guildId: G, threadId: 'pt1', channelId: 'c', requesterId: 'u', request: 'a' });
  const pj2 = pdb.createBuildJob({ guildId: G, threadId: 'pt2', channelId: 'c', requesterId: 'u', request: 'b' });
  const pj3 = pdb.createBuildJob({ guildId: G, threadId: 'pt3', channelId: 'c', requesterId: 'u', request: 'c' });
  pdb.setBuildJobStatus(pj2.id, 'awaiting_input');
  check('concurrent planning jobs in different threads', pdb.listBuildJobsByStatus(['planning', 'awaiting_input']).length === 3 && pdb.activeBuildJobInThread('pt1')?.id === pj1.id && pdb.activeBuildJobInThread('pt2')?.id === pj2.id && pdb.activeBuildJobInThread('other') === null && pdb.countBuildingJobs() === 0);
  pdb.updateBuildJob(pj3.id, { approvedAt: 500 });
  pdb.setBuildJobStatus(pj3.id, 'queued');
  pdb.updateBuildJob(pj1.id, { approvedAt: 400 });
  pdb.setBuildJobStatus(pj1.id, 'queued');
  check('queued jobs: approvedAt stored, still own their thread, do not use a slot', pdb.activeBuildJobInThread('pt3')?.status === 'queued' && pdb.countBuildingJobs() === 0 && sortQueue(pdb.listBuildJobsByStatus(['queued'])).map((j) => j.id).join(',') === `${pj1.id},${pj3.id}` && pdb.getBuildJob(pj3.id)!.approvedAt === 500);
  pdb.setBuildJobStatus(pj1.id, 'building');
  check('countBuildingJobs counts building (incl. fix runs)', pdb.countBuildingJobs() === 1);
  check('new columns default', pj2.approvedAt === null && pj2.resumeCount === 0 && pj2.fixAttempts === 0 && !pj2.conflictNotified);
  pdb.updateBuildJob(pj2.id, { resumeCount: 2, fixAttempts: 1, conflictNotified: true });
  const pj2b = pdb.getBuildJob(pj2.id)!;
  check('resume_count / fix_attempts / conflict_notified persist', pj2b.resumeCount === 2 && pj2b.fixAttempts === 1 && pj2b.conflictNotified === true);
  pdb.updateBuildJob(pj2.id, { planMessageId: 'm9', planPostedAt: 77, lastPlan: '- p', triggerMessageId: 'm1' });
  const pj2c = pdb.getBuildJob(pj2.id)!;
  check('plan tracking columns persist (new default null)', pj2.planPostedAt === null && pj2.lastPlan === null && pj2.triggerMessageId === null && pj2c.planMessageId === 'm9' && pj2c.planPostedAt === 77 && pj2c.lastPlan === '- p' && pj2c.triggerMessageId === 'm1' && pdb.createBuildJob({ guildId: G, threadId: 'pt9', channelId: 'c', requesterId: 'u', request: 'z', triggerMessageId: 'tm' }).triggerMessageId === 'tm');
  pdb.updateBuildJob(pj2.id, { resumeCount: 0 });
  check('resume_count can be reset to 0 (per-phase budget)', pdb.getBuildJob(pj2.id)!.resumeCount === 0);
  const qhtml = requestsPage({ jobs: pdb.recentBuildJobs(G, 50), totals: pdb.buildUsageTotals(G), chatTotals: pdb.chatUsageTotals(G), chats: [], page: 1, pages: 1, pageSize: 50, chatPage: 1, chatPages: 1, chatPageSize: 20, guildId: G, timezone: 'UTC', members: {}, user: { username: 'x', avatar: 'a' }, queuePositions: { [pj3.id]: 1 } });
  check('requests page shows queued position', qhtml.includes('queued #1'));

  // Migration: an older build_jobs table (no queue/resume/fix columns) gains them.
  const qdir = mkdtempSync(join(tmpdir(), 'bojan-queue-old-'));
  const qraw = new DatabaseSync(join(qdir, 'q.db'));
  qraw.exec(`CREATE TABLE build_jobs (id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL, thread_id TEXT NOT NULL, channel_id TEXT NOT NULL, requester_id TEXT NOT NULL, request TEXT NOT NULL, title TEXT, status TEXT NOT NULL, session_id TEXT, worktree_dir TEXT, branch TEXT, pr_url TEXT, error TEXT, model TEXT, tokens_input INTEGER NOT NULL DEFAULT 0, tokens_output INTEGER NOT NULL DEFAULT 0, tokens_reasoning INTEGER NOT NULL DEFAULT 0, tokens_cache_read INTEGER NOT NULL DEFAULT 0, tokens_cache_write INTEGER NOT NULL DEFAULT 0, cost_usd REAL NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`);
  qraw.exec(`INSERT INTO build_jobs (guild_id, thread_id, channel_id, requester_id, request, status, created_at, updated_at) VALUES ('g', 't', 'c', 'u', 'old', 'building', 1, 1)`);
  qraw.close();
  const qdb = new BotDatabase(join(qdir, 'q.db'));
  const qold = qdb.getBuildJob(1)!;
  check('old build_jobs gets approved_at / resume_count / fix_attempts / conflict_notified', qold.approvedAt === null && qold.resumeCount === 0 && qold.fixAttempts === 0 && qold.conflictNotified === false && qdb.countBuildingJobs() === 1);
  check('old build_jobs gets plan tracking columns', qold.triggerMessageId === null && qold.planMessageId === null && qold.planPostedAt === null && qold.lastPlan === null);
  qdb.updateBuildJob(1, { approvedAt: 7, resumeCount: 1, planPostedAt: 5, lastPlan: 'p' });
  check('migrated columns are writable', qdb.getBuildJob(1)!.approvedAt === 7 && qdb.getBuildJob(1)!.resumeCount === 1);
  qdb.close();

  // Migration: a database from before build_jobs gets the table on open.
  const odir = mkdtempSync(join(tmpdir(), 'bojan-builder-old-'));
  const raw = new DatabaseSync(join(odir, 'old.db'));
  raw.exec('CREATE TABLE bot_state (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
  raw.close();
  const odb = new BotDatabase(join(odir, 'old.db'));
  check('old database gets build_jobs on open', odb.recentBuildJobs(G, 100).length === 0 && !odb.getBuilderSettings().enabled);
  odb.close();
}

{
  check('buildingActivity: none -> null', buildingActivity([]) === null);
  check('buildingActivity: one title', buildingActivity(['Add dark mode']) === 'Building Add dark mode');
  check('buildingActivity: untitled falls back', buildingActivity([null]) === 'Building a feature' && buildingActivity(['  ']) === 'Building a feature');
  check('buildingActivity: several jobs', buildingActivity(['a', null, 'c']) === 'Building 3 features');
  const longActivity = buildingActivity(['x'.repeat(300)]) ?? '';
  check('buildingActivity: clipped to 120', longActivity.length === 120 && longActivity.endsWith('…'));
  check('reactionChannelFor: starter message -> parent, others -> thread', reactionChannelFor('T1', 'T1', 'P1') === 'P1' && reactionChannelFor('M2', 'T1', 'P1') === 'T1');
  check('pickReplyTarget: empty batch', pickReplyTarget([]) === null);
  check('pickReplyTarget: latest directed wins', pickReplyTarget([{ messageId: '1', directed: true }, { messageId: '2', directed: true }, { messageId: '3', directed: false }]) === '2');
  check('pickReplyTarget: falls back to last message', pickReplyTarget([{ messageId: '1', directed: false }, { messageId: '2', directed: false }]) === '2');
  {
    const att = (name: string, contentType: string | null, size: number) => ({ name, url: `https://cdn/${name}`, contentType, size });
    const picked = selectImages([att('a.png', 'image/png', 100), att('doc.pdf', 'application/pdf', 100), att('b.jpg', 'image/jpeg; charset=x', 100), att('none', null, 100), att('huge.png', 'image/png', 6 * 1024 * 1024)]);
    check('selectImages: only images, in order, within size', picked.map((p) => p.name).join(',') === 'a.png,b.jpg' && picked[1]!.mime === 'image/jpeg');
    check('selectImages: capped at 4', selectImages(Array.from({ length: 7 }, (_, i) => att(`${i}.png`, 'image/png', 1))).length === 4);
    check('selectImages: empty', selectImages([]).length === 0);
  }
}

{
  // ---- session transcript page + cache percent ----
  check('cachePercent: zero denominator', cachePercent({ input: 0, cacheRead: 0, cacheWrite: 0 }) === 0);
  check('cachePercent: normal case', cachePercent({ input: 100, cacheRead: 700, cacheWrite: 200 }) === 70);
  check('cachePercent: rounds to whole percent', cachePercent({ input: 2, cacheRead: 1, cacheWrite: 0 }) === 33 && cachePercent({ input: 1, cacheRead: 2, cacheWrite: 0 }) === 67 && cachePercent({ input: 0, cacheRead: 5, cacheWrite: 0 }) === 100);
  check('tokensCell: last value is cache %', tokensCell({ input: 1000, output: 50, reasoning: 10, cacheRead: 9000, cacheWrite: 0 }) === '1,000 / 50 / 10 / 90%' || tokensCell({ input: 1000, output: 50, reasoning: 10, cacheRead: 9000, cacheWrite: 0 }).endsWith('/ 90%'), tokensCell({ input: 1000, output: 50, reasoning: 10, cacheRead: 9000, cacheWrite: 0 }));

  const raw: unknown[] = [
    { id: 'm1', type: 'user', time: { created: 1000 }, text: 'build it', files: [{ name: 'a.png', mime: 'image/png' }] },
    {
      id: 'm2', type: 'assistant', time: { created: 2000 }, agent: 'build', model: { id: 'glm', providerID: 'opencode-go' }, finish: 'stop', cost: 0.01,
      tokens: { input: 100, output: 20, reasoning: 5, cache: { read: 300, write: 0 } },
      content: [
        { type: 'reasoning', text: 'hmm <script>alert(1)</script>' },
        { type: 'text', text: 'hello' },
        { type: 'tool', id: 't1', name: 'read', state: { status: 'completed', input: { path: 'a.ts' }, content: [{ type: 'text', text: 'line1' }, { type: 'file', uri: 'x', mime: 'image/png', name: 'pic.png' }, { type: 'file', uri: 'y', mime: 'application/pdf' }] }, time: { created: 2100, ran: 2200, completed: 2700 } },
        { type: 'tool', id: 't2', name: 'bash', state: { status: 'error', input: { command: 'ls' }, error: { type: 'ToolError', message: 'boom' } }, time: { created: 2800 } },
      ],
    },
    { id: 'm3', type: 'assistant', time: { created: 3000 }, model: { id: 'glm', providerID: 'p' }, content: [], error: { type: 'ProviderError', message: 'rate limited' } },
    { id: 'm4', type: 'agent-switched', time: { created: 4000 }, agent: 'plan', previous: 'build' },
    { id: 'm5', type: 'brand-new-type', time: { created: 5000 } },
    null,
    { type: 'assistant' },
  ];
  const tr = normalizeTranscript(raw);
  check('transcript: skips non-objects, keeps order', tr.length === 6 && tr.map((e) => e.kind).join() === 'user,assistant,assistant,event,event,assistant');
  const u0 = tr[0]!;
  check('transcript: user text + attachment', u0.kind === 'user' && u0.text === 'build it' && u0.attachments[0] === '[file: a.png]');
  const a1 = tr[1]!;
  check('transcript: assistant meta', a1.kind === 'assistant' && a1.agent === 'build' && a1.model === 'opencode-go/glm' && a1.finish === 'stop' && a1.cost === 0.01 && a1.tokens?.cacheRead === 300 && a1.parts.length === 4);
  const tool1 = a1.kind === 'assistant' ? a1.parts[2] : undefined;
  check('transcript: completed tool has pretty input, joined output, files and duration', tool1?.kind === 'tool' && tool1.status === 'completed' && tool1.input.includes('"path": "a.ts"') && tool1.output === 'line1\n[file: pic.png]\n[file: application/pdf]' && tool1.durationMs === 500 && tool1.error === null);
  const tool2 = a1.kind === 'assistant' ? a1.parts[3] : undefined;
  check('transcript: tool error', tool2?.kind === 'tool' && tool2.status === 'error' && tool2.error === 'ToolError: boom' && tool2.durationMs === null);
  check('transcript: assistant error string', tr[2]!.kind === 'assistant' && (tr[2] as { error: string | null }).error === 'ProviderError: rate limited');
  check('transcript: events (known and unknown type) render a label', tr[3]!.kind === 'event' && (tr[3] as { label: string }).label === 'Agent: build → plan' && tr[4]!.kind === 'event' && (tr[4] as { label: string }).label === 'brand-new-type');
  check('transcript: malformed assistant tolerated', tr[5]!.kind === 'assistant' && (tr[5] as { parts: unknown[] }).parts.length === 0);
  const big = normalizeTranscript([
    { id: 'b1', type: 'user', text: 'x'.repeat(MAX_TEXT_CHARS + 50) },
    { id: 'b2', type: 'assistant', content: [{ type: 'tool', name: 'big', state: { status: 'completed', input: 'i'.repeat(MAX_TOOL_INPUT_CHARS + 10), content: [{ type: 'text', text: 'o'.repeat(MAX_TOOL_OUTPUT_CHARS + 7) }] }, time: { created: 1 } }] },
  ]);
  const bt = big[1]!.kind === 'assistant' ? big[1]!.parts[0] : undefined;
  check('transcript: clipping with marker', big[0]!.kind === 'user' && big[0]!.text.endsWith('… (50 more chars)') && bt?.kind === 'tool' && bt.input.endsWith('… (10 more chars)') && bt.output.endsWith('… (7 more chars)') && clipText('abc', 5) === 'abc');

  const calls: unknown[] = [];
  const fakeClient = { message: { list: async (input: unknown) => { calls.push(input); return { data: [{ id: 'n2', type: 'user', text: 'new' }, { id: 'n1', type: 'user', text: 'old' }], cursor: { next: 'CUR', previous: null } }; } } };
  const page = await fetchTranscript(fakeClient, 'ses_abc', { limit: 2, cursor: 'C0' });
  check('fetchTranscript: cursor request has no order, newest-first result, older cursor', !('order' in (calls[0] as object)) && (calls[0] as { cursor: string }).cursor === 'C0' && page.entries.map((e) => e.id).join() === 'n2,n1' && page.olderCursor === 'CUR');
  const short = await fetchTranscript(fakeClient, 'ses_abc', { limit: 60 });
  check('fetchTranscript: first page requests order desc without cursor', (calls[1] as { order: string }).order === 'desc' && !('cursor' in (calls[1] as object)));
  const ascClient = { message: { list: async () => ({ data: [{ id: 'a1', type: 'user', text: 'old', time: { created: 1 } }, { id: 'a2', type: 'user', text: 'new', time: { created: 2 } }], cursor: { next: null, previous: null } }) } };
  const ascPage = await fetchTranscript(ascClient, 'ses_abc', { limit: 2, cursor: 'C1' });
  check('fetchTranscript: ascending page is sorted newest first', ascPage.entries.map((e) => e.id).join() === 'a2,a1');
  check('fetchTranscript: no older cursor on a short page', short.olderCursor === null);
  let timedOut = false;
  try {
    await fetchTranscript({ message: { list: () => new Promise(() => {}) } }, 'ses_abc', { timeoutMs: 20 });
  } catch (err) {
    timedOut = err instanceof Error && err.message.includes('timed out');
  }
  check('fetchTranscript: times out', timedOut);

  const job = { id: 7, guildId: G, threadId: 'th7', channelId: 'c', requesterId: 'u1', request: 'req', title: 'T <i>', status: 'building', sessionId: 'ses_job7', planSessionId: 'ses_plan7', worktreeDir: null, branch: null, prUrl: 'https://github.com/x/y/pull/1', error: null, model: 'opencode-go/glm', tokensInput: 100, tokensOutput: 20, tokensReasoning: 5, tokensCacheRead: 300, tokensCacheWrite: 0, costUsd: 0.5, createdAt: 1, updatedAt: 1, approvedAt: null, triggerMessageId: null, planMessageId: null, planPostedAt: null, lastPlan: null, resumeCount: 0, fixAttempts: 0, conflictNotified: false } as const;
  const sdata: SessionPageData = {
    sessionId: 'ses_job7', owner: { kind: 'job', job }, entries: normalizeTranscript([
      { id: 'e1', type: 'assistant', time: { created: 1 }, tokens: { input: 100, output: 1, reasoning: 0, cache: { read: 300, write: 0 } }, content: [
        { type: 'reasoning', text: '<script>alert("r")</script>' },
        { type: 'tool', name: 'bash', state: { status: 'completed', input: { command: '<b>x</b>' }, content: [{ type: 'text', text: '<script>alert(1)</script>' }] }, time: { created: 1 } },
      ] },
    ]), olderCursor: 'OLD', cursor: null, error: null, guildId: G, timezone: 'UTC', members: { u1: 'Ann' }, user: { username: 'x', avatar: null },
  };
  const sp = sessionParts(sdata);
  const all = Object.values(sp).join('');
  check('sessionParts: escapes tool output, input and reasoning', !all.includes('<script>') && !all.includes('<b>x</b>') && all.includes('&lt;script&gt;alert(1)&lt;/script&gt;') && all.includes('&lt;b&gt;x&lt;/b&gt;'));
  check('sessionParts: stable details ids, thinking summary, escaped title', all.includes('<details id="d-e1-0">') && all.includes('<details id="d-e1-1">') && all.includes('Thinking · ') && all.includes('T &lt;i&gt;') && !all.includes('T <i>'));
  check('sessionParts: cache % in header and per message, older link', all.includes('75%') && all.includes('cache 75%') && all.includes('/dashboard/sessions/ses_job7?cursor=OLD'));
  check('sessionParts: fetch error is shown instead of the timeline', sessionParts({ ...sdata, entries: [], error: 'agent <down>' })['live-session']!.includes('agent &lt;down&gt;'));
  const rhtml = requestsParts({ jobs: [job], totals: { jobs: 1, input: 100, output: 20, reasoning: 5, cacheRead: 300, cacheWrite: 0, costUsd: 0.5 }, chatTotals: { threads: 1, oneOffs: 0, input: 10, output: 1, reasoning: 0, cacheRead: 0, cacheWrite: 0, costUsd: 0 }, chats: [{ threadId: 'ct9', guildId: G, channelId: 'c', sessionId: 'ses_chat9', startedBy: 'u1', model: null, oneOff: false, tokensInput: 10, tokensOutput: 1, tokensReasoning: 0, tokensCacheRead: 0, tokensCacheWrite: 0, costUsd: 0, createdAt: 1, lastActiveAt: 1 }], page: 1, pages: 1, pageSize: 20, chatPage: 1, chatPages: 1, chatPageSize: 20, guildId: G, timezone: 'UTC', members: {}, user: { username: 'x', avatar: null } });
  const requestsHtml = Object.values(rhtml).join('');
  const rp = requestsParts({ jobs: [job], totals: { jobs: 45, input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0, costUsd: 0 }, chatTotals: { threads: 40, oneOffs: 5, input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0, costUsd: 0 }, chats: [], page: 2, pages: 3, pageSize: 10, chatPage: 2, chatPages: 3, chatPageSize: 10, guildId: G, timezone: 'UTC', members: {}, user: { username: 'x', avatar: null } });
  const rp2 = requestsParts({ jobs: [job], totals: { jobs: 450, input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0, costUsd: 0 }, chatTotals: { threads: 400, oneOffs: 50, input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0, costUsd: 0 }, chats: [], page: 2, pages: 9, pageSize: 50, chatPage: 3, chatPages: 5, chatPageSize: 100, guildId: G, timezone: 'UTC', members: {}, user: { username: 'x', avatar: null } });
  check(
    'requestsParts: size dropdowns keep the other list page+size and reset their own page',
    rp2['live-reqs']!.includes('href="/dashboard/requests?page=3&amp;size=50&amp;chatPage=3&amp;chatSize=100#h-req">Next</a>') &&
      rp2['live-reqs']!.includes('<option value="/dashboard/requests?size=20&amp;chatPage=3&amp;chatSize=100#h-req">20 rows</option>') &&
      rp2['live-reqs']!.includes('<option value="/dashboard/requests?size=50&amp;chatPage=3&amp;chatSize=100#h-req" selected>50 rows</option>') &&
      rp2['live-chats']!.includes('<option value="/dashboard/requests?page=2&amp;size=50#h-chat">10 rows</option>') &&
      rp2['live-chats']!.includes('<option value="/dashboard/requests?page=2&amp;size=50&amp;chatSize=100#h-chat" selected>100 rows</option>'),
  );
  check('logsHref: keeps level/tag/size, omits defaults', logsHref('all', null) === '/dashboard/logs' && logsHref('warn', 'a b', 1, 50) === '/dashboard/logs?level=warn&tag=a+b&size=50' && logsHref('all', null, 3, 20) === '/dashboard/logs?page=3&size=20' && logsHref('error', null, 2) === '/dashboard/logs?level=error&page=2');
  const lp = logsParts({ rows: [], tags: [], level: 'warn', tag: 't', page: 2, pages: 4, pageSize: 20, total: 70, timezone: 'UTC', user: { username: 'x', avatar: null } })['live-logs']!;
  check(
    'logsParts: pager links and size dropdown keep filters and size',
    lp.includes('href="/dashboard/logs?level=warn&amp;tag=t&amp;size=20#h-logs">Previous</a>') && lp.includes('href="/dashboard/logs?level=warn&amp;tag=t&amp;page=3&amp;size=20#h-logs">Next</a>') &&
      lp.includes('<option value="/dashboard/logs?level=warn&amp;tag=t#h-logs">10 rows</option>') && lp.includes('<option value="/dashboard/logs?level=warn&amp;tag=t&amp;size=20#h-logs" selected>20 rows</option>'),
  );
  check(
    'parsePageSize: valid sizes pass, junk and missing fall back to 10',
    [10, 20, 50, 100].every((n) => parsePageSize(String(n)) === n) && parsePageSize(undefined) === 10 && parsePageSize('') === 10 && parsePageSize('abc') === 10 && parsePageSize('15') === 10 && parsePageSize('1000') === 10 && parsePageSize('-20') === 10 && parsePageSize('20x') === 10 && parsePageSize('0') === 10,
  );
  const psz = pagerHtml({ page: 1, pages: 1, summary: 'S', href: () => '/', label: 'L', showSingle: true, size: { current: 50, href: (n) => `/x?a=1&size=${n}` } });
  check(
    'pagerHtml size: four options, current selected, hrefs escaped, shown on a single page',
    (psz.match(/<option /g) ?? []).length === 4 && psz.includes('aria-label="Rows per page"') && psz.includes('<option value="/x?a=1&amp;size=50" selected>50 rows</option>') && (psz.match(/ selected>/g) ?? []).length === 1 && psz.includes('<option value="/x?a=1&amp;size=100">100 rows</option>') && !psz.includes('pager-nav') &&
      !pagerHtml({ page: 1, pages: 1, summary: 'S', href: () => '/', label: 'L', size: { current: 10, href: () => '/' } }).includes('<select'),
  );
  check(
    'requestsParts: both pagers keep the other param and anchor to their card',
    rp['live-reqs']!.includes('href="/dashboard/requests?chatPage=2#h-req">Previous</a>') && rp['live-reqs']!.includes('href="/dashboard/requests?page=3&amp;chatPage=2#h-req">Next</a>') &&
      rp['live-chats']!.includes('href="/dashboard/requests?page=2#h-chat">Previous</a>') && rp['live-chats']!.includes('href="/dashboard/requests?page=2&amp;chatPage=3#h-chat">Next</a>') && rp['live-chats']!.includes('45 total') && !rp['live-chats']!.includes('most recently active'),
  );
  check('requestsParts: single-page lists show only the Showing summary, no nav', !requestsHtml.includes('pager-nav') && requestsHtml.includes('Showing 1–1 of 1') && !requestsHtml.includes(' requests</p>') && !requestsHtml.includes(' chats</p>'));
  const tl = (ids: string[], extra: Partial<SessionPageData> = {}): string => sessionParts({ ...sdata, entries: normalizeTranscript(ids.map((id, i) => ({ id, type: 'user', text: `T-${id}`, time: { created: i } }))).reverse(), ...extra })['live-session']!;
  const newestFirst = tl(['b', 'a']);
  check('sessionParts: entries render in the given (newest first) order, sub text says newest first', newestFirst.indexOf('T-a') < newestFirst.indexOf('T-b') && newestFirst.includes('newest first') && !newestFirst.includes('oldest first'));
  const olderPage = tl(['b', 'a'], { cursor: 'C1', olderCursor: 'C2' });
  check('sessionParts: pager only below the transcript, with Latest and Older', olderPage.indexOf('class="tl"') < olderPage.indexOf('Latest messages') && olderPage.indexOf('Latest messages') < olderPage.indexOf('Older messages') && olderPage.indexOf('class="pager"') > olderPage.indexOf('T-a') && !tl(['b'], { olderCursor: null }).includes('pager'));
  const tm = normalizeTranscript([
    { id: 'u', type: 'user', text: 'hi', time: { created: 1000 } },
    { id: 'a1', type: 'assistant', time: { created: 2000, firstToken: 50_200, completed: 72_000 }, retry: { attempt: 2, at: 1, error: { type: 'rate', message: 'slow <down>' } }, content: [
      { type: 'tool', name: 'bash', state: { status: 'completed' }, time: { created: 60_000, completed: 64_000 } },
      { type: 'tool', name: 'read', state: { status: 'completed' }, time: { created: 64_000, ran: 65_000, completed: 66_500 } },
      { type: 'tool', name: 'x', state: { status: 'running' }, time: { created: 66_600 } },
    ] },
    { id: 'a2', type: 'assistant', time: { created: 70_000 }, content: [] },
    { id: 'a3', type: 'assistant', time: { created: 80_000 }, content: [] },
  ]);
  const ta = tm[1] as Extract<(typeof tm)[number], { kind: 'assistant' }>;
  check('timing: first token, total, tools sum, retry string', ta.timing.firstTokenMs === 48_200 && ta.timing.totalMs === 70_000 && ta.timing.toolsMs === 5500 && ta.timing.retry === 'attempt 2: rate: slow <down>');
  const tb = tm[2] as Extract<(typeof tm)[number], { kind: 'assistant' }>;
  check('timing: missing firstToken/completed/tools/retry are null', tb.timing.firstTokenMs === null && tb.timing.totalMs === null && tb.timing.toolsMs === null && tb.timing.retry === null);
  check('gapMs: first entry null, normal gap from completed, negative -> null, created fallback', tm[0]!.gapMs === null && tm[1]!.gapMs === 1000 && tm[2]!.gapMs === null && tm[3]!.gapMs === 10_000);
  check('fmtMs: ms, seconds, minutes', fmtMs(450) === '450 ms' && fmtMs(14_100) === '14.1 s' && fmtMs(72_000) === '1 min 12 s' && fmtMs(63_000) === '1 min 3 s');
  const timingHtml = sessionParts({ ...sdata, entries: [...tm].reverse() })['live-session']!;
  console.log('sample timing line:', (timingHtml.match(/<div class="toks">waited[^<]*<\/div>/) ?? [''])[0]);
  check('sessionParts: timing line rendered and escaped, idle shown from 5 s', timingHtml.includes('waited 48.2 s for first token · total 1 min 10 s · tools 5.5 s · retry: attempt 2: rate: slow &lt;down&gt;') && !timingHtml.includes('slow <down>') && timingHtml.includes('idle 10.0 s before this step') && !timingHtml.includes('idle 1.0 s'));
  check('requestsParts: rows open their session (data-href + title link), no Session/Plan link text', requestsHtml.includes('<tr data-href="/dashboard/sessions/ses_job7">') && requestsHtml.includes('<tr data-href="/dashboard/sessions/ses_chat9">') && requestsHtml.includes('class="req-t row-link" href="/dashboard/sessions/ses_job7"') && requestsHtml.includes('class="row-link" href="/dashboard/sessions/ses_chat9"') && !requestsHtml.includes('>Session<') && !requestsHtml.includes('>Plan<') && requestsHtml.includes('>Thread</a>') && requestsHtml.includes('>PR</a>'));
  check('requestsParts: tokens cell and KPI use cache %', requestsHtml.includes('<td data-label="Tokens">100 / 20 / 5 / 75%</td>') && requestsHtml.includes('Cache hits') && !requestsHtml.includes('Cached tokens'));
  console.log('sample tokens cells:', (requestsHtml.match(/<td data-label="Tokens">[^<]*<\/td>/g) ?? []).join(' | '));
  const ownerDb = new BotDatabase(join(mkdtempSync(join(tmpdir(), 'bojan-owner-')), 'owner.db'));
  const oj = ownerDb.createBuildJob({ guildId: G, threadId: 'tx', channelId: 'c', requesterId: 'u', request: 'r' });
  ownerDb.updateBuildJob(oj.id, { sessionId: 'ses_own1' });
  ownerDb.createChatThread({ threadId: 'cx', guildId: G, channelId: 'c', sessionId: 'ses_own2', startedBy: 'u', model: null });
  const o1 = ownerDb.findSessionOwner(G, 'ses_own1');
  const o2 = ownerDb.findSessionOwner(G, 'ses_own2');
  check('findSessionOwner: job, chat, other guild, unknown', o1?.kind === 'job' && o2?.kind === 'chat' && ownerDb.findSessionOwner('other', 'ses_own1') === null && ownerDb.findSessionOwner(G, 'ses_nope') === null);
  ownerDb.updateBuildJob(oj.id, { planSessionId: 'ses_plan1', sessionId: 'ses_build1' });
  const oj2 = ownerDb.getBuildJob(oj.id);
  const op = ownerDb.findSessionOwner(G, 'ses_plan1');
  check('planSessionId round trip + findSessionOwner by plan and build session id', oj.planSessionId === null && oj2?.planSessionId === 'ses_plan1' && oj2.sessionId === 'ses_build1' && op?.kind === 'job' && op.job.id === oj.id && ownerDb.findSessionOwner(G, 'ses_build1')?.kind === 'job' && ownerDb.findSessionOwner(G, 'ses_own1') === null);
  ownerDb.close();
  const noSes = requestsParts({ jobs: [{ ...job, sessionId: null }], totals: { jobs: 1, input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0, costUsd: 0 }, chatTotals: { threads: 0, oneOffs: 0, input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0, costUsd: 0 }, chats: [], page: 1, pages: 1, pageSize: 20, chatPage: 1, chatPages: 1, chatPageSize: 20, guildId: G, timezone: 'UTC', members: {}, user: { username: 'x', avatar: null } })['live-reqs']!;
  check('requestsParts: rows without a session are not clickable', !noSes.includes('data-href') && !noSes.includes('row-link'));
  check('LIVE_SCRIPT: delegated row click handler skips links/buttons/forms and honours new-tab clicks', LIVE_SCRIPT.includes("tr[data-href]") && LIVE_SCRIPT.includes("a,button,input,select,textarea,form") && LIVE_SCRIPT.includes('auxclick') && LIVE_SCRIPT.includes('metaKey'));
  const headOf = (j: Record<string, unknown>, sid = 'ses_job7'): string => sessionParts({ ...sdata, sessionId: sid, owner: { kind: 'job', job: { ...job, ...j } as never } })['live-session-head']!;
  const hb = headOf({ status: 'building' });
  check('sessionParts: building job shows Cancel (confirm, POST back=session), no Retry', hb.includes('action="/dashboard/requests/7/cancel?back=session"') && hb.includes('>Cancel</button>') && hb.includes('confirm(') && !hb.includes('>Retry<'));
  const hf = headOf({ status: 'failed', approvedAt: 5, lastPlan: 'plan' });
  check('sessionParts: failed job with a plan shows Retry, no Cancel', hf.includes('action="/dashboard/requests/7/retry?back=session"') && hf.includes('>Retry</button>') && !hf.includes('>Cancel<'));
  check('sessionParts: merged job has no action buttons', !headOf({ status: 'merged' }).includes('class="actions"') && !headOf({ status: 'failed', approvedAt: null, lastPlan: null, sessionId: null }).includes('>Retry<'));
  check('sessionParts: Links point to the job\'s other session', hb.includes('href="/dashboard/sessions/ses_plan7">Plan session</a>') && headOf({}, 'ses_plan7').includes('href="/dashboard/sessions/ses_job7">Build session</a>') && !headOf({ planSessionId: null }).includes('Plan session'));
  check('canCancel: only planning/awaiting_input/queued/building', (['planning', 'awaiting_input', 'queued', 'building'] as const).every((x) => canCancel(x)) && (['pr_open', 'merged', 'failed', 'cancelled', 'closed'] as const).every((x) => !canCancel(x)));
  check('retryAction: build with approved plan, plan with session only, none otherwise', retryAction({ status: 'failed', approvedAt: 1, lastPlan: 'p', sessionId: 's' }) === 'build' && retryAction({ status: 'failed', approvedAt: null, lastPlan: 'p', sessionId: 's' }) === 'plan' && retryAction({ status: 'failed', approvedAt: 1, lastPlan: '  ', sessionId: 's' }) === 'plan' && retryAction({ status: 'failed', approvedAt: null, lastPlan: null, sessionId: null }) === 'none' && retryAction({ status: 'building', approvedAt: 1, lastPlan: 'p', sessionId: 's' }) === 'none' && retryAction({ status: 'cancelled', approvedAt: 1, lastPlan: 'p', sessionId: 's' }) === 'none');
  check('sessionParts: header says plan session vs build session', sessionParts({ ...sdata, sessionId: 'ses_plan7' })['live-session-head']!.includes('Plan session') && sp['live-session-head']!.includes('Build session'));
  const bp = buildPrompt({ request: 'add <ping>', title: 'Ping', plan: '- edit a.ts\n- test' });
  check('buildPrompt: request, title, plan, approval', bp.includes('add <ping>') && bp.includes('Title: Ping') && bp.includes('Approved plan:\n- edit a.ts\n- test') && bp.includes('approved') && bp.includes('Implement it now') && !buildPrompt({ request: 'r', title: null, plan: 'p' }).includes('Title:'));
  const us = addUsage({ input: 1, output: 2, reasoning: 3, cacheRead: 4, cacheWrite: 5, costUsd: 0.5 }, { input: 10, output: 20, reasoning: 30, cacheRead: 40, cacheWrite: 50, costUsd: 0.25 });
  check('addUsage sums every field', us.input === 11 && us.output === 22 && us.reasoning === 33 && us.cacheRead === 44 && us.cacheWrite === 55 && us.costUsd === 0.75);

  // ---- challenges (izzivi) ----------------------------------------------------
  const chNow = Date.UTC(2026, 5, 1, 12);
  const wctx = { roles: new Set(['r1']), now: chNow };
  check(
    'challenge form: default end is +7 UTC days, day bounds are midnights',
    defaultEndDate(chNow) === '2026-06-08' && dayStartMs('2026-06-08') === Date.UTC(2026, 5, 8) && dayEndMs('2026-06-08') === Date.UTC(2026, 5, 9) && dayStartMs('2026-02-30') === null && emptyDraft(chNow).endDate === '2026-06-08',
  );
  const winNow = challengeWindow('', '2026-06-08', chNow);
  const winFuture = challengeWindow('2026-06-03', '2026-06-08', chNow);
  check(
    'challengeWindow: empty start = now, future start honoured, end = next midnight; past/invalid rejected',
    winNow.ok && winNow.window.startsAt === chNow && winNow.window.endsAt === Date.UTC(2026, 5, 9) &&
      winFuture.ok && winFuture.window.startsAt === Date.UTC(2026, 5, 3) &&
      !challengeWindow('', '2026-05-01', chNow).ok && !challengeWindow('2026-02-30', '2026-06-08', chNow).ok && !challengeWindow('2026-06-09', '2026-06-08', chNow).ok,
  );
  check(
    'challengeStatus: upcoming (stored or derived), active, auto-ended past the deadline, stored ended',
    challengeStatus({ status: 'active', startsAt: chNow + 1, endsAt: chNow + 10 }, chNow) === 'upcoming' &&
      challengeStatus({ status: 'upcoming', startsAt: chNow + 1, endsAt: chNow + 10 }, chNow) === 'upcoming' &&
      challengeStatus({ status: 'upcoming', startsAt: chNow - 10, endsAt: chNow + 10 }, chNow) === 'active' &&
      challengeStatus({ status: 'active', startsAt: chNow - 10, endsAt: chNow + 10 }, chNow) === 'active' &&
      challengeStatus({ status: 'active', startsAt: 0, endsAt: chNow }, chNow) === 'ended' &&
      challengeStatus({ status: 'ended', startsAt: 0, endsAt: chNow + 10 }, chNow) === 'ended',
  );
  check(
    'challengeEventText: created/joined/left/ended/reward and entry wording, labels cover every kind',
    challengeEventText('created', 'admin', null) === 'Created by admin' && challengeEventText('created', null, null) === 'Created' &&
      challengeEventText('started', null, null) === 'Started' && challengeEventText('joined', 'Ana', null) === 'Ana joined' &&
      challengeEventText('left', 'Ana', null) === 'Ana left' && challengeEventText('ended', null, 'rewarded 2 member(s)') === 'Ended · rewarded 2 member(s)' &&
      challengeEventText('reward', 'Ana', 'rank 1') === 'Reward given to Ana (rank 1)' && challengeEventText('other', null, null) === 'other' &&
      challengeEventText('entry', 'Ana', '120 push-ups') === 'Ana logged 120 push-ups' &&
      challengeEventText('entry_flagged', 'Ana', '120 push-ups · flagged for review') === 'Ana logged 120 push-ups · flagged for review' &&
      challengeEventText('entry_edited', 'Admin', 'Ana: 120 → 100') === 'Entry edited by Admin · Ana: 120 → 100' &&
      challengeEventText('entry_deleted', 'Admin', 'Ana: 100') === 'Entry deleted by Admin · Ana: 100' &&
      challengeEventText('goal_added', 'Admin', 'Push-ups · target 100') === 'Goal added by Admin · Push-ups · target 100' &&
      challengeEventText('challenge_updated', 'Ana', 'reward role: no reward -> @Champ') === 'Challenge updated by Ana · reward role: no reward -> @Champ' &&
      CHALLENGE_EVENT_LABELS.challenge_updated === 'Challenge updated' &&
      CHALLENGE_EVENT_LABELS.joined === 'Joined' && CHALLENGE_EVENT_LABELS.entry_flagged === 'Flagged' && CHALLENGE_EVENT_LABELS.entry_edited === 'Entry edited',
  );
  check(
    'challenge aggregation: labels, whitelist and goal_updated event',
    aggregationLabel('sum') === 'Total' && aggregationLabel('max') === 'Personal best' && isChallengeAggregation('max') && !isChallengeAggregation('best') &&
      CHALLENGE_AGGREGATIONS.join() === 'sum,max' &&
      challengeEventText('goal_updated', 'Admin', 'Push-ups · Personal best') === 'Goal updated by Admin · Push-ups · Personal best' &&
      CHALLENGE_EVENT_LABELS.goal_updated === 'Goal updated',
  );
  const step1 = parseWizardStep({ step: '1', name: 'Skelce', description: 'Do konca leta.', metric: 'messages', activityName: '', target: '', startDate: '', endDate: '2026-12-31', channelId: '', rewardRoleId: '' }, 1, wctx);
  check('parseWizardStep: step 1 accepts details without the schedule', step1.errors.length === 0 && step1.draft.name === 'Skelce' && step1.draft.metric === 'messages');
  const step1Default = parseWizardStep({ name: 'Skelce', metric: 'messages' }, 1, wctx);
  check('parseWizardStep: step 1 fills the default +7 day end date', step1Default.errors.length === 0 && step1Default.draft.endDate === defaultEndDate(chNow));
  const step2 = parseWizardStep({ step: '2', name: 'Skelce', description: '', metric: 'voice', activityName: '', target: '120', startDate: '2026-06-02', endDate: '2026-06-30', channelId: 'c1', rewardRoleId: 'r1' }, 2, wctx);
  check('parseWizardStep: step 2 accepts a full schedule', step2.errors.length === 0 && step2.draft.target === 120 && step2.draft.rewardRoleId === 'r1');
  const badStep = parseWizardStep({ metric: 'nope', name: '', endDate: 'not-a-date', target: '-5', rewardRoleId: 'r9' }, 3, wctx);
  check(
    'parseWizardStep: reports name, metric, target, date and role errors',
    badStep.errors.length >= 5 &&
      badStep.errors.some((e) => e.includes('name')) && badStep.errors.some((e) => e.includes('metric')) && badStep.errors.some((e) => e.includes('target')) &&
      badStep.errors.some((e) => e.includes('end date')) && badStep.errors.some((e) => e.includes('role')),
    badStep.errors.join(' | '),
  );
  const activityStep = parseWizardStep({ name: 'CS', metric: 'activity', activityName: '', endDate: '2026-12-31' }, 1, wctx);
  check('parseWizardStep: activity metric requires the activity name', activityStep.errors.some((e) => e.includes('activity name')));
  const customStep = parseWizardStep({ name: 'Squat fest', metric: 'custom', label: 'Squats', target: '', endDate: '2026-12-31' }, 1, wctx);
  const customNoLabel = parseWizardStep({ name: 'Squat fest', metric: 'custom', label: '', endDate: '2026-12-31' }, 1, wctx);
  const customLongLabel = parseWizardStep({ name: 'Squat fest', metric: 'custom', label: 'x'.repeat(51), endDate: '2026-12-31' }, 1, wctx);
  check(
    'parseWizardStep: custom goal needs a ≤50-char name and starts without a target',
    customStep.errors.length === 0 && customStep.draft.label === 'Squats' && customStep.draft.target === 0 &&
      customNoLabel.errors.some((e) => e.includes('custom goal')) && customLongLabel.errors.some((e) => e.includes('goal name')),
  );
  const noTarget = parseWizardStep({ name: 'S', metric: 'messages', target: '', endDate: '2026-06-30', channelId: 'c1' }, 2, wctx);
  const zeroTarget = parseWizardStep({ name: 'S', metric: 'messages', target: '0', endDate: '2026-06-30', channelId: 'c1' }, 2, wctx);
  check(
    'parseWizardStep: an empty or 0 target means no target',
    noTarget.errors.length === 0 && noTarget.draft.target === 0 && zeroTarget.errors.length === 0 && zeroTarget.draft.target === 0 && formatChallengeTarget('messages', 0) === 'no target',
  );
  const ranked = rankProgress([{ userId: 'a', joinedAt: 2 }, { userId: 'b', joinedAt: 1 }, { userId: 'c', joinedAt: 3 }], { a: 5, b: 5, c: 9 });
  check('rankProgress: value desc, ties by join time, zero progress included', ranked.map((r) => `${r.rank}:${r.userId}`).join() === '1:c,2:b,3:a' && ranked[2]?.value === 5);
  check(
    'challenge values: counts vs durations, targets in minutes, push-up unit',
    formatChallengeValue('messages', 1234) === '1,234' && formatChallengeValue('voice', 3_600_000) === '1h' && formatChallengeTarget('voice', 90) === '1h 30m' &&
      metricLabel('reactions') === 'Reactions given' && metricTargetUnit('voice') === 'minutes' && metricTargetUnit('pushups') === 'push-ups' && metricTargetUnit('custom') === 'units' &&
      goalName({ metric: 'custom', label: ' Squats ' }) === 'Squats' && goalName({ metric: 'pushups', label: '' }) === 'Push-ups' && goalName({ metric: 'activity', label: null, activityName: 'CS2' }) === 'Activity time · CS2' &&
      isTimeMetric('activity') && isManualMetric('pushups') && isManualMetric('custom') && !isManualMetric('messages') && CHALLENGE_METRICS.length === 6,
  );
  check(
    'parseChallengeButtonId: join/leave/my ids, rejects garbage',
    parseChallengeButtonId(challengeButtonId('join', 7))?.action === 'join' && parseChallengeButtonId('challenge:leave:12')?.challengeId === 12 &&
      parseChallengeButtonId('challenge:my:9')?.action === 'my' && parseChallengeButtonId('challenge:join:0') === null && parseChallengeButtonId('challenge:kick:1') === null,
  );
  check(
    'parseChallengeLogId: log ids round-trip, reject malformed',
    parseChallengeLogId(challengeLogId(7, 12))?.challengeId === 7 && parseChallengeLogId('challenge:log:7:12')?.goalId === 12 &&
      parseChallengeLogId('challenge:log:0:12') === null && parseChallengeLogId('challenge:join:7') === null,
  );
  check(
    'parseEntryValue/shouldFlagEntry: 1..5000 whole numbers, 99 is trusted and 100 flagged',
    parseEntryValue('100') === 100 && parseEntryValue(' 42 ') === 42 && parseEntryValue('99') === 99 && parseEntryValue('0') === null &&
      parseEntryValue('5001') === null && parseEntryValue('1.5') === null && parseEntryValue('-3') === null && parseEntryValue('abc') === null &&
      shouldFlagEntry('pushups', 99) === false && shouldFlagEntry('pushups', 100) === true && shouldFlagEntry('custom', 99) === false && shouldFlagEntry('custom', 100) === true &&
      shouldFlagEntry('messages', 1000) === false && MAX_SET_VALUE === 5000,
  );
  const entryEdits = parseEntryEdits({
    challengeId: '7',
    page: '2',
    flagged: '1',
    value_12: ' 130 ',
    reason_12: '  typo  ',
    del_12: '1',
    value_3: ' 90 ',
    reason_3: '   ',
    value_9: '120',
    reason_9: 'x'.repeat(320),
    junk_5: 'ignored',
    value_abc: '5',
    value_0: '5',
  });
  const [e0, e1, e2] = entryEdits;
  check(
    'parseEntryEdits: sorted ids, trimmed value/reason, delete flag, junk keys ignored',
    entryEdits.length === 3 && e0 !== undefined && e0.entryId === 3 && e0.value === '90' && e0.reason === '' && e0.remove === false &&
      e1 !== undefined && e1.entryId === 9 && e1.value === '120' && e1.reason.length === 300 && e1.remove === false &&
      e2 !== undefined && e2.entryId === 12 && e2.value === '130' && e2.reason === 'typo' && e2.remove === true &&
      parseEntryEdits({}).length === 0 && parseEntryEdits({ value_5: 7, del_5: true })[0]?.value === '',
  );
  check(
    'goal progress: target units, capped share, remaining amount',
    goalTargetValue({ metric: 'pushups', target: 100 }) === 100 && goalTargetValue({ metric: 'voice', target: 90 }) === 5_400_000 &&
      goalShare({ metric: 'pushups', target: 100 }, 50) === 0.5 && goalShare({ metric: 'pushups', target: 100 }, 500) === 1 &&
      goalShare({ metric: 'custom', target: 0 }, 50, 100) === 0.5 && goalShare({ metric: 'custom', target: 0 }, 50, 0) === 0 &&
      goalRemaining({ metric: 'pushups', target: 100 }, 120) === 0 && goalRemaining({ metric: 'voice', target: 90 }, 3_600_000) === 1_800_000 &&
      goalRemaining({ metric: 'custom', target: 0 }, 10) === 0,
  );
  const overall = overallRankProgress(
    [{ userId: 'a', joinedAt: 2 }, { userId: 'b', joinedAt: 1 }, { userId: 'c', joinedAt: 3 }],
    [{ id: 1, metric: 'messages', target: 500 }, { id: 2, metric: 'pushups', target: 100 }],
    { 1: { a: 250, b: 500, c: 0 }, 2: { a: 100, b: 0, c: 50 } },
  );
  check(
    'overallRankProgress: mean goal share, ties by join time, zero progress included',
    overall.map((r) => `${r.rank}:${r.userId}`).join() === '1:a,2:b,3:c' && overall[0]?.share === 0.75 && overall[1]?.share === 0.5 && overall[2]?.share === 0.25,
  );
  const relative = overallRankProgress(
    [{ userId: 'a', joinedAt: 1 }, { userId: 'b', joinedAt: 2 }, { userId: 'c', joinedAt: 3 }],
    [{ id: 3, metric: 'custom', target: 0 }],
    { 3: { a: 30, b: 10, c: 0 } },
  );
  check(
    'overallRankProgress: a targetless goal ranks against its leader',
    relative.map((r) => `${r.rank}:${r.userId}`).join() === '1:a,2:b,3:c' && relative[0]?.share === 1 && Math.abs((relative[1]?.share ?? 0) - 1 / 3) < 1e-9 && relative[2]?.share === 0,
  );
  const customGoal = parseGoal({ metric: 'custom', label: 'Squats' });
  check(
    'parseGoal: metric, custom label and optional target validation',
    parseGoal({ metric: 'pushups', target: '100' }).ok && parseGoal({ metric: 'activity', activityName: 'CS2', target: '60' }).ok &&
      customGoal.ok && customGoal.goal.label === 'Squats' && customGoal.goal.target === 0 &&
      parseGoal({ metric: 'pushups', target: '' }).ok && parseGoal({ metric: 'pushups', target: '0' }).ok &&
      !parseGoal({ metric: 'nope', target: '10' }).ok && !parseGoal({ metric: 'activity', activityName: '', target: '10' }).ok &&
      !parseGoal({ metric: 'custom', label: '', target: '10' }).ok && !parseGoal({ metric: 'custom', label: 'x'.repeat(51) }).ok && !parseGoal({ metric: 'pushups', target: '1.5' }).ok,
  );
  const maxGoal = parseGoal({ metric: 'pushups', target: '100', aggregation: 'max' });
  const defaultGoal = parseGoal({ metric: 'custom', label: 'Squats' });
  const autoMaxGoal = parseGoal({ metric: 'messages', target: '10', aggregation: 'max' });
  check(
    'parseGoal: aggregation defaults to sum, accepts max for manual goals, rejects garbage, forces sum for auto',
    maxGoal.ok && maxGoal.goal.aggregation === 'max' && defaultGoal.ok && defaultGoal.goal.aggregation === 'sum' &&
      !parseGoal({ metric: 'pushups', aggregation: 'best' }).ok && autoMaxGoal.ok && autoMaxGoal.goal.aggregation === 'sum',
  );
  const maxStep = parseWizardStep({ name: 'S', metric: 'pushups', aggregation: 'max', endDate: '2026-06-30' }, 1, wctx);
  const badAggStep = parseWizardStep({ name: 'S', metric: 'pushups', aggregation: 'nope', endDate: '2026-06-30' }, 1, wctx);
  const autoMaxStep = parseWizardStep({ name: 'S', metric: 'messages', aggregation: 'max', endDate: '2026-06-30' }, 1, wctx);
  const defaultAggStep = parseWizardStep({ name: 'S', metric: 'pushups', endDate: '2026-06-30' }, 1, wctx);
  check(
    'parseWizardStep: aggregation defaults to sum, accepts max, rejects garbage, forces sum for auto',
    maxStep.errors.length === 0 && maxStep.draft.aggregation === 'max' && badAggStep.draft.aggregation === 'sum' &&
      badAggStep.errors.some((e) => e.includes('scoring')) && autoMaxStep.draft.aggregation === 'sum' && defaultAggStep.draft.aggregation === 'sum',
  );

  const chDb = new BotDatabase(join(mkdtempSync(join(tmpdir(), 'bojan-challenges-')), 'challenges.db'));
  const CHG = 'chg-guild';
  const chChallenge = chDb.createChallenge(
    { guildId: CHG, name: 'Skelce', description: 'Do konca leta.', metric: 'messages', activityName: null, target: 500, startsAt: chNow - 1000, endsAt: chNow + 86_400_000, channelId: 'c1', rewardRoleId: 'r1', createdBy: 'admin' },
    chNow,
  );
  check('challenges DB: create/get defaults to active', chChallenge.id > 0 && chChallenge.status === 'active' && chChallenge.messageId === null && chDb.getChallenge(chChallenge.id)?.name === 'Skelce');
  const chUpcoming = chDb.createChallenge(
    { guildId: CHG, name: 'Future', description: '', metric: 'voice', activityName: null, target: 60, startsAt: chNow + 86_400_000, endsAt: chNow + 2 * 86_400_000, channelId: 'c1', rewardRoleId: null, createdBy: 'admin' },
    chNow,
  );
  const chEndedUpcoming = chDb.createChallenge(
    { guildId: CHG, name: 'Cancelled', description: '', metric: 'messages', activityName: null, target: 10, startsAt: chNow + 86_400_000, endsAt: chNow + 2 * 86_400_000, channelId: 'c1', rewardRoleId: null, createdBy: 'admin' },
    chNow,
  );
  check(
    'challenges DB: future start is stored upcoming; list filters and counts use the effective status',
    chUpcoming.status === 'upcoming' &&
      chDb.pendingChallenges().some((c) => c.id === chUpcoming.id) && chDb.pendingChallenges().some((c) => c.id === chChallenge.id) &&
      chDb.listChallenges(CHG, { status: 'upcoming', now: chNow }).some((c) => c.id === chUpcoming.id) &&
      !chDb.listChallenges(CHG, { status: 'upcoming', now: chNow }).some((c) => c.id === chChallenge.id) &&
      chDb.listChallenges(CHG, { status: 'active', now: chNow }).some((c) => c.id === chChallenge.id) &&
      !chDb.listChallenges(CHG, { status: 'active', now: chNow }).some((c) => c.id === chUpcoming.id) &&
      chDb.challengeStatusCounts(CHG, chNow).all === 3 && chDb.challengeStatusCounts(CHG, chNow).upcoming === 2 && chDb.challengeStatusCounts(CHG, chNow).active === 1,
  );
  check(
    'challenges DB: startChallenge moves upcoming to active once; endChallenge also ends an upcoming row',
    chDb.startChallenge(chUpcoming.id) && !chDb.startChallenge(chUpcoming.id) && chDb.getChallenge(chUpcoming.id)?.status === 'active' &&
      chDb.endChallenge(chEndedUpcoming.id, chNow + 1) && chDb.getChallenge(chEndedUpcoming.id)?.status === 'ended' && chDb.getChallenge(chEndedUpcoming.id)?.endedAt === chNow + 1 &&
      chDb.listChallenges(CHG, { status: 'ended', now: chNow }).some((c) => c.id === chEndedUpcoming.id) && !chDb.pendingChallenges().some((c) => c.id === chEndedUpcoming.id),
  );
  check(
    'challenges DB: events newest first and cascade with the challenge',
    (() => {
      chDb.addChallengeEvent({ challengeId: chChallenge.id, ts: chNow, kind: 'created', actorId: 'admin', actorName: 'Admin' });
      chDb.addChallengeEvent({ challengeId: chChallenge.id, ts: chNow + 1, kind: 'joined', actorId: 'u1', actorName: 'Ana' });
      chDb.addChallengeEvent({ challengeId: chChallenge.id, ts: chNow + 2, kind: 'left', actorId: 'u1', actorName: 'Ana' });
      const events = chDb.challengeEvents(chChallenge.id);
      return events.map((e) => e.kind).join() === 'left,joined,created' && chDb.countChallengeEvents(chChallenge.id) === 3 && events[0]?.actorName === 'Ana';
    })(),
  );
  check(
    'challenges DB: join is idempotent, leave works, display names stored',
    chDb.joinChallenge(chChallenge.id, 'u1', 'Ana', chNow) && !chDb.joinChallenge(chChallenge.id, 'u1', 'Ana again', chNow) && chDb.joinChallenge(chChallenge.id, 'u2', 'Bojan', chNow + 1) &&
      chDb.challengeParticipantCount(chChallenge.id) === 2 && chDb.challengeParticipants(chChallenge.id)[0]?.displayName === 'Ana' &&
      chDb.leaveChallenge(chChallenge.id, 'u2') && !chDb.leaveChallenge(chChallenge.id, 'u2') && chDb.challengeParticipantCount(chChallenge.id) === 1,
  );
  check(
    'challenges DB: goals are created with the challenge and can be added in order',
    chDb.challengeGoals(chChallenge.id).length === 1 && chDb.challengeGoals(chChallenge.id)[0]?.metric === 'messages' && chDb.challengeGoals(chChallenge.id)[0]?.target === 500 && (() => {
      const push = chDb.addChallengeGoal({ challengeId: chChallenge.id, metric: 'pushups', activityName: null, target: 100, createdAt: chNow });
      return push.position === 1 && chDb.getChallengeGoal(push.id)?.metric === 'pushups' && chDb.challengeGoals(chChallenge.id).map((g) => g.position).join() === '0,1';
    })(),
  );
  check(
    'challenges DB: manual entries sum per member, edits never double count, deletes remove them',
    (() => {
      const goal = chDb.challengeGoals(chChallenge.id)[1]!;
      const first = chDb.addChallengeEntry({ challengeId: chChallenge.id, goalId: goal.id, userId: 'u1', displayName: 'Ana', value: 100, flagged: true, createdAt: chNow });
      chDb.addChallengeEntry({ challengeId: chChallenge.id, goalId: goal.id, userId: 'u1', displayName: 'Ana', value: 120, flagged: true, createdAt: chNow + 1 });
      chDb.addChallengeEntry({ challengeId: chChallenge.id, goalId: goal.id, userId: 'u2', displayName: 'Bojan', value: 50, createdAt: chNow + 2 });
      const before = chDb.challengeEntryTotals(goal.id, 0, chNow + 3);
      const updated = chDb.updateChallengeEntry(first.id, 130, false);
      const afterEdit = chDb.challengeEntryTotals(goal.id, 0, chNow + 3);
      const entries = chDb.challengeEntries(chChallenge.id, { goalId: goal.id });
      const deleted = chDb.deleteChallengeEntry(entries[0]!.id);
      const afterDelete = chDb.challengeEntryTotals(goal.id, 0, chNow + 4);
      return before.u1 === 220 && before.u2 === 50 && updated && afterEdit.u1 === 250 && chDb.getChallengeEntry(first.id)?.flagged === false &&
        entries.length === 3 && entries[0]?.value === 50 && deleted && afterDelete.u1 === 250 && afterDelete.u2 === undefined &&
        chDb.countChallengeEntries(chChallenge.id, { flaggedOnly: true }) === 1 && chDb.challengeEntries(chChallenge.id, { flaggedOnly: true }).length === 1;
    })(),
  );
  check(
    'challenges DB: personal-best goals keep the biggest set, totals still sum, switching keeps entries',
    (() => {
      const pb = chDb.createChallenge(
        { guildId: CHG, name: 'PB', description: '', metric: 'pushups', activityName: null, target: 0, aggregation: 'max', startsAt: chNow - 1000, endsAt: chNow + 3 * 86_400_000, channelId: 'c1', rewardRoleId: null, createdBy: 'admin' },
        chNow,
      );
      const goal = chDb.challengeGoals(pb.id)[0]!;
      [100, 120, 50].forEach((value, i) => chDb.addChallengeEntry({ challengeId: pb.id, goalId: goal.id, userId: 'u1', displayName: 'Ana', value, createdAt: chNow + i }));
      const max = chDb.challengeEntryTotals(goal.id, 0, chNow + 10, 'max');
      const sum = chDb.challengeEntryTotals(goal.id, 0, chNow + 10);
      const switched = chDb.setChallengeGoalAggregation(goal.id, 'sum');
      return (
        goal.aggregation === 'max' && max.u1 === 120 && sum.u1 === 270 && switched && chDb.getChallengeGoal(goal.id)?.aggregation === 'sum' &&
        chDb.setChallengeGoalAggregation(goal.id, 'max') && chDb.getChallengeGoal(goal.id)?.aggregation === 'max' &&
        chDb.challengeEntryTotals(goal.id, 0, chNow + 10, 'max').u1 === 120 && chDb.challengeEntryTotals(goal.id, 0, chNow + 10).u1 === 270 &&
        !chDb.setChallengeGoalAggregation(999_999, 'max')
      );
    })(),
  );
  check(
    'challenges DB: reward role can be set and cleared',
    chDb.setChallengeRewardRole(chChallenge.id, 'r2') &&
      chDb.getChallenge(chChallenge.id)?.rewardRoleId === 'r2' &&
      chDb.setChallengeRewardRole(chChallenge.id, null) &&
      chDb.getChallenge(chChallenge.id)?.rewardRoleId === null &&
      !chDb.setChallengeRewardRole(999_999, 'r2'),
  );
  check(
    'challenges DB: sort by ending and name is whitelisted',
    chDb.listChallenges(CHG, { sort: 'name', now: chNow }).map((c) => c.name).join() === 'Cancelled,Future,PB,Skelce' &&
      chDb.listChallenges(CHG, { sort: 'ending', now: chNow }).map((c) => c.id)[0] === chChallenge.id,
  );
  chDb.setChallengeMessage(chChallenge.id, 'm1', 't1');
  check(
    'challenges DB: message id and forum thread round-trip, recent list, pending list',
    chDb.getChallenge(chChallenge.id)?.messageId === 'm1' && chDb.getChallenge(chChallenge.id)?.threadId === 't1' &&
      chDb.recentChallenges(CHG).some((c) => c.id === chChallenge.id) && chDb.pendingChallenges().some((c) => c.id === chChallenge.id),
  );
  check(
    'isForumChannelType: forum and media get one post, text and announcement one message',
    isForumChannelType(ChannelType.GuildForum) && isForumChannelType(ChannelType.GuildMedia) &&
      !isForumChannelType(ChannelType.GuildText) && !isForumChannelType(ChannelType.GuildAnnouncement),
  );
  const chInput = { guildId: CHG, name: 'Forum time', description: '', metric: 'messages' as const, activityName: null, label: null, target: 10, startsAt: chNow - 1000, endsAt: chNow + 86_400_000, channelId: 'cf', rewardRoleId: null, createdBy: 'admin', createdByName: 'Admin' };
  const forumCreates: { name: string; message: { flags: number; components: unknown[] } }[] = [];
  const fakeForum = { type: ChannelType.GuildForum, threads: { create: async (o: (typeof forumCreates)[number]) => { forumCreates.push(o); return { id: 'th1' }; } } };
  const forumRes = await createAndPostChallenge(chDb, chInput, fakeForum as never, chNow);
  const forumRow = forumRes.ok ? chDb.getChallenge(forumRes.challenge.id) : null;
  check(
    'createAndPostChallenge: forum channel opens one post and stores thread + message ids',
    forumRes.ok && forumRes.challenge.threadId === 'th1' && forumRes.challenge.messageId === 'th1' &&
      forumRow?.threadId === 'th1' && forumRow?.messageId === 'th1' && forumRow?.channelId === 'cf' &&
      forumCreates.length === 1 && forumCreates[0]?.name === 'Forum time' && forumCreates[0]?.message.flags === MessageFlags.IsComponentsV2 && Array.isArray(forumCreates[0]?.message.components),
  );
  const fakeText = { type: ChannelType.GuildText, send: async () => ({ id: 'm2' }) };
  const textRes = await createAndPostChallenge(chDb, { ...chInput, name: 'Text time', channelId: 'ct' }, fakeText as never, chNow);
  const textRow = textRes.ok ? chDb.getChallenge(textRes.challenge.id) : null;
  check(
    'createAndPostChallenge: text channel sends one message and leaves the thread empty',
    textRes.ok && textRes.challenge.messageId === 'm2' && textRes.challenge.threadId === null &&
      textRow?.messageId === 'm2' && textRow?.threadId === null && textRow?.channelId === 'ct',
  );
  check('challenges DB: endChallenge is idempotent and keeps the first timestamp', chDb.endChallenge(chChallenge.id, chNow + 5) && !chDb.endChallenge(chChallenge.id, chNow + 6) && chDb.getChallenge(chChallenge.id)?.endedAt === chNow + 5 && !chDb.pendingChallenges().some((c) => c.id === chChallenge.id));

  const chLabelled = chDb.createChallenge(
    { guildId: CHG, name: 'Custom', description: '', metric: 'custom', activityName: null, label: 'Squats', target: 0, startsAt: chNow - 1000, endsAt: chNow + 86_400_000, channelId: 'c1', rewardRoleId: null, createdBy: 'admin' },
    chNow,
  );
  const chLabelledGoal = chDb.addChallengeGoal({ challengeId: chLabelled.id, metric: 'custom', activityName: null, label: 'Steps', target: 0, createdAt: chNow });
  check(
    'challenges DB: custom labels round-trip on the challenge and its goals, manual totals stay empty',
    chLabelled.label === 'Squats' && chDb.getChallenge(chLabelled.id)?.label === 'Squats' &&
      chDb.challengeGoals(chLabelled.id)[0]?.label === 'Squats' && chDb.challengeGoals(chLabelled.id)[0]?.target === 0 &&
      chLabelledGoal.label === 'Steps' && chLabelledGoal.target === 0 &&
      Object.keys(chDb.challengeTotals(CHG, 'custom', null, chNow - 1000, chNow + 1000, chNow)).length === 0,
  );

  const T0 = Date.UTC(2026, 6, 1);
  const T1 = T0 + 7 * 86_400_000;
  const TMID = T0 + 2 * 86_400_000;
  chDb.recordMessage(CHG, 'c', 'u1', T0 + 10, 'cm1');
  chDb.recordMessage(CHG, 'c', 'u1', TMID, 'cm2');
  chDb.recordMessage(CHG, 'c', 'u2', T1 - 1, 'cm3');
  chDb.recordMessage(CHG, 'c', 'u2', T1, 'cm4'); // outside (to is exclusive)
  chDb.recordMessage(CHG, 'c', 'u3', T0 - 1, 'cm5');
  for (const [reactorId, ts] of [['u1', T0 + 5], ['u1', T0 + 6], ['u2', T0 + 7], ['u2', T1]] as const) {
    chDb.recordReaction({ guildId: CHG, channelId: 'c', messageId: `rm${ts}`, authorId: 'author', reactorId, emojiKey: 'x', emojiLabel: 'x', ts });
  }
  chDb.recordVoiceState(CHG, 'u1', 'v', T0 - 1000);
  chDb.recordVoiceState(CHG, 'u1', null, T0 + 3_600_000);
  chDb.recordVoiceState(CHG, 'u2', 'v', T0 + 3_600_000); // open, clipped by `to`
  const presence = (ts: number): ActivityInput[] => [{ name: 'Counter-Strike 2', type: 0, details: null, state: null, applicationId: null, startedAt: T0 }];
  chDb.recordPresence(CHG, 'u1', presence(T0 + 1000), T0 + 1000);
  chDb.recordPresence(CHG, 'u1', [], T0 + 3_600_000);
  chDb.recordPresence(CHG, 'u2', [{ name: 'Other game', type: 0, details: null, state: null, applicationId: null, startedAt: T0 }], T0 + 1000);
  chDb.recordPresence(CHG, 'u2', [{ name: 'Other game', type: 0, details: null, state: null, applicationId: null, startedAt: T0 }], TMID);
  const msgTotals = chDb.challengeTotals(CHG, 'messages', null, T0, T1, TMID);
  const reactTotals = chDb.challengeTotals(CHG, 'reactions', null, T0, T1, TMID);
  const voiceTotals = chDb.challengeTotals(CHG, 'voice', null, T0, T1, TMID);
  const actTotals = chDb.challengeTotals(CHG, 'activity', 'Counter-Strike 2', T0, T1, TMID);
  check('challengeTotals: messages count inside [from, to)', msgTotals.u1 === 2 && msgTotals.u2 === 1 && msgTotals.u3 === undefined, JSON.stringify(msgTotals));
  check('challengeTotals: reactions given by reactor', reactTotals.u1 === 2 && reactTotals.u2 === 1, JSON.stringify(reactTotals));
  check('challengeTotals: voice clips sessions to the window, open counts to now', voiceTotals.u1 === 3_600_000 && voiceTotals.u2 === TMID - (T0 + 3_600_000), JSON.stringify(voiceTotals));
  check('challengeTotals: activity is filtered by name and clipped', actTotals.u1 === 3_600_000 && actTotals.u2 === undefined, JSON.stringify(actTotals));
  const serMsgDaily = chDb.challengeDailyCounts(CHG, 'messages', T0, T1);
  const serReactDaily = chDb.challengeDailyCounts(CHG, 'reactions', T0, T1);
  check(
    'challengeDailyCounts: messages and reactions per member per UTC day, to exclusive',
    serMsgDaily.length === 3 && serMsgDaily.some((r) => r.userId === 'u1' && r.ts === T0 && r.value === 1) &&
      serMsgDaily.some((r) => r.userId === 'u1' && r.ts === TMID && r.value === 1) && serMsgDaily.some((r) => r.userId === 'u2' && r.ts === T1 - 86_400_000 && r.value === 1) &&
      !serMsgDaily.some((r) => r.userId === 'u3') &&
      serReactDaily.length === 2 && serReactDaily.some((r) => r.userId === 'u1' && r.ts === T0 && r.value === 2) && serReactDaily.some((r) => r.userId === 'u2' && r.ts === T0 && r.value === 1),
  );
  const serVoice = chDb.challengeSessions(CHG, 'voice', null, T0, T1, TMID);
  const serActivity = chDb.challengeSessions(CHG, 'activity', 'Counter-Strike 2', T0, T1, TMID);
  check(
    'challengeSessions: clips to the window and now, filters activity by name',
    serVoice.length === 2 && serVoice.some((s) => s.userId === 'u1' && s.start === T0 && s.end === T0 + 3_600_000) &&
      serVoice.some((s) => s.userId === 'u2' && s.start === T0 + 3_600_000 && s.end === TMID) &&
      serActivity.length === 1 && serActivity[0]?.userId === 'u1' && serActivity[0]?.end === T0 + 3_600_000 &&
      chDb.challengeSessions(CHG, 'activity', 'Other game', T0, T1, TMID).some((s) => s.userId === 'u2'),
  );
  const serEntryGoal = chDb.challengeGoals(chChallenge.id)[1]!;
  const serEntries = chDb.challengeEntryRows(serEntryGoal.id, 0);
  check(
    'challengeEntryRows: oldest first, filtered by the window',
    serEntries.length === 2 && serEntries[0]?.value === 130 && serEntries[1]?.value === 120 && chDb.challengeEntryRows(serEntryGoal.id, chNow + 1).length === 1,
  );
  check(
    'challenges DB: delete removes participants, events, goals and entries (cascade)',
    chDb.deleteChallenge(chChallenge.id) && chDb.getChallenge(chChallenge.id) === null && chDb.challengeParticipants(chChallenge.id).length === 0 &&
      chDb.countChallengeEvents(chChallenge.id) === 0 && chDb.challengeGoals(chChallenge.id).length === 0 && chDb.countChallengeEntries(chChallenge.id) === 0,
  );
  chDb.close();

  // Legacy rows (created before challenge_goals) get one goal backfilled at startup.
  const bfPath = join(mkdtempSync(join(tmpdir(), 'bojan-challenge-backfill-')), 'backfill.db');
  new BotDatabase(bfPath).close();
  const bfRaw = new DatabaseSync(bfPath);
  bfRaw
    .prepare(
      `INSERT INTO challenges (guild_id, name, description, metric, activity_name, target, starts_at, ends_at, channel_id, reward_role_id, status, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(CHG, 'Legacy', '', 'messages', null, 250, chNow - 1000, chNow + 1000, 'c1', null, 'active', 'admin', chNow);
  bfRaw.close();
  const bfDb = new BotDatabase(bfPath);
  const bfGoals = bfDb.challengeGoals(1);
  check('challenges DB: startup backfill gives legacy challenges one goal', bfGoals.length === 1 && bfGoals[0]?.metric === 'messages' && bfGoals[0]?.target === 250 && bfGoals[0]?.position === 0);
  bfDb.close();

  const cardChallenge = { id: 7, guildId: 'g', name: 'Skelce', description: 'Do konca leta.', metric: 'messages' as const, activityName: null, label: null, target: 500, startsAt: chNow - 1000, endsAt: chNow + 86_400_000, channelId: 'c', messageId: 'm', threadId: null, rewardRoleId: null, status: 'active' as const, createdBy: 'a', createdAt: chNow, endedAt: null };
  const cardParticipants = [
    { challengeId: 7, userId: 'u1', displayName: 'Ana', joinedAt: chNow - 500 },
    { challengeId: 7, userId: 'u2', displayName: 'Bojan', joinedAt: chNow - 400 },
    { challengeId: 7, userId: 'u3', displayName: 'Cene', joinedAt: chNow - 300 },
  ];
  const cardGoals = [
    { id: 11, challengeId: 7, metric: 'messages' as const, activityName: null, label: null, target: 500, aggregation: 'sum' as const, position: 0, createdAt: chNow },
    { id: 12, challengeId: 7, metric: 'pushups' as const, activityName: null, label: null, target: 100, aggregation: 'max' as const, position: 1, createdAt: chNow },
    { id: 13, challengeId: 7, metric: 'custom' as const, activityName: null, label: 'Squats', target: 0, aggregation: 'sum' as const, position: 2, createdAt: chNow },
  ];
  const cardTotals = { 11: { u1: 120, u2: 520, u3: 0 }, 12: { u1: 80 }, 13: { u1: 40, u2: 10 } };
  const chCard = buildChallengeCard({ challenge: cardChallenge, participants: cardParticipants, goals: cardGoals, totalsByGoal: cardTotals, timeZone: 'UTC', now: chNow });
  const chCardJson = JSON.stringify(chCard.components.map((c) => c.toJSON()));
  check(
    'challenge card: V2 container, one section per goal, medal order, value-only rows, no-target heading',
    chCard.flags === MessageFlags.IsComponentsV2 && chCard.components.length === 1 && chCardJson.includes('🥇 <@u2>') && chCardJson.includes('**120**') &&
      chCardJson.includes('Push-ups') && chCardJson.includes('**80**') && chCardJson.includes('Squats') && chCardJson.includes('no target') &&
      chCardJson.includes('**40**') && !chCardJson.includes('120 / 500') && chCardJson.includes('3 joined') && !('embeds' in chCard),
  );
  check('challenge card: personal-best goal heading marker', chCardJson.includes('· personal best') && !chCardJson.includes('Messages · **no target** · personal best'));
  check(
    'challenge card: Join / Leave / My progress plus one Log <goal> per manual goal, never pings anyone',
    chCardJson.includes('challenge:join:7') && chCardJson.includes('challenge:leave:7') && chCardJson.includes('challenge:my:7') &&
      chCardJson.includes('challenge:log:7:12') && chCardJson.includes('challenge:log:7:13') && chCardJson.includes('Log Push-ups') && chCardJson.includes('Log Squats') && chCard.allowedMentions.parse.length === 0,
  );
  const chEndedJson = JSON.stringify(buildChallengeCard({ challenge: { ...cardChallenge, status: 'ended', endedAt: chNow }, participants: cardParticipants, goals: cardGoals, totalsByGoal: cardTotals, timeZone: 'UTC', now: chNow }).components.map((c) => c.toJSON()));
  check('challenge card: ended shows Ended and hides the buttons', chEndedJson.includes('Ended') && !chEndedJson.includes('challenge:join') && !chEndedJson.includes('challenge:log'));
  const chEmptyJson = JSON.stringify(buildChallengeCard({ challenge: cardChallenge, participants: [], goals: cardGoals, totalsByGoal: {}, timeZone: 'UTC', now: chNow }).components.map((c) => c.toJSON()));
  check('challenge card: empty leaderboard hint, budget respected', chEmptyJson.includes('No one has joined yet') && chEmptyJson.length < 4000);

  const cardText = (card: ReturnType<typeof buildChallengeCard>): string => {
    const out: string[] = [];
    const walk = (x: unknown): void => {
      if (Array.isArray(x)) x.forEach(walk);
      else if (x && typeof x === 'object') {
        const o = x as Record<string, unknown>;
        if (o.type === 10 && typeof o.content === 'string') out.push(o.content);
        Object.values(o).forEach(walk);
      }
    };
    walk(card.components.map((c) => c.toJSON()));
    return out.join('\n');
  };
  const eightParticipants = Array.from({ length: 8 }, (_, i) => ({ challengeId: 7, userId: `u${i + 1}`, displayName: `U${i + 1}`, joinedAt: chNow - 800 + i * 10 }));
  const eightGoal = [{ id: 21, challengeId: 7, metric: 'messages' as const, activityName: null, label: null, target: 500, aggregation: 'sum' as const, position: 0, createdAt: chNow }];
  const eightTotals = { 21: Object.fromEntries(eightParticipants.map((p, i) => [p.userId, 1000 - i * 10])) };
  const eightCard = buildChallengeCard({ challenge: cardChallenge, participants: eightParticipants, goals: eightGoal, totalsByGoal: eightTotals, timeZone: 'UTC', now: chNow });
  const eightText = cardText(eightCard);
  check(
    'challenge card: lists every participant when the roster fits, no truncation marker',
    eightCard.components.length === 1 && eightParticipants.every((p) => eightText.includes(`<@${p.userId}>`)) &&
      eightText.includes('6. <@u6>') && eightText.includes('7. <@u7>') && !eightText.includes(' more'),
    eightText,
  );
  const crowdParticipants = Array.from({ length: 150 }, (_, i) => ({ challengeId: 7, userId: `p${i + 1}`, displayName: `P${i + 1}`, joinedAt: chNow - 2000 + i }));
  const crowdGoals = [
    { id: 31, challengeId: 7, metric: 'messages' as const, activityName: null, label: null, target: 500, aggregation: 'sum' as const, position: 0, createdAt: chNow },
    { id: 32, challengeId: 7, metric: 'pushups' as const, activityName: null, label: null, target: 100, aggregation: 'sum' as const, position: 1, createdAt: chNow },
  ];
  const crowdValues = Object.fromEntries(crowdParticipants.map((p, i) => [p.userId, 1000 - i]));
  const crowdCard = buildChallengeCard({ challenge: cardChallenge, participants: crowdParticipants, goals: crowdGoals, totalsByGoal: { 31: crowdValues, 32: crowdValues }, timeZone: 'UTC', now: chNow });
  const crowdText = cardText(crowdCard);
  check(
    'challenge card: large roster is trimmed to the text budget with a +N more marker, top rank kept',
    crowdCard.components.length === 1 && crowdText.length < 4000 && crowdText.includes('-# +') && crowdText.includes('🥇 <@p1>') &&
      crowdText.includes('### Messages') && crowdText.includes('### Push-ups'),
    `${crowdText.length} chars`,
  );
}

// ---- monthly recap data layer ---------------------------------------------
{
  const MG = 'monthly-guild';
  const mdir = mkdtempSync(join(tmpdir(), 'bojan-monthly-'));
  const mdb = new BotDatabase(join(mdir, 'monthly.db'));
  const M0 = 1_000_000;
  const M1 = M0 + 10_000;

  check('countWords: empty and whitespace-only are 0', countWords('') === 0 && countWords('   \n\t ') === 0);
  check('countWords: words, extra spaces and multi-line', countWords('hello world') === 2 && countWords('  a   b\nc\n\nd ') === 4);
  check('countWords: emoji and links count as words', countWords('😀 😀 https://x.y/z') === 3 && countWords('😀') === 1);
  check(
    'countSocialLinks: bare, www., m. and subdomain hosts',
    countSocialLinks('https://x.com/a') === 1 && countSocialLinks('https://www.twitter.com/a') === 1 &&
      countSocialLinks('https://m.youtube.com/watch?v=1') === 1 && countSocialLinks('https://old.reddit.com/r/x') === 1 &&
      countSocialLinks('https://youtu.be/abc') === 1,
  );
  check(
    'countSocialLinks: second URL, non-social URL, trailing punctuation, multiple',
    countSocialLinks('see https://x.com/a, and https://example.com/b') === 1 &&
      countSocialLinks('https://instagram.com/p/1.') === 1 && countSocialLinks('https://bsky.app/x).') === 1 &&
      countSocialLinks('https://x.com/a https://x.com/b https://example.com/c https://twitch.tv/d') === 3,
  );
  check(
    'countImageAttachments: image mime types only',
    countImageAttachments([{ contentType: 'image/png' }, { contentType: 'image/jpeg; charset=binary' }, { contentType: 'video/mp4' }, { contentType: null }]) === 2 &&
      countImageAttachments([]) === 0,
  );

  mdb.recordMessage(MG, 'c1', 'a', M0, 'w1', 5);
  mdb.recordMessage(MG, 'c1', 'a', M0 + 1, 'w2', 0);
  mdb.recordMessage(MG, 'c2', 'b', M0 + 1, 'w3'); // old-style call: words NULL
  mdb.recordMessagesBatch([
    { guildId: MG, channelId: 'c2', userId: 'b', ts: M0 + 5, messageId: 'w4', words: 7 },
    { guildId: MG, channelId: 'c2', userId: 'c', ts: M0 + 6, messageId: 'w5' },
    { guildId: MG, channelId: 'c2', userId: 'c', ts: M1, messageId: 'w6', words: 1 }, // exclusive end
    { guildId: MG, channelId: 'c2', userId: 'd', ts: M0 - 1, messageId: 'w7', words: 1 }, // before range
  ]);
  mdb.recordMessage('other-monthly-guild', 'c1', 'z', M0, 'wz', 3);
  const act = mdb.messageActivity(MG, M0, M1);
  check(
    'messageActivity: range [from, to), ordered by ts then id, words stored and NULL for old-style calls',
    act.length === 5 && act.map((r) => r.words).join(',') === '5,0,,7,' && act[0]!.userId === 'a' && act[0]!.channelId === 'c1' && act[1]!.ts === M0 + 1 && act[2]!.userId === 'b' && act[4]!.ts === M0 + 6,
    JSON.stringify(act),
  );
  check('messageActivity: NULL words come back as null', act[2]!.words === null && act[4]!.words === null && act[1]!.words === 0);
  check('countActiveMembers: distinct authors, exclusive end, guild scoped', mdb.countActiveMembers(MG, M0, M1) === 3 && mdb.countActiveMembers(MG, M0 - 1, M1 + 1) === 4 && mdb.countActiveMembers(MG, M0, M0 + 3) === 2 && mdb.countActiveMembers('nobody', M0, M1) === 0);
  check('firstMessageTs: oldest message per guild, null with no history', mdb.firstMessageTs(MG) === M0 - 1 && mdb.firstMessageTs('other-monthly-guild') === M0 && mdb.firstMessageTs('nobody') === null);

  // voice: closed inside, closed overlapping start, open, closed outside, closed ending exactly at from
  mdb.recordVoiceState(MG, 'v1', 'vc1', M0 + 100);
  mdb.recordVoiceState(MG, 'v1', null, M0 + 200);
  mdb.recordVoiceState(MG, 'v2', 'vc1', M0 - 500);
  mdb.recordVoiceState(MG, 'v2', null, M0 + 50);
  mdb.recordVoiceState(MG, 'v3', 'vc2', M0 + 300); // open
  mdb.recordVoiceState(MG, 'v4', 'vc1', M0 - 500);
  mdb.recordVoiceState(MG, 'v4', null, M0); // ends exactly at from: no overlap
  mdb.recordVoiceState(MG, 'v5', 'vc1', M1); // starts exactly at to: no overlap
  const vs = mdb.voiceSessionsInRange(MG, M0, M1, M0 + 900);
  const vsBy = (u: string) => vs.find((r) => r.userId === u);
  check(
    'voiceSessionsInRange: overlapping sessions, unclipped, open ends at now, edges excluded',
    vs.length === 3 && vsBy('v1')?.start === M0 + 100 && vsBy('v1')?.end === M0 + 200 && vsBy('v2')?.start === M0 - 500 && vsBy('v2')?.end === M0 + 50 &&
      vsBy('v3')?.end === M0 + 900 && vsBy('v3')?.channelId === 'vc2' && vsBy('v4') === undefined && vsBy('v5') === undefined,
    JSON.stringify(vs),
  );

  // stale voice sessions: left while the bot was offline
  {
    const SG = 'stale-voice-guild';
    const S0 = 1_000_000;
    mdb.recordVoiceState(SG, 'A', 'vc1', S0); // not live
    mdb.recordVoiceState(SG, 'B', 'vc1', S0); // live, same channel
    mdb.recordVoiceState(SG, 'C', 'vc1', S0); // live, other channel
    mdb.recordVoiceState(SG, 'D', 'vc1', S0 + 5000); // not live, heartbeat earlier than start
    const live = new Map([['B', 'vc1'], ['C', 'vc2']]);
    const n = mdb.closeStaleVoiceSessions(SG, live, S0 + 1000);
    const ends = (u: string) => (mdb.voiceSessionsInRange(SG, 0, S0 * 10, S0 * 5).find((r) => r.userId === u && r.channelId === 'vc1') as { end: number } | undefined)?.end;
    check('closeStaleVoiceSessions: closes non-live and moved members at heartbeat, keeps live', n === 3 && ends('A') === S0 + 1000 && ends('C') === S0 + 1000 && ends('B') === S0 * 5 && ends('D') === S0 + 5000, `${n} ${ends('A')} ${ends('B')} ${ends('C')} ${ends('D')}`);
    check('closeStaleVoiceSessions: idempotent', mdb.closeStaleVoiceSessions(SG, live, S0 + 1000) === 0);

    const NG = 'stale-voice-guild-2';
    mdb.recordVoiceState(NG, 'A', 'vc1', S0);
    mdb.recordVoiceState(NG, 'A', 'vc1', S0 + 2000); // touches last_seen_at
    const n2 = mdb.closeStaleVoiceSessions(NG, new Map(), null);
    const e2 = mdb.voiceSessionsInRange(NG, 0, S0 * 10, S0 * 5)[0];
    check('closeStaleVoiceSessions: null heartbeat closes at last_seen_at', n2 === 1 && e2?.end === S0 + 2000, JSON.stringify(e2));
  }

  const mr = (msg: string, author: string, reactor: string, ts: number, emoji = 'x', ch = 'c1') =>
    mdb.recordReaction({ guildId: MG, channelId: ch, messageId: msg, authorId: author, reactorId: reactor, emojiKey: emoji, emojiLabel: emoji, ts });
  for (const r of ['r1', 'r2', 'r3']) mr('m-top', 'a', r, M0 + 10);
  mr('m-top', 'a', 'a', M0 + 10, 'self'); // self-reaction
  mr('m-two-b', 'b', 'r1', M0 + 10, 'x', 'c2');
  mr('m-two-b', 'b', 'r2', M0 + 10, 'x', 'c2');
  mr('m-two-a', 'a', 'r1', M0 + 10);
  mr('m-two-a', 'a', 'r2', M0 + 10);
  mr('m-late', 'b', 'r1', M1); // exclusive end
  mr('m-early', 'b', 'r1', M0 - 1);
  mr('m-self', 'c', 'c', M0 + 10);
  const tr = mdb.topReactedMessages(MG, M0, M1, 10);
  check(
    'topReactedMessages: count DESC then message_id ASC, self and out-of-range excluded, shape',
    tr.length === 3 && tr[0]!.messageId === 'm-top' && tr[0]!.count === 3 && tr[0]!.authorId === 'a' && tr[0]!.channelId === 'c1' &&
      tr[1]!.messageId === 'm-two-a' && tr[2]!.messageId === 'm-two-b' && tr[2]!.channelId === 'c2' && mdb.topReactedMessages(MG, M0, M1, 2).length === 2,
    JSON.stringify(tr),
  );
  const pairs = mdb.topReactionPairs(MG, M0, M1, 10);
  check(
    'topReactionPairs: count DESC then reactor, author; self and out-of-range excluded',
    JSON.stringify(pairs) === JSON.stringify([
      { reactorId: 'r1', authorId: 'a', count: 2 },
      { reactorId: 'r2', authorId: 'a', count: 2 },
      { reactorId: 'r1', authorId: 'b', count: 1 },
      { reactorId: 'r2', authorId: 'b', count: 1 },
      { reactorId: 'r3', authorId: 'a', count: 1 },
    ]) && mdb.topReactionPairs(MG, M0, M1, 1).length === 1,
    JSON.stringify(pairs),
  );

  mdb.recordMessageEdit(MG, 'c1', 'w1', 'a', 'edit', M0 + 20);
  mdb.recordMessageEdit(MG, 'c1', 'w1', 'a', 'edit', M0 + 20); // same editedTimestamp: deduped
  mdb.recordMessageEdit(MG, 'c1', 'w1', 'a', 'edit', M0 + 30); // a later edit counts
  mdb.recordMessageEdit(MG, 'c2', 'w4', 'b', 'delete', M0 + 40);
  mdb.recordMessageEdit(MG, 'c2', 'w4', 'b', 'delete', M0 + 50); // second delete event for the same message: deduped
  mdb.recordMessageEdit(MG, 'c1', 'w2', 'a', 'delete', M1); // exclusive end
  mdb.recordMessageEdit(MG, 'c1', 'w2', 'a', 'edit', M0 - 1); // before range
  const ed = mdb.editDeleteCounts(MG, M0, M1);
  check(
    'message_edits: dedupes repeated events; editDeleteCounts per user in [from, to)',
    JSON.stringify(ed) === JSON.stringify([{ userId: 'a', edits: 2, deletes: 0 }, { userId: 'b', edits: 0, deletes: 1 }]),
    JSON.stringify(ed),
  );
  check('messageAuthor: tracked message found, unknown is null', mdb.messageAuthor(MG, 'w4') === 'b' && mdb.messageAuthor(MG, 'nope') === null && mdb.messageAuthor('other-guild', 'w4') === null);

  const ms = mdb.getSettings(MG);
  mdb.saveSettings({ ...ms, monthlyEnabled: false });
  const off = mdb.getSettings(MG).monthlyEnabled;
  mdb.saveSettings({ ...mdb.getSettings(MG), monthlyEnabled: true });
  check('settings: monthlyEnabled defaults to true and round-trips', ms.monthlyEnabled === true && off === false && mdb.getSettings(MG).monthlyEnabled === true);
  mdb.close();

  // Migration: a DB created before words / message_edits / monthly_enabled existed.
  const oldPath = join(mdir, 'old.db');
  const old = new DatabaseSync(oldPath);
  old.exec(`CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL, channel_id TEXT NOT NULL, user_id TEXT NOT NULL, ts INTEGER NOT NULL, message_id TEXT);
            CREATE TABLE settings (guild_id TEXT PRIMARY KEY, stats_channel_id TEXT, weekly_enabled INTEGER NOT NULL DEFAULT 1, weekly_day INTEGER NOT NULL DEFAULT 1, weekly_hour INTEGER NOT NULL DEFAULT 9, timezone TEXT NOT NULL DEFAULT 'UTC', embed_channels TEXT NOT NULL DEFAULT '[]', leveling_enabled INTEGER NOT NULL DEFAULT 1, levelup_channel_id TEXT);
            INSERT INTO messages (guild_id, channel_id, user_id, ts, message_id) VALUES ('g', 'c', 'u', 5, 'm1');
            INSERT INTO settings (guild_id) VALUES ('g');`);
  old.close();
  const mig = new BotDatabase(oldPath);
  mig.close();
  const chk = new DatabaseSync(oldPath);
  const cols = (t: string) => (chk.prepare(`PRAGMA table_info(${t})`).all() as { name: string }[]).map((c) => c.name);
  const oldRow = chk.prepare('SELECT words FROM messages WHERE message_id = ?').get('m1') as { words: number | null };
  const oldSettings = chk.prepare('SELECT monthly_enabled FROM settings WHERE guild_id = ?').get('g') as { monthly_enabled: number };
  check(
    'migration: old DB gains words, monthly_enabled and message_edits; old rows keep NULL / default 1',
    cols('messages').includes('words') && cols('settings').includes('monthly_enabled') && ['guild_id', 'channel_id', 'message_id', 'user_id', 'kind', 'ts'].every((c) => cols('message_edits').includes(c)) &&
      oldRow.words === null && oldSettings.monthly_enabled === 1,
  );
  chk.close();
  const fresh = new DatabaseSync(join(mdir, 'monthly.db'));
  check('fresh DB: schema has the same columns', (fresh.prepare('PRAGMA table_info(messages)').all() as { name: string }[]).some((c) => c.name === 'words') && (fresh.prepare('PRAGMA table_info(settings)').all() as { name: string }[]).some((c) => c.name === 'monthly_enabled'));
  fresh.close();

  markBotDeleted('bd1');
  markBotDeleted('bd2');
  unmarkBotDeleted('bd2');
  check('botdeletes: consumed once, unmark removes', consumeBotDeleted('bd1') && !consumeBotDeleted('bd1') && !consumeBotDeleted('bd2') && !consumeBotDeleted('never'));
}

// ---- monthly recap: month math, pure rankings, charts ----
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
    const mdb = new BotDatabase(join(mkdtempSync(join(tmpdir(), 'bojan-media-')), 'media.db'));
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
  writeFileSync('/tmp/bojan-heatmap.png', heatPng);
  writeFileSync('/tmp/bojan-month-chart.png', monthPng);
}

// ---- weekly voice section, monthly recap messages, monthly scheduling -------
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
    xpByUser: { u1: 650 },
    topChannels: [{ channelId: 'c1', count: 9000 }, { channelId: 'c2', count: 100 }],
    topGiven: [{ userId: 'u2', count: 200 }], topReceived: [{ userId: 'u1', count: 300 }],
    topVoice: [{ userId: 'v1', ms: 40 * HR + 30 * MIN }, { userId: 'v2', ms: 2 * HR }],
    perDay: [{ day: `${NOV.key}-03`, count: 400 }, { day: `${NOV.key}-04`, count: 10 }],
    heatmap: grid,
    topMessage: { messageId: 'm1', channelId: 'c1', authorId: 'u1', count: 23 },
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
    recapText.includes('<@u1> — **900**') && recapText.includes('lvl 3 · 50/400') && recapText.includes('1. <#c1> — **9,000**') && recapText.includes('**Given**\n1. <@u2> — **200**') &&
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
      '**⭐ Message of the month** ·', '**🎭 Crowd pleaser** ·', '**👀 Silent spectator** ·', '**💞 Biggest fan** ·', '**🦉 Night owl** · midnight–5am', '**🐓 Early bird** · 5–8am',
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
  check('monthly awards: one number per award line', awardTexts.slice(1).join('\n').split('\n').filter((l) => /^\d\. /.test(l) && !l.includes('delete')).every((l) => (l.match(/\*\*/g) ?? []).length === 2));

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
    const gdb = new BotDatabase(join(mkdtempSync(join(tmpdir(), 'bojan-gather-')), 'gather.db'));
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
    const emptyGather = gatherMonthlyData(guildStub, gdb, settings, lastMonthBounds(settings.timezone, new Date('2026-06-01T10:00:00Z')), now);
    check('gatherMonthlyData: a month with no data renders without throwing', emptyGather.monthTotal === 0 && emptyGather.topMessage === null && buildMonthlyRecapMessage(emptyGather).components.length === 1 && buildMonthlyAwardsMessage(emptyGather).components.length === 1);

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
      emptyWeek.weekTotal === 0 && emptyWeek.weekReactions === 0 && emptyWeek.activeMembers === 0 && (emptyWeek.topVoice ?? []).length === 0 && emptyWeek.topMessagers.length === 0,
    );
  }
}

// database page: stats, table browsing helpers and rendering
{
  const ddir = mkdtempSync(join(tmpdir(), 'bojan-dbpage-'));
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
  pdb.close();
}

// Challenge route rules (pure validation used by /challenge-reward, -goal-update, -entry and the wizard).
{
  const roles = [{ id: 'low', position: 3 }, { id: 'same', position: 10 }, { id: 'high', position: 12 }];
  check('rewardRoleError: ended challenge refuses', rewardRoleError('ended', 'low', roles, 10) !== null);
  check('rewardRoleError: clearing the role is always fine on an open challenge', rewardRoleError('active', '', roles, 10) === null);
  check('rewardRoleError: role not in the list refuses', rewardRoleError('active', 'gone', roles, 10) === 'That role no longer exists in the server.');
  check('rewardRoleError: role below the bot passes', rewardRoleError('upcoming', 'low', roles, 10) === null);
  check('rewardRoleError: role at or above the bot refuses', rewardRoleError('active', 'same', roles, 10) === ROLE_TOO_HIGH && rewardRoleError('active', 'high', roles, 10) === ROLE_TOO_HIGH);
  check('rewardRoleError: unknown bot position skips the position check', rewardRoleError('active', 'high', roles, null) === null);
  check('roleAssignable: below passes, equal/above/managed refuse', roleAssignable(3, 10, false) && !roleAssignable(10, 10, false) && !roleAssignable(11, 10, false) && !roleAssignable(1, 10, true));
  const wctx = { roles: new Set(['low', 'high']), rolePositions: new Map([['low', 3], ['high', 12]]), botHighestPosition: 10, now: Date.UTC(2026, 0, 1) };
  const wraw = { name: 'N', metric: 'messages', startDate: '', endDate: '2026-02-01' };
  check('wizard: reward role below the bot is accepted', parseWizardStep({ ...wraw, rewardRoleId: 'low' }, 2, wctx).errors.length === 0);
  check('wizard: reward role above the bot is rejected', parseWizardStep({ ...wraw, rewardRoleId: 'high' }, 2, wctx).errors.includes(ROLE_TOO_HIGH));
  check('goalScoringError: ended refuses', goalScoringError('ended', 'sum', 'messages') !== null);
  check('goalScoringError: invalid mode refuses', goalScoringError('active', 'avg', 'pushups') === 'Choose a scoring mode: total or personal best.');
  check('goalScoringError: max for an auto goal refuses', goalScoringError('active', 'max', 'messages') === 'Personal best is only available for manual goals.');
  check('goalScoringError: max for a manual goal and sum for an auto goal pass', goalScoringError('active', 'max', 'pushups') === null && goalScoringError('active', 'sum', 'voice') === null);
  check('entryChangeError: edits and deletes are refused after the end only', entryChangeError('ended') !== null && entryChangeError('active') === null && entryChangeError('upcoming') === null);
  check('personalBestLine: first set is a new best without "was"', personalBestLine('pushups', 30, 0) === '🏅 New personal best: **30**.' || personalBestLine('pushups', 30, 0).startsWith('🏅 New personal best') && !personalBestLine('pushups', 30, 0).includes('was'), personalBestLine('pushups', 30, 0));
  check('personalBestLine: beating the best mentions the old one', personalBestLine('pushups', 50, 30).includes('New personal best') && personalBestLine('pushups', 50, 30).includes('was'), personalBestLine('pushups', 50, 30));
  check('personalBestLine: a lower or equal set keeps the best', personalBestLine('pushups', 20, 30).startsWith('Personal best stays') && personalBestLine('pushups', 30, 30).startsWith('Personal best stays'));
}

console.log(failures === 0 ? '\nAll smoke tests passed.' : `\n${failures} test(s) FAILED`);
process.exit(failures === 0 ? 0 : 1);
