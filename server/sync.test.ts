import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test, type TestContext } from 'node:test';
import { promisify } from 'node:util';
import { unzipSync } from 'fflate';
import { upload } from '../extension/upload.js';
import type { Run } from '../shared/schema.js';
import { authorize, markDevRequest } from './auth.js';
import { readAsset } from './assets.js';
import { publishRun } from './bug-delivery.js';
import { encode, history, runKey } from './history.js';
import { filesystem, privateBlob } from './storage.js';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const hash = createHash('sha256').update(png).digest('hex');
const asset = `/api/asset?hash=${hash}`;
const run: Run = {
  version: 1, id: 'checkout-1', project: 'fixture', startedAt: '2026-01-01T00:00:00Z',
  status: 'passed', durationMs: 100, browser: 'chromium', viewport: { width: 900, height: 600 },
  flows: [{
    id: 'checkout', name: 'Checkout', status: 'passed', attempts: [{
      durationMs: 100, status: 'passed', steps: [{
        name: 'Confirm', status: 'passed', durationMs: 50, checkpoints: [{
          name: 'Receipt', screenshot: hash,
          brand: { colors: ['#000'], fonts: ['sans-serif'], logos: ['/logo.png'] },
          motion: [{ target: 'button', property: 'opacity', durationMs: 200, easing: 'ease' }],
        }],
      }],
    }],
  }],
};

