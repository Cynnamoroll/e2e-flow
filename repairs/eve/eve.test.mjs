import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';

test('real Eve fixture, restart before first status, one schema-only turn per repair', async t => {
  const home = mkdtempSync(join(tmpdir(), 'repair-eve-'));
  const calls = join(home, 'fixture/fixture-calls.jsonl');
  const token = randomUUID();
  const socket = createServer().listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const port = String(socket.address().port);
  socket.close();
  const env = {
    FLOW_EVE_HOME: home, FLOW_EVE_TOKEN: token, FLOW_EVE_PORT: port,
    HOME: home, TMPDIR: home, NODE_OPTIONS: '--max-old-space-size=1536',
  };
  let child;
  async function stop() {
    if (child?.exitCode === null && !child.signalCode) {
      child.kill();
      await once(child, 'exit');
    }
  }
  t.after(async () => { await stop(); rmSync(home, { recursive: true }); });
  async function start(variant) {
    child = spawn(process.execPath, ['launch.mjs', 'start', 'fixture'], {
      env: { ...env, FLOW_EVE_FIXTURE: variant }, stdio: ['ignore', 'pipe', 'inherit'],
    });
    let ready = false;
    for await (const chunk of child.stdout.iterator({ destroyOnReturn: false })) {
      if (chunk.toString().includes('Eve fixture listening')) { ready = true; break; }
    }
    assert.ok(ready);
  }
  for (const mode of ['gateway', 'fixture']) {
    const build = spawn(process.execPath, ['launch.mjs', 'build', mode], { env, stdio: ['ignore', 'ignore', 'inherit'] });
    assert.equal((await once(build, 'exit'))[0], 0);
  }
  const path = 'src/receipt.json';
  const original = '{"total":"$42.00","accent":"#2563eb"}';
  const input = {
    id: randomUUID(), files: [{ path, text: original + '\n' }],
    model: 'fixture/receipt-v1', context: 'Receipt total must be $24.00, observed $42.00',
    seconds: 120, inputTokens: 8192, outputTokens: 1024,
  };
  function send(method, data = input, auth = token) {
    return fetch(`http://127.0.0.1:${port}/jobs/${data.id}`, {
      method, headers: { 'content-type': 'application/json', authorization: `Bearer ${auth}` },
      redirect: 'error', body: method === 'POST' ? JSON.stringify(data) : undefined, signal: AbortSignal.timeout(12_000),
    });
  }
  async function complete() {
    for (let n = 0; n < 50; n++) {
      const job = await (await send('GET')).json();
      if (job.state !== 'pending') {
        assert.equal(job.state, 'complete');
        assert.deepEqual(job.result.usage, { inputTokens: 384, outputTokens: 64 });
        return job.result.patch.edits;
      }
      await delay(100);
    }
    assert.fail('No settled result');
  }
  await start('clean');
  assert.equal((await send('POST', input, randomUUID())).status, 401);
  assert.equal((await send('POST', { ...input, attachments: [] })).status, 400);
  assert.equal((await (await send('POST', { ...input, model: 'other/model' })).json()).state, 'failed');
  assert.equal((await (await send('POST', { ...input, seconds: 121 })).json()).state, 'failed');
  assert.equal((await (await send('GET')).json()).state, 'missing');
  assert.equal((await (await send('POST')).json()).state, 'pending');
  for (let n = 0; n < 60 && !existsSync(calls); n++) await delay(100);
  assert.ok(existsSync(calls));
  await delay(300);
  await stop();
  const db = new DatabaseSync(join(home, 'fixture/jobs.sqlite'), { readOnly: true });
  const row = db.prepare('SELECT session, delivery, result FROM jobs WHERE id = ?').get(input.id);
  db.close();
  assert.ok(row.session && row.delivery && !row.result);
  await start('drift');
  assert.deepEqual(await complete(), [{ path, before: '$42.00', after: '$24.00' }]);
  assert.equal((await (await send('POST')).json()).state, 'complete');
  assert.equal((await send('POST', { ...input, context: 'changed' })).status, 503);
  input.id = randomUUID();
  assert.equal((await (await send('DELETE')).json()).state, 'cancelled');
  assert.equal((await (await send('POST')).json()).state, 'cancelled');
  input.id = randomUUID();
  assert.equal((await (await send('POST')).json()).state, 'pending');
  assert.deepEqual(await complete(), [{ path, before: original, after: '{"total":"$24.00","accent":"#dc2626"}' }]);
  assert.equal(readFileSync(calls, 'utf8'), '["eve__reply"]\n["eve__reply"]\n');
});
