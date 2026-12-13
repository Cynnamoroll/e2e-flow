import { strict as assert } from 'node:assert'
import { access, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { board } from '@vercel/board'
import { local } from '@vercel/board/backend-local'
import handler from '../pages/api/board.ts'
import { markDevRequest } from '../server/auth.ts'
import { boardStore, localBoard } from '../server/board.ts'
import type { Card, FactoryData } from '../shared/board.ts'

const fields = { title: 'Review checkout', assignee: 'sam', status: 'In review' }
const create = { ...fields, kind: 'Bug', description: 'Synthetic detail', url: '/#issues' }
const workstreamId = 'space-A'
const taskId = 'TASK-1'
const upsert = { action: 'upsert', workstreamId, taskId, ...fields }
const claim = (card: Card) => ({ action: 'claim', workstreamId, id: card.id, revision: card.revision })
const ack = (card: Card) => ({ ...claim(card), ...fields, action: 'ack', taskId })

test('one claim wins, remains bound on restart and rejects replay or a different workstream', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'board-claim-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const store = await localBoard(dir)
  const old = await store.save(create)
  await assert.rejects(store.save(claim(old)), { status: 403 })
  const edit = { id: old.id, revision: old.revision, assignee: '', status: 'To do', factoryOptIn: true }
  const pending = await store.save(edit)
  assert.deepEqual(pending.factory, { state: 'pending' })
  await assert.rejects(store.save(ack(pending)), { status: 409 })
  const attempts = await Promise.allSettled([workstreamId, 'space-B'].map(id =>
    store.save({ ...claim(pending), workstreamId: id })))
  assert.equal(attempts.filter(item => item.status === 'fulfilled').length, 1)
  assert.equal(attempts.find(item => item.status === 'rejected')?.reason.status, 409)
  const [winner] = (await store.list()).cards
  assert.equal(winner.factory?.state, 'claimed')
  const owner = winner.factory!.workstreamId
  assert.ok(owner === workstreamId || owner === 'space-B')
  await store.close()
  const next = await localBoard(dir)
  t.after(() => next.close())
  await assert.rejects(next.save(claim(pending)), { status: 409 })
  await assert.rejects(next.save({ ...claim(winner), workstreamId: owner }), { status: 409 })
  await assert.rejects(next.save({ ...ack(winner), workstreamId: 'another' }), { status: 409 })
  const confirmation = { ...ack(winner), workstreamId: owner }
  const confirmed = await next.save(confirmation)
  assert.deepEqual(confirmed.factory, { state: 'synced', workstreamId: owner, taskId, base: fields })
  assert.equal(confirmed.url, create.url)
  await assert.rejects(next.save(confirmation), { status: 409 })
  await assert.rejects(next.save({ ...ack(confirmed), workstreamId: owner, taskId: 'TASK-2' }), { status: 409 })
  assert.deepEqual((await next.list()).cards, [confirmed])
})

test('scoped upserts deduplicate concurrent creates, stale snapshots cannot overwrite pending fields', async t => {
  const backend = local({ memory: true })
  t.after(() => backend.close())
  const store = boardStore(board({ backend }))
  const [first, retry] = await Promise.all([store.save(upsert), store.save(upsert)])
  assert.equal(first.id, retry.id)
  assert.equal(first.revision, retry.revision)
  assert.deepEqual(first.factory, { state: 'claimed', workstreamId, taskId, base: fields })
  assert.deepEqual(first.factory?.base, fields)
  const other = await store.save({ ...upsert, workstreamId: 'space-B' })
  assert.notEqual(other.id, first.id)
  const paired = await store.save({ ...ack(other), workstreamId: 'space-B' })
  assert.equal(paired.factory?.state, 'synced')
  assert.notEqual(paired.revision, other.revision)
  assert.equal((await store.list()).cards.length, 2)
  const edit = await store.save({ id: first.id, revision: first.revision, assignee: '', status: 'Blocked' })
  assert.equal(edit.factory?.state, 'pending')
  assert.deepEqual(edit.factory?.base, fields)
  assert.deepEqual(await store.save(upsert), edit)
  await assert.rejects(store.save(ack(first)), { status: 409 })
  await assert.rejects(store.save(ack(edit)), { status: 409 })
  const conflict = await store.save({ ...claim(edit), action: 'conflict' })
  assert.equal(conflict.factory?.state, 'conflict')
  const updated = await store.save({ ...ack(conflict), title: 'Check again', status: 'Canceled', assignee: '' })
  assert.equal(updated.title, 'Check again')
  assert.deepEqual(updated.factory?.base, { title: 'Check again', status: 'Canceled', assignee: '' })
  assert.equal(updated.factory?.state, 'synced')
  assert.equal(updated.assignee, '')
})