function env(t: TestContext, key: string, value?: string) {
  const original = process.env[key];
  function set(next?: string) {
    if (next === undefined) delete process.env[key];
    else process.env[key] = next;
  }
  set(value);
  t.after(() => set(original));
}

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'flow-sync-'));
  const token = randomBytes(32).toString('hex');
  env(t, 'E2E_FLOW_STORE_DIR', root);
  env(t, 'E2E_FLOW_BOARD_DIR', join(root, 'board'));
  env(t, 'BOARD_MEMBERS');
  env(t, 'E2E_FLOW_UPLOAD_TOKEN', token);
  env(t, 'E2E_FLOW_UPLOAD_PUBLIC_KEY');
  env(t, 'VERCEL');
  t.after(() => rm(root, { recursive: true, force: true }));
  const { default: middleware } = await import('./dev.js');
  const server = createServer((req, res) => middleware(req, res, () => res.writeHead(404).end()));
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const address = server.address();
  assert(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`;
  const request = (path: string, init?: RequestInit) => fetch(origin + path, init);
  const send = (path: string, data: unknown) => request(path, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': Buffer.isBuffer(data) ? 'application/octet-stream' : 'application/json',
    },
    body: Buffer.isBuffer(data) ? new Uint8Array(data) : JSON.stringify(data),
  });
  const approve = (runId: string) => request('/api/baseline', {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ runId }),
  });
  return { request, send, approve, root, origin, token };
}

test('attempt observations alone require PNGs, upload them and include them in exports', async t => {
  const { request, send, root, origin, token } = await fixture(t);
  const observed = structuredClone(run);
  const attempt = observed.flows[0].attempts[0];
  attempt.steps = [];
  attempt.observations = [{ action: 'Open', screenshot: hash }, { action: 'Click', screenshot: hash }];
  assert.equal((await send('/api/runs', observed)).status, 404);
  assert.deepEqual((await (await request('/api/runs')).json()).runs, []);
  const bundle = join(root, 'observations');
  await mkdir(bundle);
  await writeFile(join(bundle, 'run.json'), JSON.stringify(observed));
  await writeFile(join(bundle, `${hash}.png`), png);
  await upload(bundle, { E2E_FLOW_URL: origin, E2E_FLOW_UPLOAD_TOKEN: token }, AbortSignal.timeout(5000));
  assert.deepEqual((await (await request('/api/runs')).json()).runs, [observed]);
  const archive = unzipSync(new Uint8Array(await (await request('/api/export')).arrayBuffer()));
  assert.deepEqual(Buffer.from(archive[`assets/${hash}.png`]), png);
  assert.deepEqual(JSON.parse(Buffer.from(archive[`runs/${run.id}.json`]).toString()), observed);
});

test('unmarked, non-loopback and unconfigured hosted requests fail closed', t => {
  env(t, 'VERCEL');
  env(t, 'E2E_FLOW_PROTECTED');
  const req = { headers: { host: 'localhost' }, socket: { remoteAddress: '127.0.0.1' } } as IncomingMessage;
  assert.equal(authorize(req, 'read'), 403);
  markDevRequest(req);
  assert.equal(authorize(req, 'read'), 200);
  req.headers.host = 'external.invalid';
  assert.equal(authorize(req, 'read'), 403);
  req.headers.host = 'localhost';
  req.headers['x-forwarded-for'] = '192.0.2.1';
  const forwarded = { headers: req.headers, socket: req.socket } as IncomingMessage;
  assert.equal(markDevRequest(forwarded), false);
  assert.equal(authorize(forwarded, 'read'), 403);
  process.env.VERCEL = '1';
  assert.equal(authorize(req, 'read'), 503);
  assert.equal(authorize(req, 'upload'), 503);
});

test('signed extension sends raw bytes, supports idempotent retries and refuses unsafe key files', async t => {
  const { request, send, root, origin } = await fixture(t);
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  process.env.E2E_FLOW_UPLOAD_PUBLIC_KEY = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  const file = join(root, 'temporary.pem');
  await writeFile(file, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
  const runner = {
    E2E_FLOW_URL: origin, E2E_FLOW_TRUSTED_HOST: new URL(origin).host,
    E2E_FLOW_UPLOAD_PRIVATE_KEY_FILE: file, E2E_FLOW_UPLOAD_TOKEN: 'must-not-be-sent',
  };
  const bundle = join(root, 'bundle');
  await mkdir(bundle);
  await writeFile(join(bundle, 'run.json'), JSON.stringify(run, null, 2));
  await writeFile(join(bundle, `${hash}.png`), png);
  const retry = () => upload(bundle, runner, AbortSignal.timeout(5000));
  assert.equal((await send(asset, png)).status, 401);
  assert.equal((await send('/api/runs', run)).status, 401);
  await retry();
  await retry();
  assert.deepEqual((await (await request('/api/runs')).json()).runs, [run]);
  assert.deepEqual(await readdir(join(root, 'assets')), [`${hash}.png`]);
  await writeFile(join(bundle, 'run.json'), JSON.stringify({ ...run, durationMs: 11 }));
  await assert.rejects(retry, /409/);
  await chmod(file, 0o644);
  await assert.rejects(retry, /owner-only/);
  await chmod(file, 0o600);
  await symlink(file, `${file}.link`);
  await assert.rejects(upload(bundle, { ...runner, E2E_FLOW_UPLOAD_PRIVATE_KEY_FILE: `${file}.link` },
    AbortSignal.timeout(5000)), { code: 'ELOOP' });
  await assert.rejects(upload(bundle, { ...runner, E2E_FLOW_TRUSTED_HOST: 'wrong.invalid' },
    AbortSignal.timeout(5000)), /trusted host/);
  process.env.E2E_FLOW_UPLOAD_PUBLIC_KEY = '';
  assert.notEqual((await send(asset, png)).status, 200);
});

test('hosted signature binds exact deployment, key, version, method, path, body and expiry', t => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const spki = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  const host = 'example-deployment.vercel.app';
  const origin = `https://${host}`;
  env(t, 'VERCEL', '1');
  env(t, 'VERCEL_URL', host);
  env(t, 'E2E_FLOW_PROTECTED', '1');
  env(t, 'E2E_FLOW_UPLOAD_PUBLIC_KEY', spki);
  const now = Math.floor(Date.now() / 1000);
  function check({ audience = origin, key = spki, version = 'e2e-flow-upload-v1', method = 'POST',
    path = asset, expires = now + 30, bytes = png, requestHost = host, url = asset } = {}) {
    const message = JSON.stringify([version, key, audience, method, path, hash, expires]);
    const signature = sign(null, Buffer.from(message), privateKey).toString('base64url');
    const req = {
      method: 'POST', url, headers: {
        host: requestHost, 'x-forwarded-host': host, 'content-type': 'application/octet-stream',
        authorization: `Flow-v1 ${expires}.${signature}`,
      },
    } as unknown as IncomingMessage;
    return authorize(req, 'upload', bytes);
  }
  assert.equal(check(), 200);
  assert.equal(check({ requestHost: 'alias.vercel.app' }), 403);
  for (const modification of [
    { audience: 'https://alias.vercel.app' }, { key: 'another-key' }, { version: 'v2' },
    { method: 'GET' }, { path: '/api/runs' }, { url: `${asset}&extra=1` },
    { bytes: Buffer.concat([png, Buffer.from(' ')]) }, { expires: now - 1 }, { expires: now + 300 },
  ]) assert.equal(check(modification), 401);
  delete process.env.VERCEL_URL;
  assert.equal(check(), 503);
});

