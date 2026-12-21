import { tempDir } from './helpers.js';
import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';
import type { Client } from 'discord.js';
import { join } from 'node:path';
import { BotDatabase, type BuildJob } from '../src/db.js';
import { config } from '../src/config.js';
import { BuilderRunner, type AgentApi } from '../src/builder/runner.js';
import { GithubClient, type CiState, type GhPr, type GithubApi, type MergeResult } from '../src/builder/github.js';
import { MISSING_CI_MS } from '../src/builder/queue.js';

const { owner, repo } = config.githubRepo;
const PR_URL = `https://github.com/${owner}/${repo}/pull/12`;
const GUILD = config.guildId;

// ---- fakes -------------------------------------------------------------------------

function pr(over: Partial<GhPr> = {}): GhPr {
  return {
    number: 12,
    htmlUrl: PR_URL,
    title: 'Add ping',
    headSha: 'sha1',
    mergeableState: 'clean',
    state: 'open',
    mergeability: 'ok',
    headRef: 'bot/12',
    repoFullName: `${owner}/${repo}`,
    ...over,
  };
}

class FakeGithub implements GithubApi {
  pr: GhPr = pr();
  branchPr: GhPr | null = null;
  ci: CiState = 'success';
  mergeResults: MergeResult[] = [{ ok: true }];
  merges: { number: number; title: string; headSha: string }[] = [];
  deleted: string[] = [];
  async findPrByBranch(): Promise<GhPr | null> {
    return this.branchPr;
  }
  async getPr(): Promise<GhPr> {
    return this.pr;
  }
  async ciState(): Promise<CiState> {
    return this.ci;
  }
  async merge(p: { number: number; title: string; headSha: string }): Promise<MergeResult> {
    this.merges.push(p);
    return this.mergeResults.shift() ?? { ok: false, status: 405, message: 'Not mergeable' };
  }
  async deleteBranch(branch: string): Promise<void> {
    this.deleted.push(branch);
  }
}

interface Fixture {
  db: BotDatabase;
  gh: FakeGithub;
  sent: unknown[];
  prompts: string[];
  runner: BuilderRunner;
  jobId: number;
}

function fixture(status: 'pr_open' | 'failed' = 'pr_open', fixReply = `\`\`\`json\n${JSON.stringify({ status: 'pr_opened', pr_url: PR_URL, summary: 's' })}\n\`\`\``): Fixture {
  const db = new BotDatabase(join(tempDir('bojan-runner-'), 'test.db'));
  const gh = new FakeGithub();
  const sent: unknown[] = [];
  const prompts: string[] = [];
  const channel = { isSendable: () => true, send: async (m: unknown) => (sent.push(m), { id: 'm1' }) };
  const client = { channels: { fetch: async () => channel }, user: { setPresence: () => undefined, displayName: 'bojan' }, isReady: () => true, once: () => undefined, on: () => undefined } as unknown as Client;
  const agent = {
    limitMeters: async () => null,
    switchAgent: async () => undefined,
    promptAndWait: async (_s: string, text: string) => (prompts.push(text), { id: 'r1', text: fixReply, finish: 'stop', error: null }),
    usage: async () => {
      throw new Error('no usage in tests');
    },
  } as unknown as AgentApi;
  const job = db.createBuildJob({ guildId: GUILD, threadId: 't1', channelId: 'c1', requesterId: 'u1', request: 'ping' });
  db.updateBuildJob(job.id, { title: 'Add ping', branch: 'bot/12', prUrl: PR_URL, sessionId: 'ses1', approvedAt: Date.now() });
  db.setBuildJobStatus(job.id, status);
  const runner = new BuilderRunner(client, db, { agent, github: gh });
  return { db, gh, sent, prompts, runner, jobId: job.id };
}

const job = (f: Fixture): BuildJob => f.db.getBuildJob(f.jobId)!;
const settle = async (f: Fixture, until: () => boolean): Promise<void> => {
  for (let i = 0; i < 100 && !until(); i++) await new Promise((r) => setTimeout(r, 10));
};

