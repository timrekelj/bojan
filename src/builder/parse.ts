import type { TokenUsage } from './pricing.js';
// Pure helpers for the self-building feature: agent reply parsing, naming and formatting.

export interface ParsedReply {
  /** Text before the final json block, trimmed. */
  visible: string;
  /** The parsed json object, or null when absent / invalid. */
  result: Record<string, unknown> | null;
}

/**
 * Split an agent reply into the human text and the trailing ```json block.
 * Tolerant of trailing whitespace, a missing block and invalid JSON (result = null).
 */
export function parseAgentReply(text: string): ParsedReply {
  const src = text ?? '';
  const openRe = /```json[^\S\r\n]*\r?\n/gi;
  const opens: { index: number; body: number }[] = [];
  for (let m = openRe.exec(src); m; m = openRe.exec(src)) opens.push({ index: m.index, body: m.index + m[0].length });
  const closed = opens.filter((o) => src.indexOf('```', o.body) !== -1);
  if (closed.length === 0) return { visible: src.trim(), result: null };
  // A plan may itself contain ``` fences (inside a JSON string), so the first closing fence is not
  // necessarily the block's end: try each closing fence, and earlier openings if the last one fails.
  for (let i = closed.length - 1; i >= 0; i--) {
    const open = closed[i]!;
    for (let end = src.indexOf('```', open.body); end !== -1; end = src.indexOf('```', end + 3)) {
      const parsed = tryParseObject(src.slice(open.body, end));
      if (parsed) return { visible: src.slice(0, open.index).trim(), result: parsed };
    }
  }
  return { visible: src.slice(0, closed[closed.length - 1]!.index).trim(), result: null };
}

function tryParseObject(raw: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(raw.trim());
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
  } catch {
    // invalid JSON
  }
  return null;
}

export type PlanStatus = 'needs_input' | 'cancelled';

export interface PlanResult {
  status: PlanStatus;
  title: string;
  plan: string;
  questions: string[];
}

const PLAN_STATUSES: readonly string[] = ['needs_input', 'approved', 'cancelled'];

function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

/** Validate and normalize a feature-plan result; null when it has no valid status. A legacy `approved` becomes `needs_input`: only the plan card's button approves. */
export function normalizePlanResult(raw: Record<string, unknown> | null): PlanResult | null {
  if (!raw) return null;
  const status = str(raw.status);
  if (!PLAN_STATUSES.includes(status)) return null;
  const questions = Array.isArray(raw.questions) ? raw.questions.map(str).filter((q) => q.length > 0) : [];
  return { status: status === 'cancelled' ? 'cancelled' : 'needs_input', title: str(raw.title).slice(0, 200), plan: str(raw.plan), questions };
}

export type BuildResult = { status: 'pr_opened'; prUrl: string; summary: string } | { status: 'failed'; reason: string };

/** Validate and normalize a feature-build result; null when it matches neither shape. */
export function normalizeBuildResult(raw: Record<string, unknown> | null): BuildResult | null {
  if (!raw) return null;
  const status = str(raw.status);
  if (status === 'pr_opened') {
    const prUrl = str(raw.pr_url);
    if (!parsePrUrl(prUrl)) return null;
    return { status: 'pr_opened', prUrl, summary: str(raw.summary) };
  }
  if (status === 'failed') return { status: 'failed', reason: str(raw.reason) || 'No reason given.' };
  return null;
}

export function branchName(jobId: number): string {
  return `bot/${jobId}`;
}

export function worktreeDirFor(jobId: number): string {
  return `/workspace/jobs/${jobId}`;
}

export interface PrRef {
  owner: string;
  repo: string;
  number: number;
}