test('team reads, same-origin approvals and authenticated uploads have separate gates', async t => {
  const { request, send } = await fixture(t);
  for (const path of ['/api/runs', asset, '/api/export']) {
    const res = await request(path, { headers: { Origin: 'https://other.invalid' } });
    assert.equal(res.status, 403);
    assert.equal(res.headers.get('cache-control'), 'private, no-store');
    assert.equal((await request(path, { headers: { Authorization: 'Bearer invalid' } })).status, 403);
  }
  for (const path of ['/api/runs', asset]) {
    assert.equal((await request(path, { method: 'POST' })).status, 401);
    assert.equal((await request(path, { method: 'POST', headers: { Authorization: 'Bearer invalid' } })).status, 401);
  }
  assert.equal((await send('/api/baseline', { runId: 'test' })).status, 403);
  assert.equal((await request('/api/baseline', { method: 'POST' })).status, 403);
  assert.equal((await request('/api/runs', { method: 'DELETE' })).status, 405);
  delete process.env.E2E_FLOW_UPLOAD_TOKEN;
  assert.equal((await send(asset, png)).status, 503);
});

test('a hosted preview cannot fall back to local data or accept a bypass header as upload authorization', async t => {
  const { request, send } = await fixture(t);
  assert.equal((await send(asset, png)).status, 200);
  assert.equal((await request(asset)).status, 200);
  env(t, 'E2E_FLOW_PROTECTED');
  env(t, 'BLOB_STORE_ID');
  env(t, 'BLOB_READ_WRITE_TOKEN');
  process.env.VERCEL = '1';
  assert.equal((await request(asset)).status, 503);
  process.env.E2E_FLOW_PROTECTED = '1';
  for (const path of ['/api/runs', '/api/export', asset]) {
    assert.equal((await request(path)).status, 503);
    assert.equal((await request(path, { headers: { 'x-vercel-protection-bypass': 'invalid' } })).status, 403);
  }
  assert.equal((await request(asset, {
    method: 'POST', headers: { 'x-vercel-protection-bypass': 'invalid' },
  })).status, 401);
  assert.equal((await send(asset, png)).status, 503);
});

test('PNG uploads verify content, enforce size limits and deduplicate concurrent retries', async t => {
  const { request, send, root } = await fixture(t);
  assert.equal((await request(asset)).status, 404);
  assert.equal((await send('/api/asset?hash=../other', png)).status, 400);
  assert.equal((await send(`/api/asset?hash=${'0'.repeat(64)}`, png)).status, 422);
  assert.equal((await send(asset, Buffer.from('invalid'))).status, 415);
  assert.equal((await send(asset, Buffer.alloc(4_000_001))).status, 413);
  const responses = await Promise.all([send(asset, png), send(asset, png)]);
  const results = await Promise.all(responses.map(r => r.json()));
  assert.deepEqual(results.map(r => r.created).sort(), [false, true]);
  assert.deepEqual(await readdir(join(root, 'assets')), [`${hash}.png`]);
  const read = await request(asset);
  assert.equal(read.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await read.arrayBuffer()), png);
});

test('Board outages preserve failed runs, bound work and retry only eligible reports', async t => {
  const { root, request } = await fixture(t);
  const store = filesystem(root);
  const failure: Run = { ...run, id: 'failed', status: 'failed', flows: [] };
  const previous = { ...failure, id: 'legacy' };
  await store.create(runKey(previous.id), encode(previous));
  let calls = 0;
  const unavailable = async () => { calls++; throw new Error('private error'); };
  assert.deepEqual(await publishRun(store, previous, unavailable), { runId: 'legacy', created: false });
  assert.deepEqual(await publishRun(store, run, unavailable), { runId: run.id, created: true });
  assert.equal(calls, 0);
  assert.deepEqual(await publishRun(store, failure, unavailable), {
    runId: 'failed', created: true, boardPending: true,
  });
  assert.equal(calls, 2);
  assert.deepEqual((await (await request('/api/runs')).json()).runs.find((r: Run) => r.id === 'failed'), failure);
  assert.equal(await publishRun(store, { ...failure, project: 'conflict' }, unavailable), undefined);
  assert.equal(calls, 2);
  const stalled = async () => { calls++; await new Promise<void>(() => {}); };
  assert.deepEqual(await publishRun(store, failure, stalled, 50), {
    runId: 'failed', created: false, boardPending: true,
  });
  assert.equal(calls, 3);
  const transient = async () => { if (++calls === 4) throw new Error('retry'); };
  assert.deepEqual(await publishRun(store, failure, transient), { runId: 'failed', created: false });
  assert.equal(calls, 5);
  assert.deepEqual(await publishRun(store, failure, unavailable), { runId: 'failed', created: false });
  assert.equal(calls, 5);
  assert.equal((await history(store)).runs.length, 3);
});

