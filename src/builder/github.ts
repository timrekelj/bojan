// Small authenticated GitHub REST client for the PR lifecycle (find, inspect, merge) plus the pure JSON interpretation.
import { prInfoFromJson, type PrInfo, type PrJson, type RepoRef } from './parse.js';

export type CiState = 'pending' | 'success' | 'failure' | 'missing';

/** The required CI check (job name in .github/workflows/ci.yml). */
export const CI_CHECK_NAME = 'build';

export interface GhPr extends PrInfo {
  number: number;
  htmlUrl: string;
  title: string;
  headSha: string;
  /** Raw `mergeable_state` (clean, blocked, dirty, ...). */
  mergeableState: string;
  /** Branch the PR is opened from (`head.ref`); '' when unknown. */
  headRef: string;
  /** `owner/repo` of the repository the PR targets (`base.repo.full_name`); '' when unknown. */
  repoFullName: string;
}

/** True only when the PR is the job's own: opened from the job's branch, in the configured repository. */
export function prBelongsToJob(pr: Pick<GhPr, 'headRef' | 'repoFullName'>, job: { branch: string | null }, repo: RepoRef): boolean {
  if (!job.branch || pr.headRef !== job.branch) return false;
  return pr.repoFullName.toLowerCase() === `${repo.owner}/${repo.repo}`.toLowerCase();
}

export type MergeResult = { ok: true } | { ok: false; status: number; message: string };

/** What the runner needs from GitHub; tests plug in a fake. 'rate-limited' = try again next round. */
export interface GithubApi {
  /** Newest PR (any state) whose head is `branch`; null when none. */
  findPrByBranch(branch: string): Promise<GhPr | null | 'rate-limited'>;
  getPr(number: number): Promise<GhPr | 'rate-limited'>;
  ciState(sha: string): Promise<CiState | 'rate-limited'>;
  /** Squash-merge. A refusal (405/409/422...) is a result, not an exception. */
  merge(pr: { number: number; title: string; headSha: string }): Promise<MergeResult | 'rate-limited'>;
  /** Best effort; never throws. */
  deleteBranch(branch: string): Promise<void>;
}

interface PrApiJson extends PrJson {
  number?: unknown;
  html_url?: unknown;
  title?: unknown;
  head?: { sha?: unknown; ref?: unknown } | null;
  base?: { repo?: { full_name?: unknown } | null } | null;
}

/** Interpret one GitHub pull request JSON object; null when it lacks the basics. */
export function ghPrFromJson(json: PrApiJson): GhPr | null {
  if (typeof json.number !== 'number' || typeof json.html_url !== 'string') return null;
  const headSha = typeof json.head?.sha === 'string' ? json.head.sha : '';
  return {
    ...prInfoFromJson(json),
    number: json.number,
    htmlUrl: json.html_url,
    title: typeof json.title === 'string' ? json.title : '',
    headSha,
    mergeableState: typeof json.mergeable_state === 'string' ? json.mergeable_state : '',
    headRef: typeof json.head?.ref === 'string' ? json.head.ref : '',
    repoFullName: typeof json.base?.repo?.full_name === 'string' ? json.base.repo.full_name : '',
  };
}

/** Newest PR of a `GET /pulls` list (highest number), or null. */
export function newestPr(list: unknown): GhPr | null {
  if (!Array.isArray(list)) return null;
  const prs = list.map((j) => ghPrFromJson(j as PrApiJson)).filter((p): p is GhPr => p !== null);
  return prs.sort((a, b) => b.number - a.number)[0] ?? null;
}

interface CheckRunJson {
  id?: unknown;
  status?: unknown;
  conclusion?: unknown;
  started_at?: unknown;
}

/** Overall state of the CI check from `GET /commits/{sha}/check-runs`. The newest run wins (re-runs). */
export function ciStateFromCheckRuns(json: { check_runs?: unknown } | null | undefined): CiState {
  const runs = Array.isArray(json?.check_runs) ? (json.check_runs as CheckRunJson[]) : [];
  if (runs.length === 0) return 'missing';
  const time = (r: CheckRunJson): number => (typeof r.started_at === 'string' ? Date.parse(r.started_at) || 0 : 0);
  const id = (r: CheckRunJson): number => (typeof r.id === 'number' ? r.id : 0);
  const newest = [...runs].sort((a, b) => time(b) - time(a) || id(b) - id(a))[0]!;
  if (newest.status !== 'completed') return 'pending';
  switch (newest.conclusion) {
    case 'success':
      return 'success';
    // The `build` gate is never legitimately skipped or neutral, and a cancelled run (e.g. superseded by a
    // newer push, or cancelled by hand, which leaves the gate `skipped`) is not a verdict: wait for the next run.
    case 'skipped':
    case 'neutral':
    case 'cancelled':
    case 'stale':
      return 'pending';
    case 'failure':
    case 'timed_out':
    case 'action_required':
    case 'startup_failure':
      return 'failure';
    default:
      return 'failure';
  }
}

