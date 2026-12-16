import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { unzipSync } from 'fflate';
import { runSchema, type Run } from '../../shared/schema.ts';
import { baselineFor, hasComparisonScope, scopeKey, runScope, type BaselineRecord } from '../../shared/team-history.ts';
import { HttpError, json } from '../http.ts';
import type { TeamContext } from './context.ts';
import { routeHistory, type HistoryDeps } from './history.ts';
import { acceptRun, readTeamRun, withHistory } from './history-store.ts';

type Actor = TeamContext['actor'];
const viewer: Actor = { type: 'user', handle: 'vera', role: 'viewer' };
const contributor: Actor = { type: 'user', handle: 'cole', role: 'contributor' };
const reviewer: Actor = { type: 'user', handle: 'rhea', role: 'reviewer' };
const reviewer2: Actor = { type: 'user', handle: 'remy', role: 'reviewer' };
const runner: Actor = { type: 'runner', id: 'ci-alpha' };

const png = (seed: string) => {
  const head = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
  return Buffer.concat([head, Buffer.alloc(40, seed)]);
};
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

function makeRun(id: string, project: string, extra: Partial<Run> = {}, shot?: string): Run {
  const result = { durationMs: 10, status: 'failed' as const };
  return {
    version: 1, id, project, startedAt: '2026-12-14T10:00:00Z', browser: 'chromium',
    viewport: { width: 1280, height: 720 }, ...result,
    flows: [{ id: 'checkout', name: 'Checkout', status: 'failed', attempts: [{
      ...result, steps: [{ ...result, name: 'Receipt total', error: 'Expected $24, saw $42', checkpoints: [{
        name: 'Receipt', screenId: 'receipt', ...(shot ? { screenshot: shot } : {}),
      }] }],
    }] }],
    ...extra,
  };
}