test('two roots cannot bind the same Factory task, even with matching titles', async t => {
  const backend = local({ memory: true })
  t.after(() => backend.close())
  const store = boardStore(board({ backend }))
  const roots = await Promise.all([1, 2].map(async () => {
    const pending = await store.save({ ...create, factoryOptIn: true })
    return store.save(claim(pending))
  }))
  const results = await Promise.allSettled(roots.map(root => store.save(ack(root))))
  assert.equal(results.filter(item => item.status === 'fulfilled').length, 1)
  assert.equal(results.find(item => item.status === 'rejected')?.reason.status, 409)
  const linked = (await store.list()).cards.filter(c => c.factory?.taskId === taskId)
  assert.equal(linked.length, 1)
  assert.equal((await store.save(upsert)).id, linked[0].id)
})

test('bridge API returns only opted-in projections and rejects unexpected fields', async t => {
  const cwd = process.cwd()
  const dir = await mkdtemp(join(tmpdir(), 'board-api-'))
  process.chdir(dir)
  process.env.VERCEL = '0'
  process.env.E2E_FLOW_BOARD_DIR = join(dir, 'isolated')
  process.env.BOARD_MEMBERS = 'sam,alex'
  t.after(async () => {
    process.chdir(cwd)
    await rm(dir, { recursive: true, force: true })
  })
  async function api(body?: unknown, code = 200) {
    const req = {
      method: body ? 'POST' : 'GET', body, url: body ? '/api/board' : '/api/board?factory=1',
      headers: { host: 'localhost', origin: 'http://localhost', 'content-type': 'application/json' },
      socket: { remoteAddress: '127.0.0.1' },
    }
    let status = 0
    let data: unknown
    const res = {
      setHeader() {},
      status(value: number) { status = value; return this },
      json(value: unknown) { data = value },
    }
    markDevRequest(req as never)
    await handler(req as never, res as never)
    assert.equal(status, code)
    return data
  }
  await api(create)
  await access(join(dir, 'isolated/local.db'))
  await assert.rejects(access(join(dir, '.e2e-flow/board')), { code: 'ENOENT' })
  assert.deepEqual(await api(), { source: 'Local', cards: [] })
  const { card } = await api({ ...create, factoryOptIn: true }) as { card: Card }
  const projection = await api() as FactoryData
  const keys = ['assignee', 'factory', 'id', 'revision', 'status', 'title']
  assert.deepEqual(Object.keys(projection).sort(), ['cards', 'source'])
  assert.equal(projection.cards.length, 1)
  assert.deepEqual(Object.keys(projection.cards[0]).sort(), keys)
  for (const patch of [{ extra: 'unexpected' }, { workstreamId: '../bad' }, { action: 'run' }]) {
    await api({ ...claim(card), ...patch }, 400)
  }
  const { card: winner } = await api(claim(card)) as { card: Card }
  assert.deepEqual(Object.keys(winner).sort(), keys)
  await api(claim(card), 409)
  await api({ ...ack(winner), assignee: 'elsewhere' }, 400)
  await api({ ...ack(winner), taskId: 'invalid' }, 400)
  const { card: linked } = await api(ack(winner)) as { card: Card }
  assert.deepEqual(Object.keys(linked).sort(), keys)
  assert.deepEqual((await api() as FactoryData).cards, [linked])
})
