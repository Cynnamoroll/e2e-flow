import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { board } from '@vercel/board'
import { local } from '@vercel/board/backend-local'
import handler from '../pages/api/board.ts'
import { markDevRequest } from '../server/auth.ts'
import { ensureFailureBugs, fileFailureBugs } from '../server/auto-bugs.ts'
import { boardStore, openBoard } from '../server/board.ts'
import { publishRun } from '../server/bug-delivery.ts'
import { encode, runKey } from '../server/history.ts'
import { openStore } from '../server/storage.ts'
import type { Run, Step } from '../shared/schema.ts'

let dir: string
before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'auto-bugs-'))
  process.env.VERCEL = '0'
  process.env.BOARD_MEMBERS = 'alex'
  process.env.E2E_FLOW_BOARD_DIR = join(dir, 'board')
  process.env.E2E_FLOW_STORE_DIR = join(dir, 'store')
})

after(async () => {
  const store = await openBoard()
  if (store.source === 'Local') await store.close()
  await rm(dir, { recursive: true, force: true })
})

const error = 'expect.toHaveText failed: private value $123'
const failed: Step = { name: 'private element', status: 'failed', durationMs: 1, checkpoints: [], error }
const passed: Step = { name: 'private selector', status: 'passed', durationMs: 1, checkpoints: [] }
const checkpoint = { name: 'private screen', error: 'private probe error', screenshot: 'a'.repeat(64) }

function report(id: string, steps: Step[] = [failed]): Run {
  return {
    version: 1, id, startedAt: '2026-01-01T00:00:00Z', durationMs: 10, status: 'failed',
    project: 'private project', flows: [{
      id: 'private-id', name: 'private flow', status: 'failed',
      attempts: [{ status: 'failed', durationMs: 10, error, steps }],
    }],
  }
}

async function cards(id: string) {
  const { cards } = await (await openBoard()).list()
  return cards.filter(c => new URLSearchParams(c.url?.split('?')[1]).get('run') === id)
}

test('nested checkpoint evidence wins; other identical failures and attempts keep exact review links', async () => {
  const run = report('nested', [
    { ...passed, checkpoints: [checkpoint, checkpoint] },
    { ...failed, error: undefined, checkpoints: [checkpoint] },
    { ...passed, name: 'browser.evaluate' },
    { ...passed, name: 'flow-checkpoint', screenshot: checkpoint.screenshot },
    failed, failed, failed,
    { ...failed, checkpoints: [checkpoint] }, failed,
  ])
  run.flows[0].attempts.push({ ...run.flows[0].attempts[0], steps: [failed] })
  run.flows.push({ ...run.flows[0], attempts: [run.flows[0].attempts[1]] })
  await Promise.all([ensureFailureBugs(run), ensureFailureBugs(run)])
  const actual = await cards(run.id)
  assert.deepEqual(actual.map(c => c.url).sort(),
    [2, 6, 7, 8, 9, 10, 11].map(i => `/#issues?run=nested&step=${i}`).sort())
  for (const c of actual) {
    assert.match(c.title, /^Web failure · Flow \d+ · Attempt \d+ · Step \d+$/)
    assert.equal(c.kind, 'Bug')
    assert.equal(c.description, '')
    assert.equal(c.assignee, '')
    assert.equal(c.status, 'To do')
    assert.equal(c.factory, undefined)
  }
  assert.doesNotMatch(JSON.stringify(actual), /private|\$123|a{64}/)
  const edited = await (await openBoard()).save({ ...actual[0], status: 'Done', assignee: 'alex', factoryOptIn: true })
  await ensureFailureBugs(run)
  assert.deepEqual(await cards(run.id), [edited, ...actual.slice(1)])
})

test('native failed wrappers defer to their own children, not unrelated identical assertions', async () => {
  const wrapper = (index: number, parent?: number): Step => ({
    ...failed, error: undefined, native: { kind: 'step', index, parent },
  })
  const assertion = (index: number, parent?: number): Step => ({
    ...failed, native: { kind: 'assertion', index, parent },
  })
  const run = report('structural', [
    wrapper(0), wrapper(1, 0), assertion(2, 1),
    assertion(3), assertion(4),
    { ...wrapper(5), error }, assertion(6, 5),
    wrapper(7), assertion(8),
    { ...wrapper(9), checkpoints: [checkpoint] }, assertion(10, 9), assertion(11, 9),
    { ...wrapper(12), checkpoints: [checkpoint] }, assertion(13),
  ])
  await ensureFailureBugs(run)
  assert.deepEqual((await cards(run.id)).map(c => c.url).sort(),
    [2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 13].map(i => `/#issues?run=structural&step=${i}`).sort())
  const legacy = report('unproven', [{ ...failed, error: undefined }, failed])
  await ensureFailureBugs(legacy)
  assert.equal((await cards(legacy.id)).length, 2)
})

