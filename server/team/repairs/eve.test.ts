import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import test from 'node:test';
import { eve } from './eve.ts';

test('only loopback origins and strong service tokens', () => {
  for (const url of ['http://localhost:3000', 'http://127.0.0.1:65536', 'http://127.0.0.1:3333/proxy',
    'https://example.com', 'http://127.0.0.1:1234?redirect=x']) {
    assert.throws(() => eve({ url, token: randomUUID() }));
  }
  assert.throws(() => eve({ url: 'http://127.0.0.1:3333', token: 'weak' }));
});

test('bounded, authenticated Eve requests do not follow redirects or repeat ambiguous submissions', async t => {
  const token = randomUUID();
  const id = randomUUID();
  const seen: string[] = [];
  const input = {
    id, model: 'fixture/receipt-v1', inputTokens: 8192, outputTokens: 1024, seconds: 120,
    context: 'Receipt total', files: [{ path: 'src/receipt.json', text: '$42.00' }],
  };
  const result = {
    patch: { edits: [{ path: input.files[0].path, before: '$42.00', after: '$24.00' }] },
    usage: { inputTokens: 384, outputTokens: 64 },
  };
  let answer = JSON.stringify({ id, state: 'complete', result });
  let redirect = false;
  const server = createServer((req, res) => {
    assert.equal(req.headers.authorization, `Bearer ${token}`);
    seen.push(`${req.method} ${req.url}`);
    if (redirect) return res.writeHead(307, { location: '/redirect' }).end();
    res.writeHead(200, { 'content-type': 'application/json' }).end(answer);
  }).listen(0, '127.0.0.1');
  t.after(() => { server.close(); });
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const provider = eve({ url: `http://127.0.0.1:${address.port}`, token });
  const signal = AbortSignal.timeout(5000);
  assert.deepEqual(await provider.start(input, signal), { state: 'complete', result });
  await provider.cancel(id, signal);
  await assert.rejects(provider.start({ ...input, context: '🌙'.repeat(300) }, signal));
  await assert.rejects(provider.start(input, AbortSignal.abort()));
  assert.deepEqual(seen, [`POST /jobs/${id}`, `DELETE /jobs/${id}`]);
  for (answer of [
    'x'.repeat(240000), JSON.stringify({ id: randomUUID(), state: 'failed' }),
    JSON.stringify({ id, state: 'complete', result: { ...result, extra: true } }),
    JSON.stringify({ id, state: 'complete', result: { ...result, patch: { edits: [] } } }),
    JSON.stringify({ id, state: 'complete', result: { ...result, usage: { inputTokens: -1, outputTokens: 9 } } }),
  ]) await assert.rejects(provider.status(id, signal), { message: 'Could not confirm Eve job status.' });
  redirect = true;
  await assert.rejects(provider.start(input, signal));
  assert.equal(seen.length, 8);
});
