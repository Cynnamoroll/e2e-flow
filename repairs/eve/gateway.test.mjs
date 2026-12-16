import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createGateway } from '@ai-sdk/gateway';
import { gatewayFetch } from './agent/transport.mjs';
import { jobs, ledger } from './jobs.mjs';
import { outputSchema, patch, request } from './protocol.mjs';

test('actual Gateway SDK limits its outgoing request; a lost response cannot authorize another call', async t => {
  const home = mkdtempSync(join(tmpdir(), 'gateway-'));
  process.env.EVE_LEDGER = join(home, 'jobs.sqlite');
  const db = ledger(process.env.EVE_LEDGER);
  t.after(() => { db.close(); rmSync(home, { recursive: true }); });
  const model = 'example/receipt';
  const insert = (name, limit = 8192, deadline = Date.now() + 10_000) => {
    db.prepare(`INSERT INTO jobs(id,state,model,session,deadline,inputTokens,outputTokens)
      VALUES (?,'pending',?,?,?,?,?)`).run(randomUUID(), model, name, deadline, limit, 1024);
  };
  const sent = [];
  const fake = async (url, init) => {
    sent.push({ url, body: JSON.parse(init.body), signal: init.signal, redirect: init.redirect });
    throw new Error('No network');
  };
  const invoke = (name, tools = [{ type: 'function', name: 'eve__reply', inputSchema: outputSchema }]) =>
    createGateway({ apiKey: randomUUID(), fetch: gatewayFetch(name, model, fake) })(model)
      .doStream({ prompt: [{ role: 'user', content: [{ type: 'text', text: 'synthetic' }] }], tools });
  insert('one');
  insert('too-small', 100);
  insert('late', 8192, Date.now() - 1);
  insert('tool');
  await assert.rejects(invoke('one'));
  await assert.rejects(invoke('one'));
  await assert.rejects(invoke('unknown'));
  await assert.rejects(invoke('too-small'));
  await assert.rejects(invoke('late'));
  await assert.rejects(invoke('tool', [{ type: 'function', name: 'file', inputSchema: {} }]));
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, 'https://ai-gateway.vercel.sh/v4/ai/language-model');
  assert.equal(sent[0].body.maxOutputTokens, 1024);
  assert.equal(sent[0].redirect, 'error');
  assert.ok(sent[0].signal instanceof AbortSignal);
});

test('missing delivery ACK, duplicate, cancellation, mismatched ID payload and quotas', async () => {
  const db = ledger(':memory:');
  const input = request.parse({
    id: randomUUID(), context: 'Synthetic', files: [{ path: 'src/receipt.json', text: '$42.00' }],
    model: 'example/receipt', inputTokens: 8192, outputTokens: 1024, seconds: 120,
  });
  let sends = 0;
  const session = {
    id: randomUUID(), async send() { sends++; throw new Error('Lost ACK'); }, async cancel() {},
  };
  const runner = jobs(db, { sessions: { create: async () => ({ session }), attach: () => session } },
    { ...input, jobsPerDay: 1 });
  await assert.rejects(runner.start(input));
  assert.equal((await runner.start(input)).state, 'pending');
  await assert.rejects(runner.start({ ...input, context: 'Different' }));
  assert.equal((await runner.start({ ...input, id: randomUUID() })).state, 'failed');
  assert.equal((await runner.cancel(input.id)).state, 'cancelled');
  assert.equal((await runner.start(input)).state, 'cancelled');
  assert.equal(sends, 1);
  db.close();
});

test('strict response shape and UTF-8 bounds', () => {
  const edit = { path: 'src/receipt.json', before: '$42.00', after: '$24.00' };
  for (const value of [
    { edits: [] }, { edits: [edit, edit] }, { edits: [edit], passed: true },
    { edits: [{ ...edit, path: '../test.json' }] }, { edits: [{ ...edit, after: 'é'.repeat(2049) }] },
  ]) assert.equal(patch.safeParse(value).success, false);
});