test('a checkpoint keeps the link through nested test.step failures once per attempt', async () => {
  const group = (index: number, parent?: number): Step => ({
    ...failed, error: undefined, native: { kind: 'step', api: 'test.step', index, parent },
  })
  const assertion = (index: number, parent: number): Step => ({
    ...failed, native: { kind: 'assertion', api: 'expect.toHaveText', index, parent },
  })
  const run = report('mixed', [
    { ...group(0), checkpoints: [checkpoint] },
    { ...passed, name: 'browser.evaluate' },
    { ...passed, name: 'flow-checkpoint', screenshot: checkpoint.screenshot },
    group(3, 0), assertion(4, 3),
  ])
  const [attempt] = run.flows[0].attempts
  run.flows[0].attempts.push({ ...attempt, steps: [
    { ...group(0), checkpoints: [checkpoint] },
    group(1, 0), group(2, 1), assertion(3, 2), assertion(4, 2),
    { ...group(5), error }, group(6, 5), assertion(7, 6),
    { ...group(8), checkpoints: [checkpoint] }, group(9, 8),
    { ...assertion(10, 9), error: 'independent error' },
    assertion(11, 0),
  ] })
  await ensureFailureBugs(run)
  assert.deepEqual((await cards(run.id)).map(c => c.url).sort(),
    [0, 5, 9, 10, 12, 13, 15, 16].map(i => `/#issues?run=mixed&step=${i}`).sort())
})

test('no passing or flaky runs, no probe-only bugs, no invented step links', async () => {
  for (const status of ['passed', 'flaky'] as const) {
    assert.equal(await fileFailureBugs({ ...report(status), status }, async () => assert.fail('unexpected Board')), 0)
  }
  const run = report('no-steps', [])
  await ensureFailureBugs(run)
  assert.deepEqual((await cards(run.id)).map(c => c.url), ['/#issues?run=no-steps&step=0'])
  await ensureFailureBugs({ ...report('no-flows'), flows: [] })
  assert.deepEqual((await cards('no-flows')).map(c => c.url), ['/#runs?run=no-flows'])
})

test('partial Board outage reports pending; retry preserves the manifest and existing human work', async () => {
  const run = report('outage', [failed, failed])
  const files = openStore()
  const store = await openBoard()
  async function offline(run: Run) {
    await fileFailureBugs(run, async () => ({
      ...store, async ensureBug(title, url) {
        if (url.endsWith('step=1')) throw new Error('Board offline')
        await store.ensureBug(title, url)
      },
    }))
  }
  assert.deepEqual(await publishRun(files, run, offline), { runId: run.id, created: true, boardPending: true })
  assert.deepEqual(await files.read(runKey(run.id)), encode(run))
  const partial = await cards(run.id)
  assert.equal(partial.length, 1)
  const edited = await store.save({ ...partial[0], status: 'Blocked', assignee: 'alex' })
  assert.deepEqual(await publishRun(files, run), { runId: run.id, created: false })
  const done = await cards(run.id)
  assert.equal(done.length, 2)
  assert.deepEqual(done.find(c => c.id === edited.id), edited)
  assert.deepEqual(await files.read(runKey(run.id)), encode(run))
})

test('SDK duplicate response requires a matching posted task; collisions are not acknowledged', async t => {
  const backend = local({ memory: true })
  t.after(() => backend.close())
  const client = board({ backend })
  const store = boardStore(client)
  const url = '/#issues?run=collision&step=0'
  await store.ensureBug('Web failure', url)
  const duplicate = boardStore({
    ...client,
    tasks: { ...client.tasks, async create() { throw Object.assign(new Error(), { code: 'duplicate_id' }) } },
  })
  await duplicate.ensureBug('Web failure', url)
  const [original] = (await store.list()).cards
  await client.label(original.id, { set: { 'flow-failure': 'other' } })
  await assert.rejects(duplicate.ensureBug('Web failure', url), { status: 409 })
  assert.equal((await store.list()).cards.length, 1)
})

async function post(body: unknown, headers = {}, url = '/api/board') {
  const req = {
    method: 'POST', url, body, socket: { remoteAddress: '127.0.0.1' },
    headers: { host: 'localhost', origin: 'http://localhost', 'content-type': 'application/json', ...headers },
  }
  const result = { status: 0, body: undefined as unknown }
  const res = {
    setHeader(key: string, value: string) { assert.equal(value, 'private, no-store') },
    status(status: number) { result.status = status; return this },
    json(body: unknown) { result.body = body },
  }
  markDevRequest(req as never)
  await handler(req as never, res as never)
  return result
}

test('backfill is team-only, same-origin and limited to one exact stored manifest', async () => {
  const run = report('recover', [passed, failed])
  const files = openStore()
  await files.create(runKey(run.id), encode(run))
  await files.create(runKey('unrelated'), encode(report('unrelated')))
  await files.create(runKey('wrong-id'), encode(run))
  const body = { action: 'backfillFailures', runId: run.id }
  for (const headers of [
    { origin: undefined }, { origin: 'https://example.org' }, { 'content-type': 'text/plain' },
    { authorization: 'Bearer uploader' }, { 'x-vercel-protection-bypass': 'bypass' },
  ]) assert.equal((await post(body, headers)).status, 403)
  for (const extra of [{ run }, { runId: '../recover' }, { assignee: 'alex' }, { factoryOptIn: true }]) {
    assert.equal((await post({ ...body, ...extra })).status, 400)
  }
  assert.equal((await post(body, {}, '/api/board?factory=1')).status, 400)
  assert.equal((await post({ ...body, runId: 'missing' })).status, 404)
  assert.equal((await post({ ...body, runId: 'wrong-id' })).status, 503)
  assert.deepEqual(await cards(run.id), [])
  for (let i = 0; i < 2; i++) assert.deepEqual(await post(body), { status: 200, body: { count: 1 } })
  assert.deepEqual((await cards(run.id)).map(c => c.url), ['/#issues?run=recover&step=1'])
  assert.deepEqual(await cards('unrelated'), [])
})