test('manifest-last publication, CLI retry, explicit baseline changes and portable ZIP round-trip', async t => {
  const { request, send, approve, root, origin, token } = await fixture(t);
  const all = async () => (await request('/api/runs')).json();
  assert.deepEqual(await all(), { runs: [], baselineId: null });
  for (const bad of [{ ...run, id: '../data' }, { ...run, logs: ['unexpected'] }, { version: 2 }]) {
    assert.equal((await send('/api/runs', bad)).status, 400);
  }
  assert.equal((await send('/api/runs', run)).status, 404);
  assert.equal((await approve(run.id)).status, 404);
  assert.deepEqual(await all(), { runs: [], baselineId: null });
  assert.equal((await send(asset, png)).status, 200);
  assert.deepEqual(await (await send('/api/runs', run)).json(), { runId: run.id, created: true });
  assert.deepEqual(await (await send('/api/runs', run)).json(), { runId: run.id, created: false });
  assert.equal((await send('/api/runs', { ...run, project: 'changed' })).status, 409);
  assert.deepEqual(await all(), { runs: [run], baselineId: null });
  assert.equal((await approve(run.id)).status, 200);
  const failed: Run = {
    ...run, id: 'checkout-2', startedAt: '2026-01-02T00:00:00Z', status: 'failed',
    flows: [{ ...run.flows[0], status: 'failed', attempts: [{
      status: 'failed', durationMs: 42, screenshot: hash, error: 'Failed check', steps: [],
    }] }],
  };
  const { openBoard } = await import('./board.js');
  const board = await openBoard();
  assert.deepEqual((await board.list()).cards, []);
  assert.deepEqual(await (await send('/api/runs', failed)).json(), { runId: failed.id, created: true });
  const { cards } = await board.list();
  assert.equal(cards.length, 1);
  const [bug] = cards;
  assert.equal(bug.url, `/#issues?run=${failed.id}&step=0`);
  assert.equal(bug.kind, 'Bug');
  assert.equal(bug.status, 'To do');
  assert.equal(bug.assignee, '');
  assert.equal(bug.description, '');
  assert.equal(bug.factory, undefined);
  assert.doesNotMatch(bug.title, /Failed check|Checkout|fixture/i);
  const edited = await board.save({ id: bug.id, revision: bug.revision, status: 'Done', assignee: 'tester' });
  const dir = join(root, '.e2e-flow/bundles', failed.id);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'run.json'), encode(failed));
  await writeFile(join(dir, `${hash}.png`), png);
  await symlink(resolve('node_modules'), join(root, 'node_modules'), 'dir');
  const retry = () => promisify(execFile)(process.execPath, ['--import', 'tsx', resolve('extension/retry.ts'), failed.id], {
    cwd: root, env: { NODE_ENV: 'test', E2E_FLOW_URL: origin, E2E_FLOW_UPLOAD_TOKEN: token },
  });
  const retries = await Promise.all([retry(), retry()]);
  assert(retries.every(result => result.stdout.includes(`Uploaded ${failed.id}`)));
  assert.deepEqual((await board.list()).cards, [edited]);
  assert.deepEqual(await all(), { runs: [failed, run], baselineId: run.id });
  assert.equal((await approve('missing')).status, 404);
  assert.equal((await approve(failed.id)).status, 200);
  const snapshot = { runs: [failed, run], baselineId: failed.id };
  assert.deepEqual(await all(), snapshot);
  const archive = await request('/api/export');
  assert.equal(archive.headers.get('content-type'), 'application/zip');
  const files = unzipSync(new Uint8Array(await archive.arrayBuffer()));
  assert.deepEqual(Object.keys(files).sort(), [
    `assets/${hash}.png`, 'baseline.json', 'runs/checkout-1.json', 'runs/checkout-2.json',
  ]);
  assert.deepEqual(JSON.parse(Buffer.from(files['baseline.json']).toString()), { runId: failed.id });
  assert(!Buffer.from(files['runs/checkout-1.json']).toString().includes('\n'));
  const restored = join(root, 'restored');
  for (const [path, bytes] of Object.entries(files)) {
    await mkdir(dirname(join(restored, path)), { recursive: true });
    await writeFile(join(restored, path), bytes);
  }
  const infrastructure = { ...failed, id: 'failed-without-steps', flows: [] };
  const responses = await Promise.all([send('/api/runs', infrastructure), send('/api/runs', infrastructure)]);
  assert.deepEqual((await Promise.all(responses.map(r => r.json()))).map(r => r.created).sort(), [false, true]);
  const after = (await board.list()).cards;
  assert.equal(after.length, 2);
  assert.equal(after.find(card => card.id !== edited.id)?.url, `/#runs?run=${infrastructure.id}`);
  for (const [id, keep] of [['unscoped', {}], ['browser-only', { browser: 'chromium' }], ['viewport-only', { viewport: run.viewport }],
    ['unknown-browser', { browser: ' Unknown ', viewport: run.viewport }]] as const) {
    const unknown: Run = { ...run, browser: undefined, viewport: undefined, ...keep, id };
    assert.equal((await (await send('/api/runs', unknown)).json()).created, true, id);
    const refused = await approve(id);
    assert.equal(refused.status, 422, id);
    assert.match((await refused.json()).error, /browser and viewport/);
    assert.equal((await all()).baselineId, failed.id, 'a refused approval keeps the previous baseline');
  }
  assert.equal((await board.list()).cards.length, 2);
  process.env.E2E_FLOW_STORE_DIR = restored;
  assert.deepEqual(await all(), snapshot);
  assert.deepEqual(Buffer.from(await (await request(asset)).arrayBuffer()), png);
});

