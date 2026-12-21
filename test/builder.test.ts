import { check, section, runChecks, tempDir, G, H, D } from './helpers.js';
import { MessageFlags } from 'discord.js';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { BotDatabase, clampLimitThreshold, clampSteps, DEFAULT_CHAT_STEPS, DEFAULT_BUILD_STEPS, MAX_STEPS_LIMIT } from '../src/db.js';
import { LIVE_SCRIPT, logsParts, requestsParts } from '../src/web/views.js';
import { adoptable, branchName, parseRepoUrl, resolveBuildPr, formatCost, formatTokens, formatUsage, isAdminLike, normalizeBuildResult, normalizePlanResult, parseAgentReply, parseModelRef, parsePrUrl, prUrlInRepo, prInfoFromJson, prStateFromJson, stripBotMention, worktreeDirFor } from '../src/builder/parse.js';
import { ciStateFromCheckRuns, ghPrFromJson, prBelongsToJob, isRateLimited, mergeBody, newestPr } from '../src/builder/github.js';
import { buildBuildingCard, buildCiMissingCard, buildPrMismatchCard, buildCancelledCard, buildClosedCard, buildConflictFixCard, buildConflictFixedCard, buildConflictManualCard, buildCiFixCard, buildCiFixedCard, buildCiManualCard, buildMergeFailedCard, buildQueuedCard, buildResumingCard, buildFailedCard, buildMergedCard, buildNoteCard, buildPlanCard, buildPrOpenedCard, type BuilderMessage } from '../src/builder/cards.js';
import { builderBuildButtonId, canUseBuilderButton, parseBuilderButtonId } from '../src/builder/buttons.js';
import { extractReply, isAuthError, lastConversationIsAssistant } from '../src/builder/opencode.js';
import { addUsage, estimateCostUsd, goPriceFor, parseGoPrices } from '../src/builder/pricing.js';
import { parseBuilderForm, parseChatLanguages, parseLimitThreshold, parseSteps } from '../src/builder/form.js';
import { withSteps } from '../src/builder/agents.js';
import { blockingLimit, formatLimitDenial, LimitGate, usesGoQuota } from '../src/builder/limits.js';
import { BUILD_RESUME_PROMPT, canCancel, retryAction, isTransientAgentError, buildPrompt, CONFLICT_SETTLE_MS, MISSING_CI_MS, FOLLOW_UP_HEADER, followUpPrompt, formatPlannerMessage, shouldHoldPlanReply, buildingActivity, reactionChannelFor, ciAction, ciFixPrompt, conflictAction, conflictFixPrompt, fixPrompt, decideRecovery, freeSlots, pickJobsToStart, planChanged, queuePosition, sortQueue } from '../src/builder/queue.js';
import { buildAnnouncement, buildCommandRefusal, buildSlotRefusal } from '../src/builder/command.js';
import { chatThreadNameFor, chunkMessage, BUILD_COMMAND_RULE, formatChatMessage, formatInitialPrompt, formatJobStatus, formatThreadContext, sinceLastBotMessage, formatTranscript, languageDirective, parseChatReply, pickReplyTarget, replaceBotMention, formatUsageLine, formatSystemStatus, formatBuildNote, withLanguageRule, withBuildCommandRule, withNotes, selectImages } from '../src/builder/chat-parse.js';
import { requestsPage } from '../src/web/views.js';
import { logsHref, pagerHtml, parsePageSize } from '../src/web/views.js';
import { cachePercent, fmtMs, sessionParts, tokensCell, type SessionPageData } from '../src/web/views.js';
import { clipText, fetchTranscript, MAX_TEXT_CHARS, MAX_TOOL_INPUT_CHARS, MAX_TOOL_OUTPUT_CHARS, normalizeTranscript } from '../src/builder/transcript.js';

const now = Date.now();