async function workspace(t: TestContext, overrides: Partial<HistoryDeps> = {}) {
  const root = await mkdtemp(join(tmpdir(), 'team-history-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const assets = new Map<string, Map<string, Buffer>>();
  const recorded: string[] = [];
  const deps: HistoryDeps = {
    readAsset: async (dir, h) => assets.get(dir)?.get(h) ?? null,
    recordRun: async (ctx, run) => { recorded.push(`${ctx.project}/${run.id}`); },
    deliveryDeadlineMs: 300,
    ...overrides,
  };
  const dirs: Record<string, string> = {};
  for (const project of ['alpha', 'beta']) {
    dirs[project] = join(root, 'projects', project);
    await mkdir(dirs[project], { recursive: true, mode: 0o700 });
  }
  // Mirrors dispatch: role, project and verified body arrive in the context.
  let next: { project: string; actor: Actor } = { project: 'alpha', actor: viewer };
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    const url = new URL(req.url!, 'https://team.test');
    const prefix = `/api/p/${next.project}`;
    const ctx: TeamContext = {
      req, res, project: next.project, projectDir: dirs[next.project], path: url.pathname.slice(prefix.length),
      query: url.searchParams, actor: next.actor, body: req.method === 'POST' ? Buffer.concat(chunks) : undefined, members: [],
    };
    try {
      await routeHistory(ctx, deps);
    } catch (error) {
      if (res.headersSent) return res.destroy();
      if (error instanceof HttpError) return json(res, { error: error.message }, error.status);
      json(res, { error: 'Internal error' }, 500);
    }
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  async function call(actor: Actor, path: string, body?: unknown, project = 'alpha', type = 'application/json') {
    next = { project, actor };
    const response = await fetch(`${origin}/api/p/${project}${path}`, body === undefined ? {} : {
      method: 'POST', headers: { 'content-type': type },
      body: Buffer.isBuffer(body) ? new Uint8Array(body) : JSON.stringify(body),
    });
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    const isZip = response.headers.get('content-type') === 'application/zip';
    return { status: response.status, data: isZip ? Buffer.from(await response.arrayBuffer()) : await response.json() };
  }
  const addAsset = (project: string, bytes: Buffer) => {
    const map = assets.get(dirs[project]) ?? new Map();
    map.set(hash(bytes), bytes);
    assets.set(dirs[project], map);
    return hash(bytes);
  };
  return { call, addAsset, recorded, dirs, deps };
}

test('pilot: ingest, bounded list, unchanged revision, detail, baseline CAS and scoped export', async t => {
  const { call, addAsset, recorded, dirs } = await workspace(t);
  assert.deepEqual((await call(viewer, '/runs')).data, { revision: 0, runs: [], next: null, baselines: [] });
  const bytes = png('a');
  const shot = hash(bytes);
  const run = makeRun('run-1', 'alpha', {}, shot);
  const early = await call(runner, '/runs', run);
  assert.equal(early.status, 409);
  assert.deepEqual(early.data.missing, [shot]);
  addAsset('alpha', bytes);
  assert.deepEqual((await call(runner, '/runs', run)).data, { runId: 'run-1', created: true });
  assert.deepEqual(recorded, ['alpha/run-1']);
  const list = await call(viewer, '/runs');
  assert.equal(list.data.revision, 2);
  assert.equal(list.data.runs.length, 1);
  assert.deepEqual(list.data.runs[0], {
    id: 'run-1', startedAt: run.startedAt, durationMs: 10, status: 'failed', browser: 'chromium',
    viewport: { width: 1280, height: 720 }, flows: 1, failedFlows: 1, scopeKey: scopeKey(runScope(run)),
    receivedAt: list.data.runs[0].receivedAt, delivery: 'filed',
  });
  assert.deepEqual((await call(viewer, '/runs?revision=2')).data, { revision: 2, unchanged: true });
  const detail = await call(viewer, '/runs/run-1');
  assert.deepEqual(detail.data.run, run);
  assert.equal((await call(viewer, '/runs/nope')).status, 404);
  assert.equal((await call(viewer, '/runs/..%2Fx')).status, 404);

  assert.deepEqual((await call(runner, '/runs', run)).data, { runId: 'run-1', created: false });
  assert.deepEqual(recorded, ['alpha/run-1'], 'a filed replay does not deliver again');
  assert.equal((await call(runner, '/runs', { ...run, durationMs: 11 })).status, 409);

  const approved = await call(reviewer, '/baseline', { runId: 'run-1', expectedVersion: 0 });
  assert.equal(approved.status, 200);
  assert.equal(approved.data.baseline.version, 1);
  assert.equal(approved.data.baseline.approvedBy, 'rhea');
  const stale = await call(reviewer2, '/baseline', { runId: 'run-1', expectedVersion: 0 });
  assert.equal(stale.status, 409);
  assert.equal(stale.data.current.approvedBy, 'rhea');
  const record = baselineFor((await call(viewer, '/runs')).data.baselines, run);
  assert.equal(record?.runId, 'run-1');
  const history = await call(viewer, '/baseline');
  assert.deepEqual(history.data.events.map((e: { approvedBy: string; previousRunId: string | null }) => [e.approvedBy, e.previousRunId]),
    [['rhea', null]]);

  const zip = unzipSync(new Uint8Array((await call(viewer, '/export')).data));
  assert.deepEqual(Object.keys(zip).sort(), [`assets/${shot}.png`, 'runs/run-1.json', 'team/baseline-history.json',
    'team/baselines.json', 'team/export.json']);
  assert.deepEqual(JSON.parse(Buffer.from(zip['runs/run-1.json']).toString()), run);
  assert.deepEqual(Buffer.from(zip[`assets/${shot}.png`]), bytes);
  const meta = JSON.parse(Buffer.from(zip['team/export.json']).toString());
  assert.equal(meta.project, 'alpha');
  assert.equal(meta.runs, 1);

  // A colliding run ID and screenshot in another project stay separate.
  assert.equal((await call(runner, '/runs', run, 'beta')).status, 403, 'manifest project must match');
  assert.equal((await call(runner, '/runs', makeRun('run-1', 'beta', {}, shot), 'beta')).status, 409, 'alpha assets are not visible');
  assert.equal((await call(viewer, '/runs/run-1', undefined, 'beta')).status, 404);
  const beta = unzipSync(new Uint8Array((await call(viewer, '/export', undefined, 'beta')).data));
  assert.deepEqual(Object.keys(beta).filter(name => !name.startsWith('team/')), []);
  assert.equal(await readTeamRun(dirs.beta, 'run-1'), null);
});

test('roles are checked in the handler as well as dispatch', async t => {
  const { call } = await workspace(t);
  const run = makeRun('run-1', 'alpha');
  assert.equal((await call(viewer, '/runs', run)).status, 403);
  assert.equal((await call(reviewer, '/runs', run)).status, 403);
  assert.equal((await call(runner, '/runs')).status, 403);
  assert.equal((await call(runner, '/export')).status, 403);
  assert.equal((await call(runner, '/runs', run)).status, 200);
  for (const actor of [viewer, contributor, runner]) {
    assert.equal((await call(actor, '/baseline', { runId: 'run-1', expectedVersion: 0 })).status, 403);
  }
  assert.equal((await call(reviewer, '/baseline', { runId: 'run-1', expectedVersion: 0 }, 'alpha', 'text/plain')).status, 415);
  assert.equal((await call(reviewer, '/baseline', { runId: 'missing', expectedVersion: 0 })).status, 404);
  assert.equal((await call(reviewer, '/baseline', { runId: 'run-1', expectedVersion: 0, extra: 1 })).status, 400);
  assert.equal((await call(reviewer, '/export', {})).status, 405);
  assert.equal((await call(viewer, '/other')).status, 404);
});

test('pending Board delivery is reported, retried by replay and completed after a late success', async t => {
  let mode: 'fail' | 'ok' | 'slow' = 'fail';
  const calls: string[] = [];
  const { call } = await workspace(t, {
    recordRun: async (_ctx, run) => {
      calls.push(`${mode}:${run.id}`);
      if (mode === 'fail') throw new Error('Board offline');
      if (mode === 'slow') await new Promise(resolve => setTimeout(resolve, 600));
    },
  });
  const run = makeRun('run-1', 'alpha');
  assert.deepEqual((await call(runner, '/runs', run)).data, { runId: 'run-1', created: true, boardPending: true });
  assert.deepEqual(calls, ['fail:run-1', 'fail:run-1'], 'one in-request retry');
  assert.equal((await call(viewer, '/runs')).data.runs[0].delivery, 'pending');
  mode = 'ok';
  assert.deepEqual((await call(runner, '/runs', run)).data, { runId: 'run-1', created: false });
  assert.equal((await call(viewer, '/runs')).data.runs[0].delivery, 'filed');

  mode = 'slow';
  const passing = makeRun('run-2', 'alpha', { status: 'passed', startedAt: '2026-12-14T11:00:00Z' });
  assert.deepEqual((await call(runner, '/runs', passing)).data, { runId: 'run-2', created: true, boardPending: true });
  await new Promise(resolve => setTimeout(resolve, 500));
  const list = (await call(viewer, '/runs')).data;
  assert.deepEqual(list.runs.map((r: { id: string; delivery: string }) => [r.id, r.delivery]), [['run-2', 'filed'], ['run-1', 'filed']]);
});

test('validation, limits, pagination and per-scope baselines', async t => {
  const { call } = await workspace(t);
  assert.equal((await call(runner, '/runs', Buffer.from('{'))).status, 400);
  assert.equal((await call(runner, '/runs', { version: 1 })).status, 400);
  assert.equal((await call(runner, '/runs', Buffer.alloc(4_000_001, 32))).status, 413);
  for (const query of ['limit=0', 'limit=101', 'limit=1&limit=2', 'before=x', 'revision=-1']) {
    assert.equal((await call(viewer, `/runs?${query}`)).status, 400, query);
  }
  const ids = ['a', 'b', 'c'];
  for (const [i, id] of ids.entries()) {
    const viewport = i === 2 ? { width: 390, height: 844 } : { width: 1280, height: 720 };
    const job = id === 'b' ? { job: 'e2e (shard 2/3)' } : {};
    await call(runner, '/runs', makeRun(id, 'alpha', { startedAt: `2026-12-14T1${i}:00:00Z`, viewport, ...job }));
  }
  const first = (await call(viewer, '/runs?limit=2')).data;
  assert.deepEqual(first.runs.map((r: { id: string }) => r.id), ['c', 'b']);
  assert.deepEqual(first.runs.map((r: { job?: string }) => r.job), [undefined, 'e2e (shard 2/3)']);
  assert.equal(Object.hasOwn(first.runs[0], 'job'), false, 'job is omitted when the run has none');
  assert.equal((await call(viewer, '/runs/b')).data.summary.job, 'e2e (shard 2/3)');
  const second = (await call(viewer, `/runs?limit=2&before=${first.next}`)).data;
  assert.deepEqual(second.runs.map((r: { id: string }) => r.id), ['a']);
  assert.equal(second.next, null);
  assert.equal((await call(reviewer, '/baseline', { runId: 'a', expectedVersion: 0 })).status, 200);
  assert.equal((await call(reviewer, '/baseline', { runId: 'c', expectedVersion: 0 })).status, 200, 'phone scope is separate');
  const moved = await call(reviewer2, '/baseline', { runId: 'b', expectedVersion: 1 });
  assert.equal(moved.data.baseline.version, 2);
  const audit = (await call(viewer, `/baseline?scope=${encodeURIComponent(moved.data.baseline.scopeKey)}`)).data;
  assert.equal(audit.baselines.length, 2);
  assert.deepEqual(audit.events.map((e: { runId: string; previousRunId: string | null; approvedBy: string }) =>
    [e.runId, e.previousRunId, e.approvedBy]), [['b', 'a', 'remy'], ['a', null, 'rhea']]);
});

test('concurrent replays create one run, interrupted indexing is repaired and tampering is detected', async t => {
  const { call, dirs, recorded } = await workspace(t);
  const run = makeRun('run-1', 'alpha');
  const results = await Promise.all([call(runner, '/runs', run), call(runner, '/runs', run), call(runner, '/runs', run)]);
  assert.deepEqual(results.map(r => r.status), [200, 200, 200]);
  assert.equal(results.filter(r => r.data.created).length, 1);
  assert.equal((await call(viewer, '/runs')).data.runs.length, 1);
  assert(recorded.length >= 1);

  const orphan = runSchema.parse(makeRun('run-2', 'alpha', { startedAt: '2026-12-14T12:00:00Z' }));
  await mkdir(join(dirs.alpha, 'runs'), { recursive: true });
  await writeFile(join(dirs.alpha, 'runs/run-2.json'), JSON.stringify(orphan));
  assert.equal(await readTeamRun(dirs.alpha, 'run-2'), null, 'unindexed manifests are not served');
  assert.deepEqual(await acceptRun(dirs.alpha, orphan, 'ci-alpha'), { status: 'created', delivery: 'pending' });
  const altered = (await readFile(join(dirs.alpha, 'runs/run-1.json'))).toString().replace('$42', '$43');
  await writeFile(join(dirs.alpha, 'runs/run-1.json'), altered);
  assert.equal((await call(viewer, '/runs/run-1')).status, 500);
  await assert.rejects(readTeamRun(dirs.alpha, 'run-1'));

  // Same-ID replays must not be acknowledged, filed or used to overwrite damaged evidence.
  const filedBefore = recorded.length;
  const replayAltered = await call(runner, '/runs', run);
  assert.equal(replayAltered.status, 500);
  assert.match(replayAltered.data.error, /missing or altered/);
  assert.equal((await readFile(join(dirs.alpha, 'runs/run-1.json'))).toString(), altered, 'altered evidence is kept as found');
  assert.deepEqual(await acceptRun(dirs.alpha, runSchema.parse(run), 'ci-alpha'), { status: 'damaged' });

  await rm(join(dirs.alpha, 'runs/run-2.json'));
  const pendingBefore = (await call(viewer, '/runs')).data;
  assert.equal(pendingBefore.runs.find((r: { id: string }) => r.id === 'run-2').delivery, 'pending');
  const replayDeleted = await call(runner, '/runs', orphan);
  assert.equal(replayDeleted.status, 500);
  await assert.rejects(readFile(join(dirs.alpha, 'runs/run-2.json')), { code: 'ENOENT' }, 'a deleted manifest is not silently recreated');
  assert.deepEqual(await acceptRun(dirs.alpha, orphan, 'ci-alpha'), { status: 'damaged' });
  assert.equal(recorded.length, filedBefore, 'no Board filing for damaged runs');
  const pendingAfter = (await call(viewer, '/runs')).data;
  assert.equal(pendingAfter.revision, pendingBefore.revision);
  assert.equal(pendingAfter.runs.find((r: { id: string }) => r.id === 'run-2').delivery, 'pending');
  assert.equal((await call(viewer, '/runs/run-2')).status, 500);
});

test('unknown environments are never comparable and cannot become baselines', async t => {
  const viewport = { width: 1280, height: 720 };
  for (const [input, expected] of [
    [{ browser: 'chromium', viewport }, true],
    [{}, false],
    [{ browser: 'chromium' }, false],
    [{ viewport }, false],
    [{ browser: null, viewport: null }, false],
    [{ browser: '', viewport }, false],
    [{ browser: '  ', viewport }, false],
    [{ browser: 'chromium', viewport: { width: 0, height: 720 } }, false],
    [{ browser: 'chromium', viewport: { width: 1280, height: Number.NaN } }, false],
    [{ browser: 'chromium', viewport: { width: 1280.5, height: 720 } }, false],
    [{ browser: 'chromium', viewport: { width: null, height: 720 } as never }, false],
    [{ browser: 'unknown', viewport }, false],
    [{ browser: ' UNKNOWN ', viewport }, false],
    [{ browser: 'Unknown', viewport }, false],
    [{ browser: 'unknown-chromium', viewport }, true],
  ] as const) assert.equal(hasComparisonScope(input), expected, JSON.stringify(input));

  const { call, dirs } = await workspace(t);
  const without = (id: string, ...keys: ('browser' | 'viewport')[]) => {
    const run = makeRun(id, 'alpha');
    for (const key of keys) delete run[key];
    return run;
  };
  const unknown = [without('no-browser', 'browser'), without('no-viewport', 'viewport'), without('neither', 'browser', 'viewport'),
    makeRun('sentinel', 'alpha', { browser: 'unknown' }), makeRun('sentinel-case', 'alpha', { browser: ' UnKnown ' })];
  for (const run of unknown) {
    assert.equal((await call(runner, '/runs', run)).data.created, true, run.id);
    const approve = await call(reviewer, '/baseline', { runId: run.id, expectedVersion: 0 });
    assert.equal(approve.status, 422, run.id);
    assert.match(approve.data.error, /browser and viewport/);
    const detail = await call(viewer, `/runs/${run.id}`);
    assert.deepEqual(detail.data.run, run, 'unknown-environment runs stay readable');
  }
  const audit = (await call(viewer, '/baseline')).data;
  assert.deepEqual([audit.baselines, audit.events], [[], []], 'refused approvals leave no record');

  // A baseline approved before this rule existed, for a run with no environment.
  withHistory(dirs.alpha, db => db.prepare(`INSERT INTO baselines (scope_key, run_id, version, approved_by, approved_at)
    VALUES (?, 'neither', 1, 'legacy', '2026-01-01T00:00:00Z')`).run(scopeKey(runScope({}))));
  // And one for a reporter's "unknown" browser sentinel, whose key otherwise looks complete.
  withHistory(dirs.alpha, db => db.prepare(`INSERT INTO baselines (scope_key, run_id, version, approved_by, approved_at)
    VALUES (?, 'sentinel', 1, 'legacy', '2026-01-01T00:00:00Z')`).run(scopeKey(runScope({ browser: 'unknown', viewport }))));
  const page = (await call(viewer, '/runs')).data;
  assert.equal(page.runs.length, unknown.length);
  assert.equal(page.baselines.length, 2, 'legacy records stay readable');
  for (const run of unknown) assert.equal(baselineFor(page.baselines, run), null, run.id);
  assert.equal(baselineFor(page.baselines, { browser: 'unknown', viewport }), null, 'an exact sentinel key never matches');
  assert.equal((await call(reviewer, '/baseline', { runId: 'neither', expectedVersion: 1 })).status, 422);
  assert.equal((await call(reviewer, '/baseline', { runId: 'sentinel', expectedVersion: 1 })).status, 422);

  const legacy: BaselineRecord = { ...page.baselines[0], scope: { browser: 'chromium', viewport: null } };
  const forged = { ...legacy, scopeKey: scopeKey(runScope({ browser: 'chromium', viewport })) };
  assert.equal(baselineFor([forged], { browser: 'chromium', viewport }), null, 'an incomplete record never matches');

  const scoped = makeRun('scoped', 'alpha');
  await call(runner, '/runs', scoped);
  assert.equal((await call(reviewer, '/baseline', { runId: 'scoped', expectedVersion: 0 })).status, 200);
  const after = (await call(viewer, '/runs')).data;
  assert.equal(baselineFor(after.baselines, scoped)?.runId, 'scoped');
  for (const run of unknown) assert.equal(baselineFor(after.baselines, run), null, run.id);
});