export function parsePrUrl(url: string): PrRef | null {
  const m = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/pull\/(\d+)(?:[/?#].*)?$/.exec((url ?? '').trim());
  if (!m) return null;
  return { owner: m[1]!, repo: m[2]!, number: Number(m[3]) };
}

export interface RepoRef {
  owner: string;
  repo: string;
}

/** `owner/repo` from an https, ssh or scp-style GitHub remote URL (`https://github.com/o/r.git`, `git@github.com:o/r.git`); null otherwise. */
export function parseRepoUrl(url: string): RepoRef | null {
  const m = /^(?:https?:\/\/(?:[^@/\s]+@)?github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/.exec((url ?? '').trim());
  return m ? { owner: m[1]!, repo: m[2]! } : null;
}

/** True when the PR url points into the given repository (case-insensitive). */
export function prUrlInRepo(prUrl: string, repo: RepoRef): boolean {
  const ref = parsePrUrl(prUrl);
  return ref !== null && ref.owner.toLowerCase() === repo.owner.toLowerCase() && ref.repo.toLowerCase() === repo.repo.toLowerCase();
}

/**
 * Which PR a finished build run belongs to. `branchPrUrl` is the OPEN PR GitHub has for the job's branch
 * (null when there is none or it could not be looked up). A PR on the branch always wins over what the agent
 * said (it may have crashed, failed or reported another URL after opening it); without one, only a valid
 * `pr_opened` result counts, and only when it points into `repo` (when given). null = the run produced no PR.
 */
export function resolveBuildPr(branchPrUrl: string | null, build: BuildResult | null, visible: string, repo?: RepoRef): { prUrl: string; summary: string; adopted: boolean } | null {
  if (branchPrUrl) {
    const agreed = build?.status === 'pr_opened' && build.prUrl === branchPrUrl;
    const summary = build?.status === 'pr_opened' ? build.summary : visible.trim();
    return { prUrl: branchPrUrl, summary, adopted: !agreed };
  }
  if (build?.status === 'pr_opened' && (!repo || prUrlInRepo(build.prUrl, repo))) return { prUrl: build.prUrl, summary: build.summary, adopted: false };
  return null;
}

/** True for a job that failed recently enough (7 days after approval) that an orphaned PR is worth looking for. */
export function adoptable(job: { status: string; branch: string | null; approvedAt: number | null }, now: number, maxAgeMs = 7 * 24 * 3600_000): boolean {
  return job.status === 'failed' && job.branch !== null && job.approvedAt !== null && now - job.approvedAt <= maxAgeMs;
}

export interface ModelRef {
  providerID: string;
  id: string;
}

/** "opencode-go/glm-5.3" → { providerID: "opencode-go", id: "glm-5.3" }. The model id may itself contain slashes. */
export function parseModelRef(ref: string): ModelRef | null {
  const s = (ref ?? '').trim();
  const i = s.indexOf('/');
  if (i <= 0 || i === s.length - 1) return null;
  return { providerID: s.slice(0, i), id: s.slice(i + 1) };
}

/** Strip the bot mention(s) from a message and tidy whitespace. */
export function stripBotMention(content: string, botId: string): string {
  return content.replace(new RegExp(`<@!?${botId}>`, 'g'), '').trim();
}

export function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `${Math.round(n / 1000)}k`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(Math.round(n));
}

export function formatCost(usd: number): string {
  return `$${usd.toFixed(4)}`;
}

export type UsageLike = TokenUsage;

export function formatUsage(u: UsageLike): string {
  const cache = u.cacheRead + u.cacheWrite;
  const parts = [`${formatTokens(u.input)} in`, `${formatTokens(u.output)} out`];
  if (u.reasoning > 0) parts.push(`${formatTokens(u.reasoning)} reasoning`);
  if (cache > 0) parts.push(`${formatTokens(cache)} cached`);
  return `${parts.join(' · ')} · ${formatCost(u.costUsd)}`;
}

export type PrState = 'open' | 'merged' | 'closed' | 'rate-limited';

export interface PrJson {
  state?: unknown;
  merged?: unknown;
  merged_at?: unknown;
  mergeable?: unknown;
  mergeable_state?: unknown;
}

/** Interpret GitHub's pull request JSON. */
export function prStateFromJson(json: PrJson): PrState {
  if (json.merged === true || (typeof json.merged_at === 'string' && json.merged_at.length > 0)) return 'merged';
  return json.state === 'closed' ? 'closed' : 'open';
}

/** `conflict`: merge conflict with main; `unknown`: GitHub has not computed it yet (check again); `ok`: anything else. */
export type PrMergeability = 'conflict' | 'unknown' | 'ok';

export interface PrInfo {
  state: PrState;
  mergeability: PrMergeability;
}

/** State plus mergeability. Only open PRs can be conflicted; GitHub computes `mergeable` lazily (null = unknown). */
export function prInfoFromJson(json: PrJson): PrInfo {
  const state = prStateFromJson(json);
  if (state !== 'open') return { state, mergeability: 'ok' };
  if (json.mergeable_state === 'dirty') return { state, mergeability: 'conflict' };
  if (json.mergeable === null || json.mergeable === undefined || json.mergeable_state === 'unknown') return { state, mergeability: 'unknown' };
  return { state, mergeability: 'ok' };
}

/** Admin = Administrator permission, or holding ADMIN_ROLE_ID (same rule as the dashboard). */
export function isAdminLike(hasAdministrator: boolean, roleIds: readonly string[], adminRoleId: string | null): boolean {
  return hasAdministrator || (adminRoleId !== null && roleIds.includes(adminRoleId));
}
