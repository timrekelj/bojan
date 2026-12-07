// Pure scheduling helpers for the build queue, restart recovery and PR conflict fixes.
import { normalizeBuildResult, normalizePlanResult, parseAgentReply, type PlanStatus } from './parse.js';

/**
 * `approved` only counts when a plan card was already posted and the turn was triggered by a user
 * message sent after it; otherwise it is downgraded to `needs_input`. Other statuses pass through.
 */
export function guardPlanStatus(input: { status: PlanStatus; planPostedAt: number | null; latestUserMessageAt: number | null }): PlanStatus {
  if (input.status !== 'approved') return input.status;
  if (input.planPostedAt !== null && input.latestUserMessageAt !== null && input.latestUserMessageAt > input.planPostedAt) return 'approved';
  return 'needs_input';
}

function normalizePlanText(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

/** True when `next` differs from the previously posted plan (whitespace-insensitive). An empty next plan counts as unchanged when a plan exists. */
export function planChanged(prev: string | null, next: string): boolean {
  const n = normalizePlanText(next);
  if (prev === null) return true;
  if (n === '') return false;
  return normalizePlanText(prev) !== n;
}

/** Jobs an admin may cancel from the dashboard: those that have not produced a PR yet. */
export function canCancel(status: string): boolean {
  return status === 'planning' || status === 'awaiting_input' || status === 'queued' || status === 'building';
}

/**
 * What the dashboard Retry button does for a job: `build` (approved plan exists: queue the build again),
 * `plan` (a planner session exists but the plan was never approved: re-prompt the planner), or `none`
 * (only failed jobs can be retried).
 */
export function retryAction(job: { status: string; approvedAt: number | null; lastPlan: string | null; sessionId: string | null }): 'build' | 'plan' | 'none' {
  if (job.status !== 'failed') return 'none';
  if (job.approvedAt !== null && (job.lastPlan ?? '').trim() !== '') return 'build';
  if (job.sessionId) return 'plan';
  return 'none';
}

export const MAX_RESUMES = 2;
/** After a conflict fix, GitHub may keep reporting the stale state for a while. */
export const CONFLICT_SETTLE_MS = 3 * 60_000;

export interface QueuedLike {
  id: number;
  approvedAt: number | null;
  createdAt: number;
}

/** FIFO order: approval time, then id. */
export function sortQueue<T extends QueuedLike>(jobs: readonly T[]): T[] {
  return [...jobs].sort((a, b) => (a.approvedAt ?? a.createdAt) - (b.approvedAt ?? b.createdAt) || a.id - b.id);
}

/** 1-based position in the queue; 0 when the job is not queued. */
export function queuePosition(queued: readonly QueuedLike[], jobId: number): number {
  const i = sortQueue(queued).findIndex((j) => j.id === jobId);
  return i + 1;
}

/** Number of build slots still free. */
export function freeSlots(building: number, max: number): number {
  return Math.max(0, max - building);
}

/** Channel a job's reaction target lives in: the thread's starter message (id === thread id) is in the parent channel. */
export function reactionChannelFor(messageId: string, threadId: string, parentChannelId: string): string {
  return messageId === threadId ? parentChannelId : threadId;
}

/** Bot activity text for the jobs currently building; null when nothing is building. */
export function buildingActivity(titles: readonly (string | null)[]): string | null {
  if (titles.length === 0) return null;
  if (titles.length > 1) return `Building ${titles.length} features`;
  const title = (titles[0] ?? '').trim();
  const text = `Building ${title || 'a feature'}`;
  return text.length > 120 ? `${text.slice(0, 119)}…` : text;
}

/** The queued jobs (FIFO) that may start now. */
export function pickJobsToStart<T extends QueuedLike>(queued: readonly T[], building: number, max: number): T[] {
  return sortQueue(queued).slice(0, freeSlots(building, max));
}

export interface ReplyLike {
  text: string;
  finish: string | null;
  error: string | null;
}

export type RecoveryDecision = { action: 'handle' } | { action: 'resume' } | { action: 'fail'; reason: string };

/**
 * After a restart, decide what to do with a session's latest reply: handle it, re-prompt the agent
 * (it was interrupted or never finished properly), or give up once the resume budget is used.
 * `lastIsAssistant` is false when the newest message in the session is not an assistant message
 * (a prompt that was never answered), so the reply we see is stale.
 */
export function decideRecovery(opts: { kind: 'plan' | 'build'; reply: ReplyLike; lastIsAssistant: boolean; resumeCount: number; maxResumes?: number }): RecoveryDecision {
  const { kind, reply, lastIsAssistant, resumeCount, maxResumes = MAX_RESUMES } = opts;
  const { visible, result } = parseAgentReply(reply.text);
  const valid = kind === 'build' ? normalizeBuildResult(result) !== null : normalizePlanResult(result) !== null;
  const interrupted = reply.error !== null || !lastIsAssistant || reply.finish === 'tool-calls';
  // A planner that finished cleanly with plain text (no json) is handled as usual: the thread continues.
  const planText = kind === 'plan' && visible.length > 0 && !interrupted;
  if (!interrupted && (valid || planText)) return { action: 'handle' };
  if (resumeCount < maxResumes) return { action: 'resume' };
  const why = reply.error ? `last error: ${reply.error}` : valid && !lastIsAssistant ? 'it never answered the last prompt' : 'it never reported a valid result';
  return { action: 'fail', reason: `The agent was interrupted by restarts and did not finish after ${maxResumes} resume attempts (${why}).` };
}

export const BUILD_RESUME_PROMPT =
  'Your previous run was interrupted by a restart. Inspect the worktree (git status, git log, whether the branch is pushed and a PR exists via `gh pr view`) ' +
  'and continue from where you left off (never open a second PR for the branch, never merge: the bot merges after CI passes), then finish with the required json block.';

export const PLAN_RESUME_PROMPT = 'The bot restarted before you finished your last reply. Re-read the latest message above, continue, and finish with the required json block.';

/** Re-prompts of the same session after a transient agent error (aborted step, overload, dropped connection). */
export const MAX_ERROR_RETRIES = 2;

export const BUILD_ERROR_RETRY_PROMPT =
  'Your previous run was interrupted by an error. Inspect the worktree (git status, git log, whether the branch is pushed and a PR exists via `gh pr view`) ' +
  'and continue from where you left off (never open a second PR for the branch, never merge: the bot merges after CI passes), then finish with the required json block.';

export const PLAN_ERROR_RETRY_PROMPT = 'Your last reply was interrupted by an error. Re-read the latest message above, continue, and finish with the required json block.';

const PERMANENT_ERROR = /auth|credential|api[ _-]?key|unauthori[sz]ed|forbidden|\b40[13]\b|context|token limit|too many tokens|prompt is too long|output.?length|max.?output/i;
const TRANSIENT_ERROR = /abort|interrupt|overload|rate.?limit|too many requests|\b429\b|\b(?:500|502|503|504|529)\b|timeout|timed out|econnreset|socket hang up|fetch failed|network/i;

/** True when an agent error is worth re-prompting for: interruptions, overload, dropped connections. Auth, context and output-length errors are permanent. */
export function isTransientAgentError(error: string | null): boolean {
  if (!error) return false;
  if (error === 'The model run ended with an error.') return true;
  if (PERMANENT_ERROR.test(error)) return false;
  return TRANSIENT_ERROR.test(error);
}

export const FOLLOW_UP_HEADER =
  'Messages sent while you were writing your last reply (your last reply was not shown to them; they can not approve the plan). Revise your plan to account for them and reply with the full plan:';

/** True when a finished planner turn's reply is stale (follow-ups arrived meanwhile) and should not be posted. Errors and cancellations still go through. */
export function shouldHoldPlanReply(input: { pendingFollowUps: number; error: boolean; planStatus: string | null }): boolean {
  return input.pendingFollowUps > 0 && !input.error && input.planStatus !== 'cancelled';
}

/** Planner thread message with explicit author attribution, so a display name is never read as part of the request. */
export function formatPlannerMessage(authorName: string, text: string): string {
  return `Message from Discord user "${authorName.replace(/"/g, "'")}": ${text}`;
}

/** Prompt for the planner turn that runs after directed messages arrived during the previous turn. */
export function followUpPrompt(followUps: readonly string[], context: readonly string[] = [], contextHeader = ''): string {
  return [
    ...(context.length > 0 ? [`${contextHeader}\n${context.join('\n')}`] : []),
    `${FOLLOW_UP_HEADER}\n${followUps.join('\n')}`,
  ].join('\n\n');
}

/** First message of the fresh build session: the original request and the approved plan (nothing else is carried over from planning). */
export function buildPrompt(input: { request: string; title: string | null; plan: string }): string {
  const title = input.title?.trim();
  return [
    'The requester approved the plan below. Implement it now, following your instructions.',
    `Original request from Discord:\n${input.request.trim()}`,
    ...(title ? [`Title: ${title}`] : []),
    `Approved plan:\n${input.plan.trim()}`,
  ].join('\n\n');
}

export function conflictFixPrompt(prUrl: string): string {
  return (
    `Your PR ${prUrl} has merge conflicts with main. Run \`git fetch origin && git merge origin/main\`, resolve conflicts keeping both sides' intent, ` +
    'run `npm run build` and `npm run smoke`, commit the merge and `git push` (no force push). The bot merges the PR once CI passes. ' +
    'Finish with the required json block (pr_opened with the same PR url, or failed).'
  );
}

export function ciFixPrompt(prUrl: string, branch: string | null): string {
  const b = branch ?? 'your branch';
  return (
    `The CI check \`build\` failed on your PR ${prUrl}. Inspect the failure with \`gh run list --branch ${b}\` and \`gh run view <id> --log-failed\`, ` +
    `fix it on the same branch (${b}), run \`npm run build\` and \`npm run smoke\`, commit and \`git push\` (no force push). ` +
    'Reuse the existing PR (do not open a new one); the bot merges it once CI passes. ' +
    'Finish with the required json block (pr_opened with the same PR url, or failed).'
  );
}

export type FixReason = 'conflict' | 'ci';

/** Prompt for the one automatic fix attempt of the given reason. */
export function fixPrompt(reason: FixReason, prUrl: string, branch: string | null): string {
  return reason === 'ci' ? ciFixPrompt(prUrl, branch) : conflictFixPrompt(prUrl);
}

export type CiAction = 'none' | 'merge' | 'fix' | 'wait' | 'notify';

/**
 * What to do about an open, non-conflicted PR given the CI state of its head commit. `merge`: CI passed and GitHub
 * considers it mergeable; `fix`: CI failed and the one automatic fix is still unused; `wait`: wants to fix but no
 * build slot is free; `notify`: the fix was used and CI still fails on this sha (post once per sha, after settling).
 */
export function ciAction(opts: { ci: 'pending' | 'success' | 'failure' | 'missing'; mergeability: 'conflict' | 'unknown' | 'ok'; ciFixAttempts: number; slotFree: boolean; notifiedForSha: boolean; sinceUpdateMs: number }): CiAction {
  if (opts.ci === 'success') return opts.mergeability === 'ok' ? 'merge' : 'none';
  if (opts.ci !== 'failure') return 'none';
  if (opts.ciFixAttempts === 0) return opts.slotFree ? 'fix' : 'wait';
  // Right after a fix GitHub may still report the old head commit: give it time to settle before giving up.
  return opts.notifiedForSha || opts.sinceUpdateMs < CONFLICT_SETTLE_MS ? 'none' : 'notify';
}

export type ConflictAction = 'none' | 'fix' | 'wait' | 'notify';

/**
 * What to do about an open PR. `fix`: start the one automatic fix; `wait`: want to fix but no build
 * slot is free; `notify`: the fix was already tried and the PR is still conflicted (post once).
 */
export function conflictAction(opts: { conflict: 'conflict' | 'unknown' | 'ok'; fixAttempts: number; notified: boolean; slotFree: boolean; sinceUpdateMs: number }): ConflictAction {
  if (opts.conflict !== 'conflict') return 'none';
  if (opts.fixAttempts === 0) return opts.slotFree ? 'fix' : 'wait';
  if (opts.notified || opts.sinceUpdateMs < CONFLICT_SETTLE_MS) return 'none';
  return 'notify';
}
