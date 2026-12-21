import { check, section, runChecks, tempDir, G } from './helpers.js';
import { voiceTotals } from '../src/recap.js';
import { ChannelType, MessageFlags } from 'discord.js';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { BotDatabase, type ActivityInput } from '../src/db.js';
import { buildChallengeCard } from '../src/challenges/cards.js';
import { challengeGoalProgress, challengeGoalTotals, createAndPostChallenge, isForumChannelType } from '../src/challenges/actions.js';
import { CHALLENGE_EVENT_LABELS, challengeButtonId, challengeEventText, challengeLogId, challengeStatus, challengeWindow, dayEndMs, entryChangeError, goalScoringError, mergeProgressEdits, MAX_PROGRESS_VALUE, parseProgressValue, personalBestLine, rewardRoleError, ROLE_TOO_HIGH, roleAssignable, dayStartMs, defaultEndDate, emptyDraft, formatChallengeTarget, formatChallengeValue, goalRemaining, goalShare, goalTargetValue, MAX_SET_VALUE, overallRankProgress, challengeTopWinner, parseChallengeButtonId, parseChallengeLogId, parseEntryEdits, parseEntryValue, parseGoal, parseWizardStep, rankProgress, shouldFlagEntry } from '../src/challenges/form.js';
import { CHALLENGE_AGGREGATIONS, aggregationLabel, CHALLENGE_METRICS, goalName, isChallengeAggregation, isManualMetric, isTimeMetric, metricLabel, metricTargetUnit } from '../src/challenges/types.js';
import { DEFAULT_NUDGE_TEXT, HOUR_MS, nextNudge, parseNudgeSettings, parseNudgeText, parseSnapshot, renderNudgeText, snapshotMoved } from '../src/challenges/nudge.js';
import { leaderboard } from '../src/web/views.js';

const now = Date.now();
const db = new BotDatabase(join(tempDir('bojan-nudge-'), 'test.db'));

section("challenge inactivity nudges");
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
section("challenges");
{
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
      challengeEventText('progress_edited', 'Admin', 'Ana · Messages: 120 → 150 · reason: typo') === 'Progress edited by Admin · Ana · Messages: 120 → 150 · reason: typo' &&
      CHALLENGE_EVENT_LABELS.progress_edited === 'Progress edited' &&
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
  check(
    'parseProgressValue: whole counts or minutes, time converted to ms, capped, rejects garbage',
    parseProgressValue('messages', ' 42 ') === 42 && parseProgressValue('pushups', '0') === 0 &&
      parseProgressValue('voice', '90') === 5_400_000 && parseProgressValue('activity', '1') === 60_000 &&
      parseProgressValue('messages', String(MAX_PROGRESS_VALUE)) === MAX_PROGRESS_VALUE &&
      parseProgressValue('messages', String(MAX_PROGRESS_VALUE + 1)) === null && parseProgressValue('messages', '-1') === null &&
      parseProgressValue('messages', '1.5') === null && parseProgressValue('voice', 'abc') === null && parseProgressValue('messages', '') === null,
  );
  check(
    'mergeProgressEdits: stored overrides replace computed totals, zeros kept, pure',
    (() => {
      const base = { a: 5, b: 10 };
      const merged = mergeProgressEdits(base, [{ userId: 'a', value: 42 }, { userId: 'c', value: 0 }]);
      return merged.a === 42 && merged.b === 10 && merged.c === 0 && base.a === 5;
    })(),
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
  const winGoals = [{ id: 2, metric: 'pushups' as const, target: 100 }];
  const winner = challengeTopWinner(
    [{ userId: 'a', joinedAt: 2 }, { userId: 'b', joinedAt: 1 }, { userId: 'c', joinedAt: 3 }],
    winGoals,
    { 2: { a: 100, b: 0, c: 50 } },
  );
  check('challengeTopWinner: returns rank 1 when it has progress above 0', winner?.userId === 'a' && winner?.rank === 1 && winner?.share === 1, JSON.stringify(winner));
  check(
    'challengeTopWinner: null when all shares are 0 or there are no participants',
    challengeTopWinner([{ userId: 'a', joinedAt: 1 }], winGoals, { 2: { a: 0 } }) === null &&
      challengeTopWinner([], winGoals, { 2: {} }) === null,
  );
  const tiedWinner = challengeTopWinner(
    [{ userId: 'late', joinedAt: 2 }, { userId: 'early', joinedAt: 1 }],
    winGoals,
    { 2: { late: 50, early: 50 } },
  );
  check('challengeTopWinner: tie on share goes to the earlier joiner', tiedWinner?.userId === 'early', JSON.stringify(tiedWinner));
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

  const chDb = new BotDatabase(join(tempDir('bojan-challenges-'), 'challenges.db'));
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

  const pEditChallenge = chDb.createChallenge(
    { guildId: CHG, name: 'Edits', description: '', metric: 'pushups', activityName: null, target: 100, startsAt: chNow - 1000, endsAt: chNow + 86_400_000, channelId: 'c1', rewardRoleId: null, createdBy: 'admin' },
    chNow,
  );
  const pEditGoal = chDb.challengeGoals(pEditChallenge.id)[0]!;
  chDb.joinChallenge(pEditChallenge.id, 'u1', 'Ana', chNow);
  chDb.joinChallenge(pEditChallenge.id, 'u2', 'Bojan', chNow + 1);
  chDb.addChallengeEntry({ challengeId: pEditChallenge.id, goalId: pEditGoal.id, userId: 'u1', displayName: 'Ana', value: 10, createdAt: chNow + 2 });
  chDb.setChallengeProgressEdit({ goalId: pEditGoal.id, userId: 'u1', value: 42, updatedAt: chNow + 10, updatedBy: 'Admin' });
  const pEditRow = chDb.getChallengeProgressEdit(pEditGoal.id, 'u1');
  chDb.setChallengeProgressEdit({ goalId: pEditGoal.id, userId: 'u1', value: 55, updatedAt: chNow + 20, updatedBy: 'Admin2' });
  const pEditUpsert = chDb.getChallengeProgressEdit(pEditGoal.id, 'u1');
  const pEditTotals = challengeGoalTotals(chDb, pEditChallenge, chNow + 30).totalsByGoal[pEditGoal.id] ?? {};
  check(
    'challenges DB: progress edit roundtrip, upsert and merge into totals',
    pEditRow?.value === 42 && pEditRow?.updatedAt === chNow + 10 && pEditRow?.updatedBy === 'Admin' &&
      pEditUpsert?.value === 55 && pEditUpsert?.updatedAt === chNow + 20 && pEditUpsert?.updatedBy === 'Admin2' &&
      chDb.challengeProgressEdits(pEditGoal.id).length === 1 && pEditTotals.u1 === 55 && pEditTotals.u2 === undefined &&
      challengeGoalProgress(chDb, pEditChallenge, pEditGoal, chNow + 30).u1 === 55,
  );
  check(
    'challenges DB: progress edits cascade when the goal/challenge is deleted',
    chDb.deleteChallengeProgressEdit(pEditGoal.id, 'u2') === false && chDb.deleteChallenge(pEditChallenge.id) && chDb.challengeProgressEdits(pEditGoal.id).length === 0 && chDb.getChallengeProgressEdit(pEditGoal.id, 'u1') === null,
  );
  chDb.close();

  // Legacy rows (created before challenge_goals) get one goal backfilled at startup.
  const bfPath = join(tempDir('bojan-challenge-backfill-'), 'backfill.db');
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
section("challenge route rules");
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

runChecks("challenges");