test('manifest validation sees a newly uploaded PNG even if Blob cached its initial miss', async () => {
  let published = false;
  let cached = false;
  const reads: boolean[] = [];
  const store = privateBlob({
    async put() {
      published = true;
      return {} as never;
    },
    async get(key, options) {
      assert.equal(options.access, 'private');
      const useCache = options.useCache ?? true;
      reads.push(useCache);
      if (!published || key !== `assets/${hash}.png` || (useCache && !cached)) return null;
      return { statusCode: 200, stream: new Response(new Uint8Array(png)).body } as never;
    },
    async list() { throw new Error('Unexpected list'); },
  });
  const key = `assets/${hash}.png`;
  assert.equal(await store.read(key), null);
  assert.deepEqual(reads.splice(0), [true, false]);
  assert.equal(await store.create(key, png), true);
  assert.deepEqual(await readAsset(store, hash), png);
  assert.deepEqual(reads.splice(0), [true, false]);
  cached = true;
  assert.deepEqual(await readAsset(store, hash), png);
  assert.deepEqual(reads.splice(0), [true]);
  await assert.rejects(readAsset(store, '0'.repeat(64)), { status: 404 });
  assert.deepEqual(reads, [true, false]);
});

test('Blob adapter uses private, immutable writes, uncached baseline reads and all list pages', async () => {
  const calls: unknown[] = [];
  const store = privateBlob({
    async put(key, _bytes, options) {
      calls.push([key, options]);
      return {} as never;
    },
    async get(key, options) {
      calls.push([key, options]);
      return null;
    },
    list: (async (options: { cursor?: string; prefix?: string }) => {
      assert.equal(options.prefix, 'runs/');
      const last = options.cursor === 'next';
      return { blobs: [{ pathname: last ? 'runs/b.json' : 'runs/a.json' }], hasMore: !last, cursor: 'next' };
    }) as never,
  });
  await store.create('runs/a.json', Buffer.from('{}'));
  await store.setBaseline(Buffer.from('{}'));
  await store.read('baseline.json');
  assert.deepEqual(calls, [
    ['runs/a.json', { access: 'private', addRandomSuffix: false, allowOverwrite: false }],
    ['baseline.json', { access: 'private', addRandomSuffix: false, allowOverwrite: true }],
    ['baseline.json', { access: 'private', useCache: false }],
  ]);
  assert.deepEqual(await store.runKeys(), ['runs/a.json', 'runs/b.json']);
});