describe('builder runner: Go quota gate', () => {
  test('only opencode-go models are gated; others never read limits', async () => {
    const db = new BotDatabase(join(tempDir('bojan-gate-'), 'test.db'));
    let calls = 0;
    const full = { rolling: { percent: 100, limited: true, resetsAt: Date.now() + 3_600_000 } };
    const agent = { limitMeters: async () => (calls++, full) } as unknown as AgentApi;
    const client = { isReady: () => true, once: () => undefined, on: () => undefined } as unknown as Client;
    const runner = new BuilderRunner(client, db, { agent });
    assert.equal(await runner.limitDenial('chat'), null);
    assert.equal(await runner.limitDenial('build'), null);
    assert.equal(calls, 0);
    const s = db.getBuilderSettings();
    db.setBuilderSettings({ ...s, model: 'opencode-go/glm-5.3' });
    assert.notEqual(await runner.limitDenial('build'), null);
    assert.equal(await runner.limitDenial('chat'), null);
    assert.equal(calls, 1);
  });
});

// ---- runner ------------------------------------------------------------------------

describe('builder runner: bot-owned PR merge', () => {
  test('CI success + matching head: merge with head sha, branch deleted, merged, one card', async () => {
    const f = fixture();
    await f.runner.pollPrs();
    assert.deepEqual(f.gh.merges, [{ number: 12, title: 'Add ping', headSha: 'sha1' }]);
    assert.deepEqual(f.gh.deleted, ['bot/12']);
    assert.equal(job(f).status, 'merged');
    assert.equal(f.sent.length, 1);
  });

  test('head branch mismatch: no merge, warning card posted once across two polls', async () => {
    const f = fixture();
    f.gh.pr = pr({ headRef: 'someone/else' });
    await f.runner.pollPrs();
    await f.runner.pollPrs();
    assert.equal(f.gh.merges.length, 0);
    assert.equal(f.gh.deleted.length, 0);
    assert.equal(job(f).status, 'pr_open');
    assert.equal(f.sent.length, 1);
  });

  test('repo mismatch (other repository or URL): no merge', async () => {
    const f = fixture();
    f.gh.pr = pr({ repoFullName: 'evil/other' });
    await f.runner.pollPrs();
    const g = fixture();
    g.db.updateBuildJob(g.jobId, { prUrl: 'https://github.com/evil/other/pull/12' });
    await g.runner.pollPrs();
    assert.equal(f.gh.merges.length + g.gh.merges.length, 0);
    assert.equal(f.sent.length + g.sent.length, 2);
  });

  test('merge refused twice on the same sha: exactly one merge-failed card', async () => {
    const f = fixture();
    f.gh.mergeResults = [
      { ok: false, status: 405, message: 'nope' },
      { ok: false, status: 405, message: 'nope' },
      { ok: false, status: 405, message: 'nope' },
    ];
    await f.runner.pollPrs();
    assert.equal(f.sent.length, 0);
    await f.runner.pollPrs();
    assert.equal(f.sent.length, 1);
    await f.runner.pollPrs();
    assert.equal(f.gh.merges.length, 3);
    assert.equal(f.sent.length, 1);
    assert.equal(job(f).status, 'pr_open');
  });

  test('CI failure with no attempts and a free slot launches a CI fix', async () => {
    const f = fixture();
    f.gh.ci = 'failure';
    await f.runner.pollPrs();
    assert.equal(f.db.getState(`builder:ci-fix-attempts:${f.jobId}`), '1');
    assert.equal(f.db.getState(`builder:fix-reason:${f.jobId}`) === 'ci' || job(f).status === 'pr_open', true);
    await settle(f, () => f.prompts.length > 0 && job(f).status === 'pr_open');
    assert.equal(f.prompts.length, 1);
    assert.match(f.prompts[0]!, /CI check `build` failed/);
    assert.equal(f.db.getState(`builder:fix-reason:${f.jobId}`), null);
    assert.equal(f.gh.merges.length, 0);
  });

  test('missing CI for 30+ minutes: one card per sha, still waiting; young PR stays quiet', async () => {
    const f = fixture();
    f.gh.ci = 'missing';
    await f.runner.pollPrs();
    assert.equal(f.sent.length, 0);
    f.db.setBuildJobStatus(f.jobId, 'pr_open', Date.now() - MISSING_CI_MS - 1000);
    await f.runner.pollPrs();
    await f.runner.pollPrs();
    assert.equal(f.sent.length, 1);
    assert.equal(job(f).status, 'pr_open');
    f.gh.ci = 'success';
    await f.runner.pollPrs();
    assert.equal(job(f).status, 'merged');
  });

  test('adoptOrphans adopts the open PR of a recently failed job; a foreign PR is ignored', async () => {
    const f = fixture('failed');
    f.db.updateBuildJob(f.jobId, { prUrl: null });
    f.gh.branchPr = pr({ headRef: 'bot/99' });
    await (f.runner as unknown as { adoptOrphans(): Promise<void> }).adoptOrphans();
    assert.equal(job(f).status, 'failed');
    f.gh.branchPr = pr();
    await (f.runner as unknown as { adoptOrphans(): Promise<void> }).adoptOrphans();
    assert.equal(job(f).status, 'pr_open');
    assert.equal(job(f).prUrl, PR_URL);
    assert.equal(f.sent.length, 1);
  });
});