section("self-building (builder)");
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
  const r5 = parseAgentReply(`Plan:\n${json({ status: 'needs_input', title: 'T', plan: 'Add:\n```ts\nconst x = 1;\n```\ndone', questions: [] })}`);
  check('parseAgentReply: code fences inside the plan string', r5.visible === 'Plan:' && r5.result?.plan === 'Add:\n```ts\nconst x = 1;\n```\ndone');
  check('parseAgentReply: crlf + empty input', parseAgentReply('x\r\n```json\r\n{"a":1}\r\n```\r\n').result?.a === 1 && parseAgentReply('').result === null);
  check('parseAgentReply: non-object json ignored', parseAgentReply('x\n```json\n[1,2]\n```').result === null);

  const plan = normalizePlanResult({ status: 'needs_input', title: ' T ', plan: 'p', questions: ['a', '', 5, ' b '] });
  check('normalizePlanResult', plan?.title === 'T' && plan.questions.join('|') === 'a|b' && normalizePlanResult({ status: 'nope' }) === null && normalizePlanResult(null) === null);
  const approvedPlan = normalizePlanResult({ status: 'approved', title: 'T', plan: 'p', questions: [] });
  check('normalizePlanResult: approved maps to needs_input, cancelled kept', approvedPlan?.status === 'needs_input' && approvedPlan.plan === 'p' && normalizePlanResult({ status: 'cancelled' })?.status === 'cancelled');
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
  const bdb = new BotDatabase(join(tempDir('bojan-builder-'), 'b.db'));
  check('builder settings defaults', !bdb.getBuilderSettings().enabled && bdb.getBuilderSettings().model === 'opencode/deepseek-v4.1-flash-free' && !bdb.getBuilderSettings().chatEnabled && bdb.getBuilderSettings().chatModel === 'opencode/mimo-v2.6-flash-free' && bdb.getBuilderSettings().chatLanguages.length === 0);
  bdb.setBuilderSettings({ enabled: true, model: ' prov/model ', chatEnabled: true, chatModel: ' p/chat ', chatLanguages: ['Slovenian', 'English'], maxParallelBuilds: 3, limitThreshold: 95, chatSteps: 0, planSteps: 250, buildSteps: 1200 });
  check('builder settings roundtrip', bdb.getBuilderSettings().enabled && bdb.getBuilderSettings().model === 'prov/model' && bdb.getBuilderSettings().chatEnabled && bdb.getBuilderSettings().chatModel === 'p/chat' && JSON.stringify(bdb.getBuilderSettings().chatLanguages) === JSON.stringify(['Slovenian', 'English']));
  bdb.setBuilderSettings({ enabled: false, model: '', chatEnabled: false, chatModel: '', chatLanguages: [], maxParallelBuilds: 99, limitThreshold: 95, chatSteps: 60, planSteps: 120, buildSteps: 300 });
  check('builder settings: empty models fall back to defaults', !bdb.getBuilderSettings().enabled && bdb.getBuilderSettings().model === 'opencode/deepseek-v4.1-flash-free' && bdb.getBuilderSettings().chatModel === 'opencode/mimo-v2.6-flash-free' && bdb.getBuilderSettings().chatLanguages.length === 0);
  check('usesGoQuota: only opencode-go/*', usesGoQuota('opencode-go/glm-5.3') && !usesGoQuota('opencode/big-pickle') && !usesGoQuota('anthropic/opencode-go/x') && !usesGoQuota('') && !usesGoQuota(null) && !usesGoQuota(undefined));
  {
    const path = join(tempDir('bojan-mig-'), 'm.db');
    const d1 = new BotDatabase(path);
    d1.setState('builder:model', 'opencode-go/glm-5.3');
    d1.setState('chat:model', 'opencode-go/glm-5.3-flash');
    d1.setState('migrated:free-models', '0');
    const d2 = new BotDatabase(path);
    check('migration: old Go defaults rewritten', d2.getBuilderSettings().model === 'opencode/deepseek-v4.1-flash-free' && d2.getBuilderSettings().chatModel === 'opencode/mimo-v2.6-flash-free');
    d2.setState('builder:model', 'opencode-go/glm-5.3');
    const d3 = new BotDatabase(path);
    check('migration: runs once', d3.getBuilderSettings().model === 'opencode-go/glm-5.3');
    const path2 = join(tempDir('bojan-mig-'), 'm2.db');
    const e1 = new BotDatabase(path2);
    e1.setState('builder:model', 'opencode-go/kimi');
    e1.setState('chat:model', 'x/custom');
    e1.setState('migrated:free-models', '0');
    const e2 = new BotDatabase(path2);
    check('migration: custom values kept', e2.getBuilderSettings().model === 'opencode-go/kimi' && e2.getBuilderSettings().chatModel === 'x/custom');
  }
  bdb.setState('chat:languages', 'not json');
  check('chat languages: invalid state means no constraint', bdb.getBuilderSettings().chatLanguages.length === 0);
  bdb.setState('chat:languages', '["ok", 7, " "]');
  check('chat languages: only valid strings survive the state roundtrip', JSON.stringify(bdb.getBuilderSettings().chatLanguages) === JSON.stringify(['ok']));
  bdb.setBuilderSettings({ enabled: false, model: '', chatEnabled: false, chatModel: '', chatLanguages: ['Slovenian', 'English'], maxParallelBuilds: 99, limitThreshold: 95, chatSteps: 5, planSteps: 5, buildSteps: 5 });
  check('no active job initially', bdb.activeBuildJobInThread('t1') === null && bdb.recentBuildJobs(G, 100).length === 0);
  check('builder settings: maxParallelBuilds default 1, roundtrip, clamped', new BotDatabase(join(tempDir('bojan-mp-'), 'm.db')).getBuilderSettings().maxParallelBuilds === 1 && bdb.getBuilderSettings().maxParallelBuilds === 5);
  check('builder settings: step limits default 60/120/300', (() => { const s = new BotDatabase(join(tempDir('bojan-st-'), 's.db')).getBuilderSettings(); return s.chatSteps === 60 && s.planSteps === 120 && s.buildSteps === 300; })());
  bdb.setBuilderSettings({ enabled: false, model: '', chatEnabled: false, chatModel: '', chatLanguages: [], maxParallelBuilds: 1, limitThreshold: 95, chatSteps: 0, planSteps: 250, buildSteps: 5000 });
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
  const mdir = tempDir('bojan-builder-model-');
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
  const cur = { enabled: false, model: 'opencode-go/glm-5.3', chatEnabled: false, chatModel: 'opencode-go/glm-5.3-flash', chatLanguages: [] as string[], maxParallelBuilds: 1, limitThreshold: 95, chatSteps: 60, planSteps: 120, buildSteps: 300 };
  check('parseBuilderForm: valid', JSON.stringify(parseBuilderForm({ enabled: '1', model: ' p/m ', chatEnabled: '1', chatModel: 'q/c' }, cur)) === JSON.stringify({ settings: { enabled: true, model: 'p/m', chatEnabled: true, chatModel: 'q/c', chatLanguages: [], maxParallelBuilds: 1, limitThreshold: 95, chatSteps: 60, planSteps: 120, buildSteps: 300 }, modelError: null }));
  check('parseBuilderForm: invalid model keeps current + error', (() => { const r = parseBuilderForm({ model: 'nomodel' }, { ...cur, enabled: true, model: 'x/y' }); return !r.settings.enabled && r.settings.model === 'x/y' && r.modelError !== null; })());
  check('parseBuilderForm: invalid chat model keeps current + error', (() => { const r = parseBuilderForm({ chatEnabled: '1', chatModel: 'bad model/x' }, { ...cur, chatModel: 'x/chat' }); return r.settings.chatEnabled && r.settings.chatModel === 'x/chat' && r.modelError !== null && r.modelError.startsWith('Chat model'); })());
  check('parseBuilderForm: empty -> defaults', (() => { const r = parseBuilderForm({ enabled: '1', model: '', chatModel: '' }, { ...cur, model: 'x/y', chatModel: 'x/z' }); return r.settings.model === 'opencode/deepseek-v4.1-flash-free' && r.settings.chatModel === 'opencode/mimo-v2.6-flash-free' && !r.settings.chatEnabled; })());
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
  check('formatUsageLine: full limits', (() => { const u = formatUsageLine(limitsAt(42, 18, 7), 95, 'UTC', now); return u.startsWith('OpenCode Go usage: 5h 42% (resets ') && u.includes('weekly 18%') && u.includes('monthly 7%') && u.includes('in 1h') && u.endsWith('requests are refused at 95%.'); })());
  check('formatUsageLine: partial limits', (() => { const u = formatUsageLine({ weekly: meter(18, now + 2 * D) }, 90, 'UTC', now); return u.includes('weekly 18%') && !u.includes('5h') && !u.includes('monthly') && u.includes('90%'); })());
  check('formatUsageLine: null/empty -> unknown', formatUsageLine(null, 95, 'UTC', now) === 'OpenCode Go usage: unknown.' && formatUsageLine({}, 95, 'UTC', now) === 'OpenCode Go usage: unknown.');
  check('formatSystemStatus: one block with usage', (() => { const s = formatSystemStatus({ limits: null, limitThreshold: 95, timeZone: 'UTC', now }); return s.startsWith('[system status] OpenCode Go usage: unknown.') && !s.includes('\n'); })());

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
  check('BUILD_COMMAND_RULE: prepended, names /build, never promises a plan', withBuildCommandRule('body').startsWith(BUILD_COMMAND_RULE) && withBuildCommandRule('body').endsWith('body') && BUILD_COMMAND_RULE.includes('/build') && BUILD_COMMAND_RULE.includes('can never start') && !BUILD_COMMAND_RULE.includes('Approve & build'));
  check('buildCommandRefusal: each refusal in order, null when allowed', buildCommandRefusal({ admin: false, enabled: true, configured: true }) === 'This command is admin-only.' && buildCommandRefusal({ admin: true, enabled: false, configured: true })!.includes('disabled') && buildCommandRefusal({ admin: true, enabled: true, configured: false })!.includes('not configured') && buildCommandRefusal({ admin: true, enabled: true, configured: true, limitDenial: 'limit reached' }) === 'limit reached' && buildCommandRefusal({ admin: true, enabled: true, configured: true, request: '  ' }) !== null && buildCommandRefusal({ admin: true, enabled: true, configured: true, limitDenial: null, request: 'x' }) === null);
  check('buildSlotRefusal + buildAnnouncement', buildSlotRefusal(true).includes('in progress') && buildSlotRefusal(false).includes('being set up') && buildAnnouncement('Ana', ' add x ') === '**Feature request** from Ana: add x' && buildAnnouncement('Ana', 'q'.repeat(3000)).length <= 2000);
  const sl = sinceLastBotMessage([{ authorId: 'u1', text: 'a' }, { authorId: 'bot', text: 'b' }, { authorId: 'u2', text: 'c' }, { authorId: 'u1', text: 'd' }], 'bot');
  check('sinceLastBotMessage: keeps only messages after the bot\'s last one', sl.map((m) => m.text).join('') === 'cd');
  check('sinceLastBotMessage: bot never spoke -> all; bot last -> none; empty -> empty', sinceLastBotMessage([{ authorId: 'u1', text: 'a' }, { authorId: 'u2', text: 'b' }], 'bot').length === 2 && sinceLastBotMessage([{ authorId: 'u1', text: 'a' }, { authorId: 'bot', text: 'b' }], 'bot').length === 0 && sinceLastBotMessage([], 'bot').length === 0);
  const tc = formatThreadContext(['Ann (1): hi', '  ', 'Bob (2): ship it?']);
  check('formatThreadContext: header + lines, empty -> empty', tc === 'Other messages in the thread since your last reply (context, not addressed to you):\nAnn (1): hi\nBob (2): ship it?' && formatThreadContext([]) === '' && formatThreadContext(['  ']) === '');
  check('formatThreadContext: keeps newest lines within limits', formatThreadContext(Array.from({ length: 40 }, (_, i) => `L${i}`), { maxLines: 3 }).endsWith('L37\nL38\nL39') && !formatThreadContext(Array.from({ length: 40 }, (_, i) => `L${i}`), { maxLines: 3 }).includes('L36'));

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
section("build queue, resume, conflict fix (pure)");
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
    check('follow-up prompt', p.startsWith('CTX:\nBob: hi\n\n') && p.includes(`${FOLLOW_UP_HEADER}\nTim: a\nTim: b`) && followUpPrompt(['x']) === `${FOLLOW_UP_HEADER}\nx`);
    check('shouldHoldPlanReply', !shouldHoldPlanReply({ pendingFollowUps: 0, error: false, planStatus: 'needs_input' }) && !shouldHoldPlanReply({ pendingFollowUps: 1, error: true, planStatus: null }) && !shouldHoldPlanReply({ pendingFollowUps: 1, error: false, planStatus: 'cancelled' }) && shouldHoldPlanReply({ pendingFollowUps: 1, error: false, planStatus: 'needs_input' }) && shouldHoldPlanReply({ pendingFollowUps: 2, error: false, planStatus: 'approved' }) && shouldHoldPlanReply({ pendingFollowUps: 1, error: false, planStatus: null }));
  }
  check('transient agent errors', isTransientAgentError('aborted: Step interrupted') && isTransientAgentError('APIError: 503 Service Unavailable') && isTransientAgentError('The model run ended with an error.') && isTransientAgentError('fetch failed') && isTransientAgentError('overloaded_error: Overloaded'));
  check('permanent agent errors', !isTransientAgentError(null) && !isTransientAgentError('ProviderAuthError: invalid api key') && !isTransientAgentError('ContextOverflowError: prompt is too long') && !isTransientAgentError('MessageOutputLengthError: output length exceeded') && !isTransientAgentError('something odd'));
  check('resume / conflict prompts', BUILD_RESUME_PROMPT.includes('gh pr view') && BUILD_RESUME_PROMPT.includes('json block') && conflictFixPrompt('https://github.com/a/b/pull/1').includes('git merge origin/main') && conflictFixPrompt('https://github.com/a/b/pull/1').includes('no force push') && conflictFixPrompt('https://github.com/a/b/pull/1').includes('https://github.com/a/b/pull/1'));
  const ca = (o: Partial<Parameters<typeof conflictAction>[0]>) => conflictAction({ conflict: 'conflict', fixAttempts: 0, notified: false, slotFree: true, sinceUpdateMs: 10 * CONFLICT_SETTLE_MS, ...o });
  check('conflictAction: fix when slot free, wait otherwise, unknown/ok do nothing', ca({}) === 'fix' && ca({ slotFree: false }) === 'wait' && ca({ conflict: 'unknown' }) === 'none' && ca({ conflict: 'ok' }) === 'none');
  check('conflictAction: after the attempt notify once (after settling), never a second fix', ca({ fixAttempts: 1 }) === 'notify' && ca({ fixAttempts: 1, notified: true }) === 'none' && ca({ fixAttempts: 1, sinceUpdateMs: 1000 }) === 'none' && ca({ fixAttempts: 1, slotFree: false }) === 'notify');

  {
    const cia = (o: Partial<Parameters<typeof ciAction>[0]>) => ciAction({ ci: 'failure', mergeability: 'ok', ciFixAttempts: 0, slotFree: true, notifiedForSha: false, sinceUpdateMs: 10 * CONFLICT_SETTLE_MS, ...o });
    check('ciAction: pending waits, missing waits while young', cia({ ci: 'pending' }) === 'none' && cia({ ci: 'missing', sinceUpdateMs: MISSING_CI_MS - 1 }) === 'none');
    check('ciAction: missing for 30+ min notifies once per sha, keeps waiting otherwise', cia({ ci: 'missing', sinceUpdateMs: MISSING_CI_MS }) === 'missingNotify' && cia({ ci: 'missing', sinceUpdateMs: MISSING_CI_MS, notifiedForSha: true }) === 'none' && cia({ ci: 'missing', sinceUpdateMs: MISSING_CI_MS, ciFixAttempts: 1, slotFree: false }) === 'missingNotify');
    check('ciAction: success merges only when mergeable', cia({ ci: 'success' }) === 'merge' && cia({ ci: 'success', mergeability: 'unknown' }) === 'none' && cia({ ci: 'success', mergeability: 'conflict' }) === 'none');
    check('ciAction: failure -> one fix (or wait for a slot)', cia({}) === 'fix' && cia({ slotFree: false }) === 'wait');
    check('ciAction: after the fix notify once per sha, after settling', cia({ ciFixAttempts: 1 }) === 'notify' && cia({ ciFixAttempts: 1, notifiedForSha: true }) === 'none' && cia({ ciFixAttempts: 1, sinceUpdateMs: 1000 }) === 'none' && cia({ ciFixAttempts: 1, slotFree: false }) === 'notify');
    const ciPrompt = ciFixPrompt('https://github.com/a/b/pull/1', 'bot/7');
    check('ci fix prompt', ciPrompt.includes('gh run list --branch bot/7') && ciPrompt.includes('gh run view <id> --log-failed') && ciPrompt.includes('npm test') && ciPrompt.includes('no force push') && ciPrompt.includes('https://github.com/a/b/pull/1') && fixPrompt('ci', 'u', 'bot/7') === ciFixPrompt('u', 'bot/7') && fixPrompt('conflict', 'u', 'bot/7') === conflictFixPrompt('u') && !conflictFixPrompt('u').includes('Auto-merge') && !BUILD_RESUME_PROMPT.includes('auto-merge'));
    check('ci / merge cards render', [buildCiFixCard('T'), buildCiFixedCard({ title: 'T', prUrl: 'https://github.com/a/b/pull/1' }), buildCiManualCard({ title: 'T', prUrl: 'https://github.com/a/b/pull/1', reason: 'x' }), buildMergeFailedCard({ title: 'T', prUrl: 'https://github.com/a/b/pull/1', message: 'Base branch was modified' })].every((m) => m.components.length === 1));
    check('ci notes', formatBuildNote({ jobId: 4, title: 'T', event: 'ci_failed', prUrl: 'u', reason: 'a\nb' }).includes('still failing') && formatBuildNote({ jobId: 4, title: 'T', event: 'merge_failed', prUrl: 'u', reason: 'nope' }).includes('refused to merge') && formatBuildNote({ jobId: 4, title: null, event: 'ci_fix_started' }).includes('trying to fix'));
  }
  {
    check('parseRepoUrl: https / .git / ssh / scp forms', JSON.stringify(parseRepoUrl('https://github.com/timrekelj/bojan.git')) === '{"owner":"timrekelj","repo":"bojan"}' && parseRepoUrl('https://github.com/o/r')?.repo === 'r' && parseRepoUrl('https://github.com/o/r/')?.repo === 'r' && parseRepoUrl('git@github.com:o/my.repo.git')?.repo === 'my.repo' && parseRepoUrl('ssh://git@github.com/o/r.git')?.owner === 'o' && parseRepoUrl('https://x-access-token:abc@github.com/o/r.git')?.repo === 'r');
    check('parseRepoUrl: rejects other hosts and junk', parseRepoUrl('https://gitlab.com/o/r.git') === null && parseRepoUrl('') === null && parseRepoUrl('o/r') === null && parseRepoUrl('https://github.com/o') === null);
    const run = (status: string, conclusion: string | null, started: string, id = 1) => ({ id, status, conclusion, started_at: started });
    check('ciStateFromCheckRuns: none / pending / success / failure', ciStateFromCheckRuns({ check_runs: [] }) === 'missing' && ciStateFromCheckRuns(null) === 'missing' && ciStateFromCheckRuns({ check_runs: [run('in_progress', null, '2026-01-01T00:00:00Z')] }) === 'pending' && ciStateFromCheckRuns({ check_runs: [run('queued', null, '2026-01-01T00:00:00Z')] }) === 'pending' && ciStateFromCheckRuns({ check_runs: [run('completed', 'success', '2026-01-01T00:00:00Z')] }) === 'success' && ciStateFromCheckRuns({ check_runs: [run('completed', 'failure', '2026-01-01T00:00:00Z')] }) === 'failure');
    check('ciStateFromCheckRuns: cancelled / stale / skipped / neutral are pending (only success passes)', ['cancelled', 'stale', 'skipped', 'neutral'].every((c) => ciStateFromCheckRuns({ check_runs: [run('completed', c, '2026-01-01T00:00:00Z')] }) === 'pending'));
    check('ciStateFromCheckRuns: timed_out / action_required fail', ['timed_out', 'action_required'].every((c) => ciStateFromCheckRuns({ check_runs: [run('completed', c, '2026-01-01T00:00:00Z')] }) === 'failure'));
    check('ciStateFromCheckRuns: newest run wins (re-run after failure, new failure after success)', ciStateFromCheckRuns({ check_runs: [run('completed', 'failure', '2026-01-01T00:00:00Z', 1), run('completed', 'success', '2026-01-01T00:05:00Z', 2)] }) === 'success' && ciStateFromCheckRuns({ check_runs: [run('completed', 'success', '2026-01-01T00:00:00Z', 1), run('in_progress', null, '2026-01-01T00:05:00Z', 2)] }) === 'pending' && ciStateFromCheckRuns({ check_runs: [run('completed', 'success', '2026-01-01T00:00:00Z', 5), run('completed', 'failure', '2026-01-01T00:00:00Z', 6)] }) === 'failure');
    const prJson = { number: 12, html_url: 'https://github.com/o/r/pull/12', title: 'Add x', state: 'open', mergeable: true, mergeable_state: 'clean', head: { sha: 'abc123' } };
    const ghp = ghPrFromJson(prJson);
    check('ghPrFromJson: fields, state, mergeability', ghp?.number === 12 && ghp.headSha === 'abc123' && ghp.state === 'open' && ghp.mergeability === 'ok' && ghp.title === 'Add x' && ghPrFromJson({ ...prJson, mergeable_state: 'dirty' })?.mergeability === 'conflict' && ghPrFromJson({ ...prJson, merged: true, state: 'closed' })?.state === 'merged' && ghPrFromJson({ ...prJson, mergeable: null })?.mergeability === 'unknown' && ghPrFromJson({ title: 'x' }) === null);
    check('newestPr: highest number wins, junk tolerated', newestPr([prJson, { ...prJson, number: 30, html_url: 'https://github.com/o/r/pull/30' }, { nope: 1 }])?.number === 30 && newestPr([]) === null && newestPr(null) === null);
    check('isRateLimited: 429, 403 with limit/message, not plain 403', isRateLimited(429, null, '') && isRateLimited(403, '0', '') && isRateLimited(403, null, 'API rate limit exceeded') && !isRateLimited(403, '4000', 'Resource not accessible') && !isRateLimited(404, '0', ''));
    check('mergeBody: squash pinned to the head sha with the PR number in the title', JSON.stringify(mergeBody({ number: 9, title: ' Add x ', headSha: 'abc' })) === '{"merge_method":"squash","sha":"abc","commit_title":"Add x (#9)"}' && mergeBody({ number: 9, title: '', headSha: 'a' }).commit_title === 'Pull request #9 (#9)');
    const opened = { status: 'pr_opened', prUrl: 'https://github.com/o/r/pull/1', summary: 'did it' } as const;
    check('resolveBuildPr: agent result without a branch PR is trusted', JSON.stringify(resolveBuildPr(null, opened, 'v')) === '{"prUrl":"https://github.com/o/r/pull/1","summary":"did it","adopted":false}' && resolveBuildPr(null, null, 'v') === null && resolveBuildPr(null, { status: 'failed', reason: 'x' }, 'v') === null);
    check('resolveBuildPr: an open branch PR is adopted when the agent failed, said nothing or named another PR', resolveBuildPr('https://github.com/o/r/pull/2', null, ' visible ')?.adopted === true && resolveBuildPr('https://github.com/o/r/pull/2', null, ' visible ')?.summary === 'visible' && resolveBuildPr('https://github.com/o/r/pull/2', { status: 'failed', reason: 'x' }, 'v')?.prUrl === 'https://github.com/o/r/pull/2' && resolveBuildPr('https://github.com/o/r/pull/2', opened, 'v')?.prUrl === 'https://github.com/o/r/pull/2' && resolveBuildPr('https://github.com/o/r/pull/2', opened, 'v')?.adopted === true && resolveBuildPr('https://github.com/o/r/pull/1', opened, 'v')?.adopted === false);
    const day = 24 * 3600_000;
    check('adoptable: failed + branch + approved within 7 days', adoptable({ status: 'failed', branch: 'bot/1', approvedAt: 1000 }, 1000 + 6 * day) && !adoptable({ status: 'failed', branch: 'bot/1', approvedAt: 1000 }, 1000 + 8 * day) && !adoptable({ status: 'failed', branch: null, approvedAt: 1000 }, 2000) && !adoptable({ status: 'failed', branch: 'b', approvedAt: null }, 2000) && !adoptable({ status: 'pr_open', branch: 'b', approvedAt: 1000 }, 2000));
  }

  const nt = (event: Parameters<typeof formatBuildNote>[0]['event'], extra: object = {}) => formatBuildNote({ jobId: 4, title: 'T', event, ...extra });
  check('formatBuildNote: queued / resumed', nt('queued', { position: 2, plan: '- x' }) === '[build update] job #4 "T": plan approved, queued for a build slot (#2 in line). Plan:\n- x' && nt('resumed').includes('restarted') && nt('resumed').includes('resuming'));
  check('formatBuildNote: conflict started / fixed / failed', nt('conflict_fix_started', { prUrl: 'u' }).includes('merge conflicts with main; trying to fix') && nt('conflict_fixed', { prUrl: 'u' }) === '[build update] job #4 "T": merge conflicts fixed. u' && nt('conflict_failed', { prUrl: 'u', reason: 'bad\nmerge' }).includes('needs a manual merge. u bad merge'));

  check('planChanged: first plan, whitespace-only diff, real diff, empty next', planChanged(null, 'a') && !planChanged('- a\n- b', '-  a   - b\n') && planChanged('- a', '- a\n- c') && !planChanged('- a', '  ') && planChanged(null, ''));

  // Several planning jobs run in parallel (different threads); one non-terminal job per thread.
  const pdb = new BotDatabase(join(tempDir('bojan-par-'), 'p.db'));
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
  const qdir = tempDir('bojan-queue-old-');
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
  const odir = tempDir('bojan-builder-old-');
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
section("session transcript page + cache percent");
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
  check('sessionParts: timing line rendered and escaped, idle shown from 5 s', timingHtml.includes('waited 48.2 s for first token · total 1 min 10 s · tools 5.5 s · retry: attempt 2: rate: slow &lt;down&gt;') && !timingHtml.includes('slow <down>') && timingHtml.includes('idle 10.0 s before this step') && !timingHtml.includes('idle 1.0 s'));
  check('requestsParts: rows open their session (data-href + title link), no Session/Plan link text', requestsHtml.includes('<tr data-href="/dashboard/sessions/ses_job7">') && requestsHtml.includes('<tr data-href="/dashboard/sessions/ses_chat9">') && requestsHtml.includes('class="req-t row-link" href="/dashboard/sessions/ses_job7"') && requestsHtml.includes('class="row-link" href="/dashboard/sessions/ses_chat9"') && !requestsHtml.includes('>Session<') && !requestsHtml.includes('>Plan<') && requestsHtml.includes('>Thread</a>') && requestsHtml.includes('>PR</a>'));
  check('requestsParts: tokens cell and KPI use cache %', requestsHtml.includes('<td data-label="Tokens">100 / 20 / 5 / 75%</td>') && requestsHtml.includes('Cache hits') && !requestsHtml.includes('Cached tokens'));
  const ownerDb = new BotDatabase(join(tempDir('bojan-owner-'), 'owner.db'));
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
}

