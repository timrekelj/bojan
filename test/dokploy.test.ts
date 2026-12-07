import { check, section, runChecks } from './helpers.js';
import { summarizeDeployments, dokployEnabled, fetchDeployments } from '../src/dokploy.js';

section("Dokploy deployment summary");
{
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

runChecks("dokploy");
