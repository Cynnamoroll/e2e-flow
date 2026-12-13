import { strict as assert } from 'node:assert'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { board } from '@vercel/board'
import { local } from '@vercel/board/backend-local'
import { boardStore, localBoard } from '../server/board.ts'
import { channel } from '../shared/board.ts'
import handler from '../pages/api/board.ts'
import { markDevRequest } from '../server/auth.ts'

const bug = {
  kind: 'Bug', title: 'Confirm order', description: 'Button was disabled.',
  url: '/?run=sample&step=2', assignee: 'alex', status: 'To do',
}

test('assignment, bug details and state survive reopening a filesystem Board', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'flow-board-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const first = await localBoard(dir, 'alex, @sam')
  const card = await first.save(bug)
  assert.deepEqual(card, { ...bug, id: card.id, revision: card.revision })
  assert.deepEqual((await first.list()).cards, [card])
  await first.close()
  const next = await localBoard(dir, 'alex,sam')
  t.after(() => next.close())
  assert.deepEqual(await next.list(), { members: ['alex', 'sam'], cards: [card] })
  const assigned = await next.save({ ...card, assignee: 'sam', status: 'In progress' })
  assert.equal(assigned.assignee, 'sam')
  assert.equal(assigned.status, 'In progress')
  await assert.rejects(next.save(card), { status: 409 })
  const done = await next.save({ ...assigned, assignee: '', status: 'Done' })
  assert.equal(done.assignee, '')
  assert.equal(done.status, 'Done')
  assert.deepEqual((await next.list()).cards, [done])
})

test('hosted message roots support assignment, status changes and revision checks', async t => {
  const backend = local({ memory: true })
  t.after(() => backend.close())
  const client = board({ backend })
  const localCard = await boardStore(client).save(bug)
  const hostedId = `msg_${crypto.randomUUID()}_1`
  // SQLite allocates numeric IDs. Translate only the ID at the SDK boundary.
  const store = boardStore({
    ...client,
    async thread(id) {
      assert.equal(id, hostedId)
      const thread = await client.thread(localCard.id)
      return { ...thread, message: { ...thread.message, id: hostedId } }
    },
    async label(id, changes) {
      assert.equal(id, hostedId)
      return client.label(localCard.id, changes)
    },
  })
  const update = { id: hostedId, revision: localCard.revision, assignee: 'demo-reviewer', status: 'In progress' }
  const saved = await store.save(update)
  assert.equal(saved.id, hostedId)
  assert.equal(saved.assignee, update.assignee)
  assert.equal(saved.status, update.status)
  assert.notEqual(saved.revision, update.revision)
  assert.equal(saved.url, bug.url)
  await assert.rejects(store.save(update), { status: 409 })
  for (const id of [hostedId.replace(/_1$/, '_2'), 'msg_invalid_1', `${hostedId}/other`, '../1']) {
    await assert.rejects(store.save({ ...update, id }), { status: 400 })
  }
})

test('only app tasks in the designated channel are visible or editable', async t => {
  const backend = local({ memory: true })
  t.after(() => backend.close())
  const client = board({ backend })
  const store = boardStore(client, 'alex')
  const foreign = await client.tasks.create('elsewhere', { text: 'Unrelated', labels: { 'flow-app': 'v1' } })
  const native = await client.tasks.create(channel, 'Unmanaged')
  for (const { task } of [foreign, native]) {
    await assert.rejects(store.save({ ...bug, id: task.id, revision: 'x' }), { status: 404 })
  }
  for (const fields of [
    { title: '' }, { title: 'a\nb' }, { assignee: 'outsider' }, { assignee: 'bad handle' },
    { status: 'unknown' }, { kind: 'Ticket' }, { description: '', url: '' },
    { url: 'javascript:alert(1)' }, { url: '//outside.example' }, { url: '/\\outside.example' },
    { url: 'https://user@example.org' }, { description: 'a'.repeat(3001) },
  ]) await assert.rejects(store.save({ ...bug, ...fields }), { status: 400 })
  assert.deepEqual((await store.list()).cards, [])
  await store.save({ ...bug, description: '', url: 'https://example.org/bugs/1' })
  await store.save({ ...bug, url: undefined })
  assert.equal((await store.list()).cards.length, 2)
})

test('Board handler rejects unauthorized requests before opening a store', async () => {
  for (const request of [
    { method: 'GET', headers: { authorization: 'Bearer invalid' } },
    { method: 'POST', headers: { origin: 'https://example.org', 'content-type': 'application/json' } },
    { method: 'POST', headers: { origin: 'http://localhost' } },
  ]) {
    const req = { ...request, headers: { ...request.headers, host: 'localhost' }, socket: { remoteAddress: '127.0.0.1' } }
    let status = 0
    const res = {
      setHeader(key: string, value: string) { assert.equal(value, 'private, no-store') },
      status(value: number) { status = value; return this },
      json() {},
    }
    markDevRequest(req as never)
    await handler(req as never, res as never)
    assert.equal(status, 403)
  }
})

test('all pages load and concurrent edits cannot silently overwrite each other', async t => {
  const backend = local({ memory: true })
  t.after(() => backend.close())
  const client = board({ backend })
  const store = boardStore(client)
  await client.tasks.createMany(channel, Array.from({ length: 50 }, (_, i) => ({
    text: `Work ${i}`, labels: { 'flow-app': 'v1', 'flow-rev': `rev${i}` },
  })))
  const card = await store.save({ ...bug, kind: 'Task', assignee: 'team.member' })
  const { cards } = await store.list()
  assert.equal(cards.length, 51)
  assert.equal(new Set(cards.map(card => card.id)).size, 51)
  assert.equal(cards[0].id, card.id)
  const results = await Promise.allSettled(['In progress', 'Blocked'].map(status =>
    store.save({ ...card, status })))
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1)
  const conflict = results.find(result => result.status === 'rejected')
  assert.equal(conflict?.reason.status, 409)
})