// ---- GithubClient over a stubbed fetch ---------------------------------------------

describe('GithubClient requests', () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
  });
  const calls: { url: string; method: string; body: unknown }[] = [];
  function stub(replies: { status: number; json?: unknown; headers?: Record<string, string> }[]): void {
    calls.length = 0;
    globalThis.fetch = (async (url: string, init?: { method?: string; body?: string }) => {
      calls.push({ url: String(url), method: init?.method ?? 'GET', body: init?.body ? JSON.parse(init.body) : undefined });
      const r = replies.shift() ?? { status: 200, json: {} };
      return new Response(r.status === 204 ? null : JSON.stringify(r.json ?? {}), { status: r.status, headers: r.headers });
    }) as typeof fetch;
  }
  const client = new GithubClient('tok', { owner: 'o', repo: 'r' });
  const prJson = { number: 12, html_url: 'https://github.com/o/r/pull/12', title: 'T', state: 'open', head: { sha: 's', ref: 'bot/12' }, base: { repo: { full_name: 'o/r' } } };

  test('findPrByBranch encodes head=owner:branch, then fetches the single PR', async () => {
    stub([{ status: 200, json: [prJson] }, { status: 200, json: prJson }]);
    const found = await client.findPrByBranch('bot/12');
    assert.equal(calls[0]!.url, 'https://api.github.com/repos/o/r/pulls?head=o%3Abot%2F12&state=all&per_page=10');
    assert.equal(calls[1]!.url, 'https://api.github.com/repos/o/r/pulls/12');
    assert.equal(found !== null && found !== 'rate-limited' && found.headRef, 'bot/12');
  });

  test('merge sends PUT with squash and the head sha', async () => {
    stub([{ status: 200, json: { merged: true } }]);
    const res = await client.merge({ number: 12, title: 'T', headSha: 'abc' });
    assert.deepEqual(res, { ok: true });
    assert.equal(calls[0]!.method, 'PUT');
    assert.ok(calls[0]!.url.endsWith('/pulls/12/merge'));
    assert.deepEqual(calls[0]!.body, { merge_method: 'squash', sha: 'abc', commit_title: 'T (#12)' });
  });

  test('merge refusal is a result, rate limit is reported', async () => {
    stub([{ status: 405, json: { message: 'Not mergeable' } }, { status: 403, json: { message: 'API rate limit exceeded' } }]);
    assert.deepEqual(await client.merge({ number: 1, title: 'T', headSha: 'a' }), { ok: false, status: 405, message: 'Not mergeable' });
    assert.equal(await client.merge({ number: 1, title: 'T', headSha: 'a' }), 'rate-limited');
    stub([{ status: 403, json: { message: 'forbidden' }, headers: { 'x-ratelimit-remaining': '0' } }]);
    assert.equal(await client.getPr(1), 'rate-limited');
  });

  test('deleteBranch uses /git/refs/heads/<branch> and never throws', async () => {
    stub([{ status: 204 }]);
    await client.deleteBranch('bot/12');
    assert.equal(calls[0]!.method, 'DELETE');
    assert.equal(calls[0]!.url, 'https://api.github.com/repos/o/r/git/refs/heads/bot/12');
    globalThis.fetch = (async () => {
      throw new Error('boom');
    }) as typeof fetch;
    await client.deleteBranch('bot/12');
  });
});
