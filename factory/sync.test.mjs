import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import { board } from '@vercel/board'
import { local } from '@vercel/board/backend-local'
import { boardStore, factoryCard, localBoard } from '../server/board.ts'
import { browserRequest, desktop } from './browser.mjs'
import { run } from './sync.mjs'

const host = 'dashboard.example.com'
const origin = `https://${host}`
const workstreamId = 'demo'
const draft = { title: 'Check checkout', assignee: 'ana', status: 'To do', kind: 'Task', factoryOptIn: true }
const task = { id: 'TASK-1', title: draft.title, status: 'todo', assignee: draft.assignee }
const ref = ({ id, revision }) => ({ id, revision })
const apply = { host, apply: true }

function tab(body, fetch, location = new URL(`${origin}/#board`)) {
  const window = {}
  window.top = window
  return runInNewContext(browserRequest(origin, body), { location, window, fetch })
}

function fixture(t) {
  const backend = local({ memory: true })
  t.after(() => backend.close())
  const store = boardStore(board({ backend }))
  const writes = []
  const transport = async body => {
    const response = await tab(body, async (url, init) => {
      assert.equal(init.redirect, 'error')
      assert.equal(init.mode, 'same-origin')
      assert.equal(init.credentials, 'same-origin')
      assert.equal(init.cache, 'no-store')
      assert.equal(url, origin + (body ? '/api/board' : '/api/board?factory=1'))
      if (body) {
        assert.equal(init.method, 'POST')
        assert.deepEqual(JSON.parse(init.body), body)
        writes.push(body.action)
        return Response.json({ card: await store.save(JSON.parse(init.body)) })
      }
      const { cards } = await store.list()
      return Response.json({ source: 'Vercel', cards: cards.filter(c => c.factory).map(factoryCard) })
    })
    assert.equal(response.status, 200)
    return JSON.parse(JSON.stringify(response.data))
  }
  const act = (request, overrides = {}) => run({ workstreamId, ...request }, { ...apply, transport, ...overrides })
  const list = async () => (await act({ action: 'list' })).cards
  return { act, list, store, writes }
}