/** A 429, or a 403 that is about the rate limit (not a permission problem). */
export function isRateLimited(status: number, remainingHeader: string | null, message: string): boolean {
  if (status === 429) return true;
  if (status !== 403) return false;
  return remainingHeader === '0' || /rate limit|abuse/i.test(message);
}

/** Merge request body: squash, pinned to the head sha so a push in between is refused. */
export function mergeBody(pr: { number: number; title: string; headSha: string }): { merge_method: 'squash'; sha: string; commit_title: string } {
  return { merge_method: 'squash', sha: pr.headSha, commit_title: `${pr.title.trim() || `Pull request #${pr.number}`} (#${pr.number})` };
}

interface Reply {
  status: number;
  json: unknown;
  limited: boolean;
}

export class GithubClient implements GithubApi {
  constructor(
    private readonly token: string | null,
    private readonly repo: RepoRef,
  ) {}

  private async call(method: string, path: string, body?: unknown): Promise<Reply> {
    const headers: Record<string, string> = {
      accept: 'application/vnd.github+json',
      'user-agent': 'bojan-bot',
      'x-github-api-version': '2022-11-28',
    };
    if (this.token) headers.authorization = `Bearer ${this.token}`;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await fetch(`https://api.github.com/repos/${this.repo.owner}/${this.repo.repo}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
    const json: unknown = await res.json().catch(() => null);
    const message = typeof (json as { message?: unknown } | null)?.message === 'string' ? (json as { message: string }).message : '';
    return { status: res.status, json, limited: isRateLimited(res.status, res.headers.get('x-ratelimit-remaining'), message) };
  }

  async findPrByBranch(branch: string): Promise<GhPr | null | 'rate-limited'> {
    const head = encodeURIComponent(`${this.repo.owner}:${branch}`);
    const res = await this.call('GET', `/pulls?head=${head}&state=all&per_page=10`);
    if (res.limited) return 'rate-limited';
    if (res.status !== 200) throw new Error(`GitHub answered ${res.status}`);
    const found = newestPr(res.json);
    if (!found) return null;
    // The list omits mergeable fields; fetch the single PR for them.
    return this.getPr(found.number);
  }

  async getPr(number: number): Promise<GhPr | 'rate-limited'> {
    const res = await this.call('GET', `/pulls/${number}`);
    if (res.limited) return 'rate-limited';
    if (res.status !== 200) throw new Error(`GitHub answered ${res.status}`);
    const pr = ghPrFromJson(res.json as PrApiJson);
    if (!pr) throw new Error('GitHub returned an unexpected pull request');
    return pr;
  }

  async ciState(sha: string): Promise<CiState | 'rate-limited'> {
    const res = await this.call('GET', `/commits/${encodeURIComponent(sha)}/check-runs?check_name=${CI_CHECK_NAME}&per_page=30`);
    if (res.limited) return 'rate-limited';
    if (res.status !== 200) throw new Error(`GitHub answered ${res.status}`);
    return ciStateFromCheckRuns(res.json as { check_runs?: unknown });
  }

  async merge(pr: { number: number; title: string; headSha: string }): Promise<MergeResult | 'rate-limited'> {
    const res = await this.call('PUT', `/pulls/${pr.number}/merge`, mergeBody(pr));
    if (res.limited) return 'rate-limited';
    if (res.status === 200) return { ok: true };
    const message = (res.json as { message?: unknown } | null)?.message;
    return { ok: false, status: res.status, message: typeof message === 'string' && message ? message : `GitHub answered ${res.status}` };
  }

  async deleteBranch(branch: string): Promise<void> {
    try {
      const ref = branch.split('/').map(encodeURIComponent).join('/');
      const res = await this.call('DELETE', `/git/refs/heads/${ref}`);
      if (res.status !== 204 && res.status !== 404 && res.status !== 422) console.warn(`[builder] could not delete branch ${branch}: GitHub answered ${res.status}`);
    } catch (err) {
      console.warn(`[builder] could not delete branch ${branch}:`, err instanceof Error ? err.message : err);
    }
  }
}