{
  const repo = { owner: 'TimRekelj', repo: 'Bojan' };
  const raw = { number: 12, html_url: 'https://github.com/timrekelj/bojan/pull/12', title: 'T', state: 'open', head: { sha: 'abc', ref: 'bot/12' }, base: { repo: { full_name: 'timrekelj/bojan' } } };
  const gp = ghPrFromJson(raw)!;
  check('ghPrFromJson: headRef and repoFullName', gp.headRef === 'bot/12' && gp.repoFullName === 'timrekelj/bojan' && ghPrFromJson({ ...raw, head: null, base: null })!.headRef === '');
  check('prBelongsToJob: same branch + repo (case-insensitive)', prBelongsToJob(gp, { branch: 'bot/12' }, repo));
  check('prBelongsToJob: other branch, other repo, no branch, unknown fields', !prBelongsToJob(gp, { branch: 'bot/13' }, repo) && !prBelongsToJob({ ...gp, repoFullName: 'evil/bojan' }, { branch: 'bot/12' }, repo) && !prBelongsToJob(gp, { branch: null }, repo) && !prBelongsToJob({ ...gp, headRef: '', repoFullName: '' }, { branch: 'bot/12' }, repo));
  check('prUrlInRepo', prUrlInRepo('https://github.com/timrekelj/bojan/pull/3', repo) && !prUrlInRepo('https://github.com/other/bojan/pull/3', repo) && !prUrlInRepo('junk', repo));
  const built = { status: 'pr_opened' as const, prUrl: 'https://github.com/other/repo/pull/3', summary: 's' };
  check('resolveBuildPr: agent URL outside the repo is rejected (no branch PR -> null)', resolveBuildPr(null, built, '', repo) === null && resolveBuildPr(null, built, '')?.prUrl === built.prUrl && resolveBuildPr('https://github.com/timrekelj/bojan/pull/12', built, '', repo)?.prUrl === 'https://github.com/timrekelj/bojan/pull/12');
  check('ci_missing / pr_mismatch notes and cards', formatBuildNote({ jobId: 1, title: null, event: 'ci_missing' }).includes('no CI run') && formatBuildNote({ jobId: 1, title: null, event: 'pr_mismatch' }).includes('does not belong') && buildCiMissingCard({ title: 'T', prUrl: 'u' }).components.length === 1 && buildPrMismatchCard({ title: 'T', prUrl: 'u' }).components.length === 1);
}

runChecks("self-building builder");
