import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import type { IncomingMessage } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { authorizeRead, markDevRequest } from './auth.ts';
import { encode, runKey } from './history.ts';
import { initialHistory } from './initial-history.ts';
import { localRequest } from './request.ts';
import { filesystem } from './storage.ts';

function env(t: TestContext, key: string, value: string) {
  const original = process.env[key];
  process.env[key] = value;
  t.after(() => {
    if (original === undefined) delete process.env[key];
    else process.env[key] = original;
  });
}

test('initial history requires a marked loopback GET and stays scoped to that request', async t => {
  const root = await mkdtemp(join(tmpdir(), 'initial-history-'));
  env(t, 'VERCEL', '');
  env(t, 'E2E_FLOW_STORE_DIR', root);
  t.after(() => rm(root, { recursive: true, force: true }));
  const host = '127.0.0.1:5173';
  const headers = new Headers({ host });
  const request = (extra = {}, method = 'GET') => ({
    method, headers: { host, ...extra }, socket: { remoteAddress: '127.0.0.1' },
  }) as IncomingMessage;
  const read = (req: IncomingMessage) => localRequest.run(req, async () => {
    await Promise.resolve();
    return initialHistory(headers);
  });
  const trusted = request();
  assert.equal(await read(trusted), null);
  assert(markDevRequest(trusted));
  assert.deepEqual(await read(trusted), { runs: [], baselineId: null });
  const store = filesystem(root);
  const run = {
    version: 1, id: 'synthetic', project: 'fixture', startedAt: '2026-01-01T00:00:00Z',
    status: 'passed', durationMs: 1, flows: [],
  };
  await store.create(runKey(run.id), encode(run));
  await store.setBaseline(encode({ runId: run.id }));
  const denied = request({ authorization: 'Bearer fixture' });
  assert(markDevRequest(denied));
  assert.deepEqual(await Promise.all([read(trusted), read(denied), initialHistory(headers)]), [
    { runs: [run], baselineId: run.id }, null, null,
  ]);
  const post = request({}, 'POST');
  assert(markDevRequest(post));
  assert.equal(await read(post), null);
  await store.create(runKey('malformed'), encode({}));
  assert.equal(await read(trusted), null);
});

test('hosted history requires deployment protection and refuses upload or cross-site access', t => {
  env(t, 'VERCEL', '1');
  env(t, 'E2E_FLOW_PROTECTED', '');
  const host = 'fixture.vercel.app';
  assert.equal(authorizeRead({ host }), 503);
  process.env.E2E_FLOW_PROTECTED = '1';
  assert.equal(authorizeRead({ host, origin: `https://${host}`, 'sec-fetch-site': 'same-origin' }), 200);
  for (const extra of [
    { authorization: 'Bearer fixture' }, { 'x-vercel-protection-bypass': 'fixture' },
    { origin: 'https://other.invalid' }, { 'sec-fetch-site': 'cross-site' },
  ]) assert.equal(authorizeRead({ host, ...extra }), 403);
});