test('preview, concurrent claim, verified readback, replay and loop suppression', async t => {
  const { act, list, store, writes } = fixture(t)
  await store.save({ ...draft, factoryOptIn: false })
  const first = await store.save({ ...draft, description: 'Board only', url: '/#issues' })
  assert.deepEqual(await list(), [factoryCard(first)])
  const request = { action: 'claim', ...ref(first) }
  assert.equal((await act(request, { apply: false })).kind, 'Preview')
  assert.deepEqual(writes, [])
  const race = await Promise.allSettled([act(request), act(request)])
  assert.equal(race.filter(r => r.status === 'rejected').length, 1)
  const winner = race.find(r => r.status === 'fulfilled').value
  assert.equal(winner.kind, 'CreateTask')
  assert.deepEqual(winner.args, {
    title: draft.title, status: 'todo', fields: { boardAssignee: 'ana' },
    links: [{ url: { url: `${origin}/#board?card=${first.id}`, label: 'Team Board' } }],
  })
  assert.doesNotMatch(JSON.stringify(winner), /Board only|#issues/)
  const [claimed] = await list()
  assert.equal(claimed.factory.state, 'claimed')
  await assert.rejects(act({ ...request, ...ref(claimed) }), /Conflict/)
  await assert.rejects(act({ ...winner.ack, task }), /Conflict/)
  const readback = { ...task, cardId: first.id }
  await assert.rejects(act({ ...winner.ack, task: { ...readback, status: 'done' } }), /Conflict/)
  const ack = { ...winner.ack, task: readback }
  assert.equal((await act(ack, { apply: false })).kind, 'Preview')
  assert.equal((await list())[0].factory.state, 'claimed')
  const synced = await act(ack)
  assert.equal(synced.kind, 'Synced')
  await assert.rejects(act(ack), /Conflict/)
  assert.equal((await act({ action: 'sync', ...ref(synced), task: readback })).kind, 'Unchanged')
  assert.equal(writes.filter(a => a === 'ack').length, 1)
  assert.deepEqual((await act({ action: 'list', workstreamId: 'another' })).cards, [])
})

test('competing workstreams cannot claim or acknowledge each other’s card', async t => {
  const { act, store } = fixture(t)
  const first = await store.save(draft)
  const aliases = ['team-a', 'team-b']
  const results = await Promise.allSettled(aliases.map(workstreamId =>
    act({ action: 'claim', ...ref(first), workstreamId })))
  const winners = results.filter(r => r.status === 'fulfilled')
  assert.equal(winners.length, 1)
  const { ack } = winners[0].value
  const loser = aliases.find(alias => alias !== ack.workstreamId)
  const linked = { ...task, cardId: first.id }
  await assert.rejects(act({ ...ack, workstreamId: loser, task: linked }), /Conflict/)
  await assert.rejects(act({ action: 'claim', ...ref(ack), workstreamId: loser }), /Conflict/)
  assert.equal((await act({ ...ack, task: linked })).kind, 'Synced')
  const cards = (await store.list()).cards
  assert.equal(cards.length, 1)
  assert.equal(cards[0].factory.workstreamId, ack.workstreamId)
})

test('explicit legacy pair, disjoint edits, conflicts and approved resolution', async t => {
  const { act, list, store } = fixture(t)
  const legacy = await store.save({ ...draft, title: 'Tracker 1: Check checkout' })
  const pair = { action: 'pair', ...ref(legacy), task }
  assert.equal((await act(pair)).kind, 'Conflict')
  assert.equal((await list())[0].factory.state, 'pending')
  const plan = await act({ ...pair, prefer: 'factory' })
  assert.equal(plan.kind, 'UpdateTask')
  assert.deepEqual(Object.keys(plan.args), ['taskId', 'addLinks'])
  const linked = { ...task, cardId: legacy.id }
  const saved = await act({ ...plan.ack, task: linked })
  const edit = await store.save({ ...ref(saved), assignee: '', status: 'In progress' })
  const renamed = { ...linked, title: 'Verify confirmation' }
  const merge = await act({ action: 'sync', ...ref(edit), task: renamed })
  assert.deepEqual(merge.args, { taskId: task.id, status: 'in_progress', fields: { boardAssignee: '' } })
  const merged = { ...renamed, status: 'in_progress', assignee: '' }
  const synced = await act({ ...merge.ack, task: merged })
  const [record] = await list()
  assert.equal(record.title, renamed.title)
  assert.equal(record.status, 'In progress')
  assert.equal(record.assignee, '')
  const change = await store.save({ ...ref(synced), status: 'Done', assignee: '' })
  const divergent = { ...merged, status: 'in_review' }
  assert.equal((await act({ action: 'sync', ...ref(change), task: divergent })).kind, 'Conflict')
  const [conflict] = await list()
  assert.equal(conflict.factory.state, 'conflict')
  const resolve = await act({ action: 'sync', ...ref(conflict), task: divergent, prefer: 'factory' })
  assert.equal(resolve.kind, 'VerifyTask')
  await act({ ...resolve.ack, task: divergent })
  assert.equal((await list())[0].status, 'In review')
})

test('Factory first: one card, link recovery and stale proposal rejection', async t => {
  const { act, list, store } = fixture(t)
  const approved = { ...task, title: `Don't interpolate: "); throw Error("x") //`, status: 'canceled' }
  const publish = { action: 'publish', task: approved }
  assert.equal((await act(publish, { apply: false })).kind, 'Preview')
  assert.deepEqual(await list(), [])
  const plan = await act(publish)
  assert.equal(plan.kind, 'UpdateTask')
  await assert.rejects(act(publish), /already linked/)
  const [card] = await list()
  assert.equal(card.title, approved.title)
  assert.equal(card.status, 'Canceled')
  assert.equal(card.factory.state, 'claimed')
  const taskWithLink = { ...approved, cardId: card.id }
  const recovery = await act({ action: 'sync', ...ref(card), task: approved })
  assert.deepEqual(recovery.args, plan.args)
  await store.save({ ...ref(card), status: 'Done', assignee: 'alex' })
  await assert.rejects(act({ ...plan.ack, task: taskWithLink }), /Conflict/)
  assert.equal((await list()).length, 1)
  assert.equal((await list())[0].factory.state, 'pending')
  const [pending] = await list()
  await assert.rejects(act({ action: 'sync', ...ref(pending), task: { ...taskWithLink, cardId: '999' } }))
  await assert.rejects(act({ action: 'sync', ...ref(pending), task: { ...taskWithLink, id: 'TASK-2' } }))
})

test('blocked, unapproved, unprojected, destructive and wrong-origin requests fail closed', async t => {
  const { act, store, writes } = fixture(t)
  const blocked = await store.save({ ...draft, status: 'Blocked' })
  assert.equal((await act({ action: 'claim', ...ref(blocked) })).kind, 'Conflict')
  const excluded = await store.save({ ...draft, factoryOptIn: false })
  await assert.rejects(act({ action: 'claim', ...ref(excluded) }), /Conflict/)
  await assert.rejects(act({ action: 'publish', task: { ...task, notes: 'not accepted' } }))
  await assert.rejects(act({ action: 'publish', task: { ...task, title: 'x'.repeat(161) } }))
  await assert.rejects(act({ action: 'delete', ...ref(blocked) }))
  await assert.rejects(act({ action: 'list' }, { host: 'other.example.com/path' }))
  await assert.rejects(act({ action: 'list' }, { transport: async () => ({ source: 'Local', cards: [] }) }))
  for (const url of ['https://other.example.com/#board', `${origin}/#runs`, `http://${host}/#board`]) {
    assert.equal((await tab(null, () => assert.fail('Unexpected fetch'), new URL(url))).status, 0)
  }
  assert.deepEqual(writes, [])
})

test('CLI with no desktop environment reports offline without falling back to a browser', () => {
  const result = spawnSync(process.execPath, ['factory/sync.mjs', host], {
    input: JSON.stringify({ action: 'list', workstreamId }), encoding: 'utf8', env: {},
  })
  assert.equal(result.status, 1)
  assert.match(JSON.parse(result.stderr).error, /Offline/)
  assert.equal(result.stdout, '')
})

test('browser transport uses the assigned desktop and suppresses untrusted diagnostics', () => {
  const env = { FACTORY_DESKTOP_CDP_PORT: 'test', AGENT_BROWSER_CDP: 'assigned', AGENT_BROWSER_SESSION: 'fixture' }
  const data = { source: 'Vercel', cards: [] }
  const exec = (command, args, options) => {
    assert.equal(command, 'agent-browser')
    assert.deepEqual(args, ['--cdp', 'assigned', '--json', 'eval', '--stdin'])
    assert.equal(options.input, browserRequest(origin))
    return JSON.stringify({ success: true, data: { result: { status: 200, data } } })
  }
  assert.deepEqual(desktop(origin, exec, env)(), data)
  assert.throws(desktop(origin, () => { throw new Error('Not for output') }, env),
    e => e.message.includes('Offline') && !e.message.includes('Not for output'))
  const stale = () => JSON.stringify({ success: true, data: { result: { status: 409 } } })
  assert.throws(desktop(origin, stale, env), /Conflict/)
})

test('recovery never creates another task, and Factory-only edits wait for explicit confirmation', async t => {
  const { act, store, list } = fixture(t)
  const first = await store.save(draft)
  await act({ action: 'claim', ...ref(first) })
  const [claimed] = await list()
  const linked = { ...task, cardId: claimed.id }
  const recovery = await act({ action: 'pair', ...ref(claimed), task: linked })
  assert.equal(recovery.kind, 'VerifyTask')
  const saved = await act({ ...recovery.ack, task: linked })
  const changed = { ...linked, title: 'Confirm new summary', status: 'done', assignee: 'sam' }
  const sync = { action: 'sync', ...ref(saved), task: changed }
  const preview = await act(sync, { apply: false })
  assert.equal(preview.kind, 'Preview')
  assert.ok(!('ack' in preview.proposal))
  const verify = await act(sync)
  assert.equal(verify.kind, 'VerifyTask')
  assert.equal((await list())[0].title, draft.title)
  await assert.rejects(act({ ...verify.ack, task: linked }), /Conflict/)
  await act({ ...verify.ack, task: changed })
  assert.deepEqual((await list())[0].factory.base, { title: changed.title, status: 'Done', assignee: 'sam' })
})

test('CLI publishes, verifies and reconciles through the Board handler and filesystem SDK', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'board-cli-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const tab = new URL('./fixtures/tab.mjs', import.meta.url)
  await writeFile(join(dir, 'agent-browser'), `#!${process.execPath}\nimport(${JSON.stringify(tab.href)})\n`,
    { mode: 0o700 })
  function cli(input, expected = 0) {
    const child = spawnSync(process.execPath, ['factory/sync.mjs', host, '--apply'], {
      input: JSON.stringify({ workstreamId, ...input }), encoding: 'utf8', timeout: 20_000,
      env: {
        PATH: dir, NODE_OPTIONS: `--import=${import.meta.resolve('tsx')}`, TEST_BOARD_DIR: dir,
        VERCEL: '0', FACTORY_DESKTOP_CDP_PORT: 'fixture', AGENT_BROWSER_CDP: 'fixture',
        AGENT_BROWSER_SESSION: 'fixture',
      },
    })
    assert.equal(child.status, expected, child.stderr)
    return JSON.parse(child.stderr || child.stdout)
  }
  const publish = cli({ action: 'publish', task })
  assert.equal(publish.kind, 'UpdateTask')
  const [card] = cli({ action: 'list' }).cards
  assert.equal(card.factory.state, 'claimed')
  assert.equal(card.factory.taskId, task.id)
  const linked = { ...task, cardId: card.id }
  const ack = { ...publish.ack, task: linked }
  const verified = cli(ack)
  assert.equal(verified.kind, 'Synced')
  assert.match(cli(ack, 1).error, /Conflict/)
  const store = await localBoard(join(dir, '.e2e-flow/board'))
  try {
    assert.equal((await store.list()).cards.length, 1)
    const edited = await store.save({ ...ref(verified), status: 'In progress', assignee: 'ana' })
    const sync = { action: 'sync', task: { ...linked, status: 'done' } }
    assert.equal(cli({ ...sync, ...ref(edited) }, 2).kind, 'Conflict')
    const [conflict] = cli({ action: 'list' }).cards
    assert.equal(conflict.factory.state, 'conflict')
    const recovery = cli({ ...sync, ...ref(conflict), prefer: 'board' })
    assert.deepEqual(recovery.args, { taskId: task.id, status: 'in_progress' })
    const resolved = cli({ ...recovery.ack, task: { ...linked, status: 'in_progress' } })
    assert.equal(resolved.kind, 'Synced')
    const [latest] = (await store.list()).cards
    assert.equal(latest.revision, resolved.revision)
    assert.equal(latest.factory.base.status, 'In progress')
  } finally {
    await store.close()
  }
})
