import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test, type TestContext } from 'node:test'
import { runSchema, type Run, type Step } from '../../shared/schema.ts'
import type { TeamBoardData, TeamBoardResponse, TeamCard } from '../../shared/team-board.ts'
import { body, HttpError } from '../http.ts'
import { handleBoard, recordTeamRun } from './board.ts'
import type { TeamContext } from './context.ts'

const user = { type: 'user', handle: 'sam', role: 'contributor' } as const
const reviewer = { type: 'user', handle: 'eli', role: 'reviewer' } as const
const viewer = { type: 'user', handle: 'lee', role: 'viewer' } as const
const runner = { type: 'runner', id: 'ci' } as const

function fixture(t: TestContext, project = 'alpha') {
  const projectDir = mkdtempSync(join(tmpdir(), 'team-board-'))
  t.after(() => rmSync(projectDir, { recursive: true, force: true }))
  const context: TeamContext = {
    req: {} as TeamContext['req'], res: {} as TeamContext['res'], project, projectDir,
    query: new URLSearchParams(), path: '/board', members: ['sam', 'eli', 'lee'], actor: runner,
  }
  async function call(actor: TeamContext['actor'], input?: unknown, path = '/board', revision?: string) {
    let response: unknown
    const req = { method: input ? 'POST' : 'GET' } as TeamContext['req']
    const res = {
      writeHead(status: number) { assert.equal(status, 200) },
      end(body: string) { response = JSON.parse(body) },
    } as unknown as TeamContext['res']
    const query = new URLSearchParams(revision ? { revision } : {})
    await handleBoard({ ...context, req, res, actor, path, query, body: input ? Buffer.from(JSON.stringify(input)) : undefined })
    return response
  }
  return {
    context,
    read: async () => await call(viewer) as TeamBoardData,
    poll: async (revision: string) => await call(viewer, undefined, '/board', revision) as TeamBoardResponse,
    members: context.members,
    write: async (input: unknown, actor: TeamContext['actor'] = user, path = '/board') =>
      (await call(actor, input, path) as { card: TeamCard }).card,
    record: (run: Run) => recordTeamRun(context, runSchema.parse(run)),
    file: join(projectDir, 'board.sqlite'),
  }
}

const contextHash = (actor: string | null = null, phase: string | null = null) =>
  createHash('sha256').update(JSON.stringify([actor, phase])).digest('hex')

function step(index: number, status: 'passed' | 'failed' = 'failed', parent?: number): Step {
  return {
    name: 'private locator', durationMs: 1, checkpoints: [], status,
    error: status === 'failed' ? 'sensitive diagnostic' : undefined,
    native: { index, parent, kind: 'assertion', api: 'expect.toHaveText', id: `attempt:${index}`, contextHash: contextHash() },
  }
}

function result(seq: number, status: 'failed' | 'passed' = 'failed'): Run {
  return {
    version: 1, id: `run-${seq}`, startedAt: new Date(1_700_000_000_000 + seq * 1000).toISOString(),
    project: 'alpha', browser: 'chromium', viewport: { width: 900, height: 600 }, durationMs: 2, status,
    flows: [{
      id: 'a'.repeat(64), name: 'private flow', testId: 'checkout.ts::receipt', targetId: 'browser', status,
      attempts: [{ status, durationMs: 1, steps: [step(42, status)] }],
    }],
  }
}

function edit({ id, revision }: TeamCard, status = 'In progress') {
  return { id, revision, status, assignee: 'eli' }
}

function verify({ id, revision }: TeamCard, run: string) {
  return { id, revision, action: 'verify', run }
}

test('manual cards, assignment and revisions are project-scoped and role checked', async t => {
  const a = fixture(t)
  const b = fixture(t, 'bravo')
  const create = { title: '  Check totals  ', description: 'notes', assignee: 'sam', kind: 'Task', status: 'To do' }
  for (const actor of [viewer, runner]) await assert.rejects(a.write(create, actor), { status: 403 })
  await assert.rejects(a.write(create, user, '/board/factory'), { status: 404 })
  for (const bad of [
    { kind: 'Bug', description: '' }, { assignee: 'other' }, { title: 'one\ntwo' }, { status: 'Closed' },
    { description: 'a'.repeat(3001) }, { actor: 'eli' }, { factoryOptIn: true }, { issue: {} },
    { url: '//example.test' }, { url: 'https://user:pass@example.test' }, { url: '/p/bravo#issues?run=a' },
  ]) await assert.rejects(a.write({ ...create, ...bad }), { status: 400 })
  const task = await a.write({ ...create, url: '/#runs?run=one&step=0' })
  assert.equal(task.title, 'Check totals')
  assert.equal(task.url, '/p/alpha#runs?run=one&step=0')
  const { revision, ...data } = await a.read()
  assert.ok(revision)
  assert.deepEqual(data, { source: 'Local', members: ['sam', 'eli', 'lee'], cards: [task] })
  assert.equal(statSync(a.file).mode & 0o777, 0o600)
  assert.deepEqual((await b.read()).cards, [])
  await assert.rejects(b.write(edit(task)), { status: 404 })
  const done = await a.write(edit(task, 'Done'), reviewer)
  assert.equal(done.status, 'Done')
  assert.equal(done.description, 'notes')
  await assert.rejects(a.write(edit(task)), { status: 409 })
  await assert.rejects(a.write(verify(done, 'unknown')), { status: 409 })
  const bug = await b.write({ ...create, kind: 'Bug', url: 'https://example.test/issues/1' })
  assert.equal(bug.url, 'https://example.test/issues/1')
  await assert.rejects(b.record(result(1)), { status: 403 })
})

test('repeated uploads, retries and reruns retain exact occurrences and human edits', async t => {
  const a = fixture(t)
  const first = result(1)
  const flow = first.flows[0]
  flow.attempts[0].screenshot = 'b'.repeat(64)
  flow.attempts.push({ status: 'failed', durationMs: 1, steps: [step(100)] })
  await a.record(first)
  const [bug] = (await a.read()).cards
  assert.equal(bug.issue?.reliable, true)
  assert.deepEqual(bug.issue?.occurrences.map(e => [e.url, e.attempt]), [
    ['/p/alpha#issues?run=run-1&step=2', 1], ['/p/alpha#issues?run=run-1&step=0', 0],
  ])
  assert.doesNotMatch(JSON.stringify(bug), /private|sensitive|checkout|browser|expect/)
  const triage = await a.write({ ...edit(bug), description: 'reproduce on Tuesday' })
  await a.record(first)
  assert.deepEqual((await a.read()).cards, [triage])
  const again = result(2)
  again.flows[0].attempts[0].steps[0] = { ...step(78), error: 'different error' }
  await a.record(again)
  const [current] = (await a.read()).cards
  assert.equal(current.issue?.occurrences.length, 3)
  assert.equal(current.url, '/p/alpha#issues?run=run-2&step=0')
  assert.equal(current.assignee, 'eli')
  assert.equal(current.status, 'In progress')
  assert.equal(current.description, triage.description)
  await assert.rejects(a.write(edit(triage)), { status: 409 })
  await assert.rejects(a.write(edit(current, 'Done')), { status: 400 })
})

test('only a later, comparable, unambiguous passing operation is a candidate', async t => {
  const a = fixture(t)
  const b = fixture(t, 'bravo')
  await a.record(result(2))
  await b.record({ ...result(3, 'passed'), project: 'bravo' })
  const mutations: ((run: Run) => void)[] = [
    r => { r.browser = 'firefox' },
    r => { r.viewport!.width++ },
    r => { r.flows = [] },
    r => { r.flows[0].id = 'b'.repeat(64) },
    r => { r.flows[0].targetId = 'other' },
    r => { r.flows[0].testId = 'other' },
    r => { r.flows[0].status = 'skipped' },
    r => { r.flows[0].attempts[0].status = 'skipped' },
    r => { r.flows[0].attempts[0].steps[0].status = 'skipped' },
    r => { r.flows[0].attempts[0].steps[0].native!.api = 'expect.toMatch' },
    r => { r.flows[0].attempts[0].steps[0].name = 'different' },
    r => { r.flows[0].attempts[0].steps[0].native!.kind = 'step' },
    r => { r.flows[0].attempts[0].steps[0].native!.parent = 1 },
    r => { r.flows[0].attempts[0].steps.push(step(100, 'passed')) },
    r => { r.flows.push(r.flows[0]) },
    r => { r.flows[0].attempts.push(r.flows[0].attempts[0]); r.flows[0].status = 'flaky' },
  ]
  for (const [i, mutate] of mutations.entries()) {
    const pass = result(4 + i, 'passed')
    mutate(pass)
    await a.record(pass)
  }
  await a.record(result(1, 'passed'))
  await a.record({ ...result(2, 'passed'), id: 'tied' })
  const [bug] = (await a.read()).cards
  assert.equal(bug.issue?.candidate, undefined)
  await assert.rejects(a.write(verify(bug, 'run-1')), { status: 409 })
})

test('a missing environment or identity cannot match another equally incomplete run', async t => {
  const cases: Record<string, (run: Run) => void> = {
    'missing browser': r => { delete r.browser },
    'missing viewport': r => { delete r.viewport },
    'blank browser': r => { r.browser = '  ' },
    'unknown browser': r => { r.browser = 'unknown' },
    'missing test': r => { delete r.flows[0].testId },
    'missing target': r => { delete r.flows[0].targetId },
    'blank test': r => { r.flows[0].testId = '  ' },
    'blank target': r => { r.flows[0].targetId = ' ' },
    'missing API': r => { delete r.flows[0].attempts[0].steps[0].native!.api },
    'missing context': r => { delete r.flows[0].attempts[0].steps[0].native!.contextHash },
  }
  for (const [name, mutate] of Object.entries(cases)) {
    const a = fixture(t)
    for (const run of [result(1), result(2), result(3, 'passed')]) {
      mutate(run)
      await a.record(run)
    }
    const { cards } = await a.read()
    assert.equal(cards.length, 2, name)
    for (const card of cards) {
      assert.equal(card.issue?.reliable, false, name)
      assert.equal(card.issue?.candidate, undefined, name)
      await assert.rejects(a.write(verify(card, 'run-3')), { status: 409 })
    }
  }
})

test('explicit verification survives late delivery; a new failure reopens with all previous evidence', async t => {
  const a = fixture(t)
  const pass = result(5, 'passed')
  pass.flows[0].attempts[0].steps[0] = step(54, 'passed')
  pass.status = 'failed'
  pass.flows.unshift({ ...result(1).flows[0], id: 'c'.repeat(64), testId: 'other' })
  await a.record(pass)
  await a.record(result(2))
  const cards = (await a.read()).cards
  assert.equal(cards.length, 2)
  const bug = cards.find(item => item.issue?.candidate)!
  assert.equal(bug.status, 'To do')
  assert.equal(bug.issue?.candidate?.url, '/p/alpha#runs?run=run-5&step=1')
  const current = await a.write({ ...edit(bug), description: 'check the total' })
  await assert.rejects(a.write(verify(bug, 'run-5')), { status: 409 })
  await assert.rejects(a.write(verify(current, 'run-5'), viewer), { status: 403 })
  await assert.rejects(a.write(verify(current, 'run-2')), { status: 409 })
  const verified = await a.write(verify(current, 'run-5'), reviewer)
  assert.equal(verified.status, 'Done')
  assert.equal(verified.issue?.candidate, undefined)
  assert.equal(verified.issue?.verified?.by, 'eli')
  assert.equal(verified.issue?.verified?.run, 'run-5')
  await a.record(result(3))
  const read = async () => (await a.read()).cards.find(card => card.id === bug.id)!
  assert.equal((await read()).status, 'Done')
  await a.record(result(6))
  const reopened = await read()
  assert.equal(reopened.status, 'To do')
  assert.equal(reopened.assignee, 'eli')
  assert.equal(reopened.description, 'check the total')
  assert.equal(reopened.issue?.recurred, true)
  assert.deepEqual(reopened.issue?.verified, verified.issue?.verified)
  assert.equal(reopened.issue?.candidate, undefined)
  assert.deepEqual(reopened.issue?.occurrences.map(row => row.run), ['run-6', 'run-3', 'run-2'])
  await a.record(result(7, 'passed'))
  await a.record(result(8))
  assert.equal((await read()).issue?.candidate, undefined)
  await a.record(result(9, 'passed'))
  const fixed = await a.write(verify(await read(), 'run-9'))
  assert.equal(fixed.issue?.recurred, false)
  assert.equal(fixed.issue?.verified?.by, 'sam')
  const manual = await a.write(edit(fixed))
  assert.equal(manual.issue?.candidate, undefined)
  await a.record(result(10, 'passed'))
  assert.equal((await read()).issue?.candidate?.run, 'run-10')
})

test('ambiguous siblings remain independent; unique call sites distinguish identical failures', async t => {
  const a = fixture(t)
  for (let i = 1; i <= 2; i++) {
    const run = result(i)
    run.flows[0].attempts[0].steps.push(step(88))
    await a.record(run)
  }
  const cards = (await a.read()).cards
  assert.equal(cards.length, 4)
  assert.ok(cards.every(c => !c.issue?.reliable && c.issue?.occurrences.length === 1))
  for (let i = 3; i <= 4; i++) {
    const run = result(i)
    const steps = [step(20), step(88)]
    steps[0].native!.site = 'c'.repeat(64)
    steps[1].native!.site = 'b'.repeat(64)
    run.flows[0].attempts[0].steps = i === 3 ? steps : steps.reverse()
    await a.record(run)
  }
  const reliable = (await a.read()).cards.filter(c => c.issue?.reliable)
  assert.equal(reliable.length, 2)
  assert.deepEqual(reliable.map(c => c.issue?.occurrences.map(e => e.step)), [[0, 1], [1, 0]])
})

function wrapper(): Step {
  return { name: 'Confirm order', status: 'failed', durationMs: 1, checkpoints: [],
    native: { index: 10, kind: 'step', api: 'test.step', contextHash: contextHash() } }
}

test('one child occurrence also links its propagated wrapper, separately for each retry', async t => {
  const a = fixture(t)
  const run = result(1)
  const attempt = run.flows[0].attempts[0]
  attempt.steps = [step(1, 'passed'), wrapper(), { ...step(11, 'passed', 10), name: 'Check order' }, step(30, 'failed', 10)]
  run.flows[0].attempts.push(attempt)
  await a.record(run)
  const cards = (await a.read()).cards
  assert.equal(cards.length, 1)
  assert.deepEqual(cards[0].issue?.occurrences.map(e => [e.attempt, e.step, e.aliases]), [[1, 7, [5]], [0, 3, [1]]])
})

test('a repeated or skipped parent cannot establish which nested assertion passed', async t => {
  const a = fixture(t)
  const failed = result(1)
  failed.flows[0].attempts[0].steps = [wrapper(), step(11, 'failed', 10)]
  await a.record(failed)
  const skipped = result(2, 'passed')
  skipped.flows[0].attempts[0].steps = [{ ...wrapper(), status: 'skipped' }, step(11, 'passed', 10)]
  await a.record(skipped)
  assert.equal((await a.read()).cards[0].issue?.candidate, undefined)
  const ambiguous = result(3, 'passed')
  const parent: Step = { ...wrapper(), status: 'passed' }
  ambiguous.flows[0].attempts[0].steps = [parent, step(11, 'passed', 10),
    { ...parent, native: { ...parent.native!, index: 20 } }]
  await a.record(ambiguous)
  assert.equal((await a.read()).cards[0].issue?.candidate, undefined)
})

test('a shared failed checkpoint cannot alias either independent sibling or absorb an explicit parent error', async t => {
  for (const error of [undefined, 'independent failure']) {
    const a = fixture(t)
    const run = result(1)
    const attempt = run.flows[0].attempts[0]
    attempt.error = 'sensitive diagnostic'
    attempt.steps = [
      { ...wrapper(), error, checkpoints: [{ name: 'receipt' }] },
      step(11, 'failed', 10), step(30, 'failed', 10),
    ]
    await a.record(run)
    const occurrences = (await a.read()).cards.flatMap(card => card.issue!.occurrences)
    assert.deepEqual(occurrences.map(item => item.step), error ? [2, 1, 0] : [2, 1])
    assert.ok(occurrences.every(item => !item.aliases))
  }
})

test('checkpoint links follow flattened review indices and require the nested assertion to pass', async t => {
  const a = fixture(t)
  function nested(seq: number, status: 'passed' | 'failed') {
    const run = result(seq, status)
    const attempt = run.flows[0].attempts[0]
    attempt.error = status === 'failed' ? 'sensitive diagnostic' : undefined
    attempt.steps = [
      { name: 'parent', status, durationMs: 0, native: { index: 2, kind: 'step', api: 'test.step', contextHash: contextHash() },
        checkpoints: [{ name: 'start' }, { name: 'end', screenId: 'receipt' }] },
      { name: 'nested', status, durationMs: 0, native: { index: 8, parent: 2, kind: 'step', api: 'test.step', contextHash: contextHash() }, checkpoints: [] },
      step(50, status, 8),
    ]
    return run
  }
  await a.record(nested(1, 'failed'))
  const wrapper = nested(2, 'passed')
  wrapper.flows[0].attempts[0].steps.pop()
  await a.record(wrapper)
  const [bug] = (await a.read()).cards
  assert.equal(bug.url, '/p/alpha#issues?run=run-1&step=1')
  assert.deepEqual(bug.issue?.occurrences.map(e => e.aliases), [[2, 3]])
  assert.equal(bug.issue?.candidate, undefined)
  await a.record(nested(3, 'passed'))
  const cards = (await a.read()).cards
  assert.equal(cards.length, 1)
  assert.equal(cards[0].issue?.candidate?.url, '/p/alpha#runs?run=run-3&step=3')
})

test('delivery errors propagate, roll back and permit clean replay', async t => {
  const a = fixture(t)
  mkdirSync(a.file)
  await assert.rejects(a.record(result(1)), /Invalid Board database/)
  rmSync(a.file, { recursive: true })
  await a.read()
  const db = new DatabaseSync(a.file)
  try {
    db.exec("CREATE TRIGGER stop BEFORE INSERT ON failures BEGIN SELECT RAISE(ABORT, 'offline'); END")
    await assert.rejects(a.record(result(1)), /offline/)
    assert.deepEqual((await a.read()).cards, [])
    db.exec('DROP TRIGGER stop')
  } finally {
    db.close()
  }
  await a.record(result(1))
  const infra = result(2)
  infra.flows = []
  await a.record(infra)
  const cards = (await a.read()).cards
  assert.equal(cards.length, 2)
  assert.equal(cards[0].url, '/p/alpha#runs?run=run-2')
  assert.equal(cards[0].issue?.reliable, false)
})

test('legacy checkpoint propagation is not a second failure or proof of stable identity', async t => {
  const a = fixture(t)
  const run = result(1)
  const attempt = run.flows[0].attempts[0]
  attempt.error = 'sensitive diagnostic'
  const assertion = { ...step(1), native: undefined }
  attempt.steps = [
    { name: 'legacy', status: 'failed', durationMs: 0, checkpoints: [{ name: 'checkpoint' }] },
    { name: 'flow-checkpoint', status: 'passed', durationMs: 0, checkpoints: [] },
    assertion, assertion,
  ]
  await a.record(run)
  const cards = (await a.read()).cards
  assert.deepEqual(cards.map(c => c.url), ['/p/alpha#issues?run=run-1&step=3', '/p/alpha#issues?run=run-1&step=0'])
  assert.ok(cards.every(card => !card.issue?.reliable))
  assert.ok(cards.every(card => !card.issue?.occurrences[0].aliases))
})

test('legacy Paper Shop assertion 37 links to checkpoint 34 only within its own attempt', async t => {
  const a = fixture(t)
  function paperShop(seq: number) {
    const run = result(seq)
    const passed: Step = { name: 'open', status: 'passed', durationMs: 0, checkpoints: [] }
    const check = { ...step(1), native: undefined }
    const receipt = run.flows[0]
    const attempt = receipt.attempts[0]
    attempt.error = check.error
    attempt.steps = [
      ...Array<Step>(14).fill(passed),
      { name: 'Confirm', status: 'failed', durationMs: 0, checkpoints: [{ name: 'Confirm' }] },
      { ...passed, name: 'browser.evaluate' },
      { ...passed, name: 'flow-checkpoint' },
      check,
    ]
    receipt.attempts.push(attempt)
    run.flows.unshift({ ...receipt, id: 'b'.repeat(64), attempts: [{
      status: 'failed', durationMs: 0, screenshot: 'd'.repeat(64),
      steps: [...Array<Step>(17).fill(passed), check],
    }] })
    return run
  }
  await a.record(paperShop(1))
  await a.record(paperShop(2))
  await a.record(result(3, 'passed'))
  const { cards } = await a.read()
  assert.equal(cards.length, 6)
  for (const run of ['run-1', 'run-2']) {
    const occurrences = cards.flatMap(card => card.issue!.occurrences).filter(item => item.run === run)
    assert.deepEqual(occurrences.map(item => [item.attempt, item.step, item.aliases]), [
      [1, 51, [54]], [0, 33, [36]], [0, 17, undefined],
    ])
  }
  assert.ok(cards.every(card => !card.issue?.reliable && !card.issue?.candidate))
})

test('actor, phase and missing context cannot verify a different assertion or parent at the same site', async t => {
  const a = fixture(t)
  const original = contextHash(null, 'beforeEach')
  function nested(seq: number, status: 'failed' | 'passed', parent?: string, child?: string) {
    const run = result(seq, status)
    const group = { ...wrapper(), status }
    const check = step(20, status, 10)
    group.native!.contextHash = parent
    check.native!.contextHash = child
    check.native!.site = 'd'.repeat(64)
    run.flows[0].attempts[0].steps = [group, check]
    return run
  }
  await a.record(nested(1, 'failed', original, original))
  let seq = 2
  for (const other of [contextHash('guest', 'beforeEach'), contextHash(null, 'afterEach'), undefined]) {
    await a.record(nested(seq++, 'passed', other, original))
    await a.record(nested(seq++, 'passed', original, other))
  }
  assert.equal((await a.read()).cards[0].issue?.candidate, undefined)
  await a.record(nested(seq++, 'failed', original, undefined))
  await a.record(nested(seq++, 'passed', original, undefined))
  await a.record(nested(seq, 'passed', original, original))
  const [historical, current] = (await a.read()).cards
  assert.equal(historical.issue?.reliable, false)
  assert.equal(historical.issue?.candidate, undefined)
  assert.equal(current.issue?.candidate?.run, `run-${seq}`)
  await a.record(nested(++seq, 'failed', original, contextHash('guest', 'beforeEach')))
  await a.record(nested(++seq, 'failed', original, contextHash(null, 'afterEach')))
  const cards = (await a.read()).cards
  assert.equal(cards.length, 4)
  assert.deepEqual(cards.find(card => card.id === current.id), current)
  assert.doesNotMatch(JSON.stringify(cards), /guest|beforeEach|afterEach/)
})

test('expected failures neither file a bug nor prove a fix; unexpected passes obey the failed verdict', async t => {
  const a = fixture(t)
  await a.record(result(1))
  const before = await a.read()
  const expected = result(2, 'passed')
  const attempt = expected.flows[0].attempts[0]
  attempt.expectedFailure = true
  attempt.steps.push({ ...step(48), name: 'expected' })
  await a.record(expected)
  assert.deepEqual(await a.read(), before)
  const unexpected = result(3)
  unexpected.flows[0].attempts[0].expectedFailure = true
  unexpected.flows[0].attempts[0].steps = [step(42, 'passed')]
  unexpected.flows[0].attempts[0].error = 'unexpected pass'
  await a.record(unexpected)
  const [verdict, existing] = (await a.read()).cards
  assert.equal(verdict.issue?.occurrences[0].step, 1)
  assert.equal(existing.issue?.candidate, undefined)
})

test('upgrading an old board retires pre-context matches without losing work', async t => {
  const a = fixture(t)
  await a.record(result(1))
  await a.record(result(2, 'passed'))
  const card = await a.write({ ...edit((await a.read()).cards[0]), description: 'check again' })
  assert.equal(card.issue?.candidate?.run, 'run-2')
  const db = new DatabaseSync(a.file)
  try {
    db.exec(`
      DROP TRIGGER board_created;
      DROP TRIGGER board_changed;
      DROP TABLE board_revision;
      PRAGMA user_version=1;
    `)
  } finally {
    db.close()
  }
  const [old] = (await a.read()).cards
  assert.equal(old.issue?.candidate, undefined)
  assert.equal(old.issue?.reliable, false)
  assert.deepEqual(old.issue?.occurrences, card.issue?.occurrences)
  assert.equal(old.assignee, card.assignee)
  assert.equal(old.description, card.description)
  assert.notEqual(old.revision, card.revision)
  await assert.rejects(a.write(verify(card, 'run-2')), { status: 409 })
  await a.record(result(1))
  assert.deepEqual((await a.read()).cards, [old])
})

test('conditional reads track edits, evidence, verification, membership and project scope without loading cards', async t => {
  const a = fixture(t)
  const b = fixture(t, 'bravo')
  let board = await a.read()
  async function changed() {
    const next = await a.poll(board.revision)
    assert.ok('cards' in next)
    assert.notEqual(next.revision, board.revision)
    board = next
    assert.deepEqual(await a.poll(board.revision), { unchanged: true, revision: board.revision })
  }
  assert.ok('cards' in await b.poll(board.revision))
  await a.record(result(1))
  await changed()
  await a.write(edit(board.cards[0]))
  await changed()
  await a.record(result(2))
  await changed()
  await a.record(result(2))
  assert.deepEqual(await a.poll(board.revision), { unchanged: true, revision: board.revision })
  await a.record(result(3, 'passed'))
  await changed()
  await a.write(verify(board.cards[0], 'run-3'))
  await changed()
  assert.equal(board.cards[0].status, 'Done')
  a.members.push('new-member')
  await changed()
  assert.ok(board.members.includes('new-member'))
  a.members.pop()
  await changed()
  const db = new DatabaseSync(a.file)
  try {
    db.exec("UPDATE failures SET evidence='invalid JSON'")
    assert.deepEqual(await a.poll(board.revision), { unchanged: true, revision: board.revision })
    await assert.rejects(a.read(), SyntaxError)
  } finally {
    db.close()
  }
})

test('two loopback clients poll a growing board and race on the same edit and verification', async t => {
  const a = fixture(t)
  const server = createServer(async (req, res) => {
    const { pathname: path, searchParams: query } = new URL(req.url!, 'http://127.0.0.1')
    try {
      await handleBoard({ ...a.context, req, res, path, query, actor: user, body: await body(req) })
    } catch (error) {
      res.writeHead(error instanceof HttpError ? error.status : 500).end()
    }
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const url = `http://127.0.0.1:${address.port}/board`
  const poll = async (revision: string) => {
    const response = await fetch(`${url}?revision=${revision}`)
    assert.equal(response.status, 200)
    return response.text()
  }
  const initial = await a.read()
  for (let i = 1; i <= 50; i++) await a.record(result(i))
  const changed = await Promise.all([poll(initial.revision), poll(initial.revision)])
  assert.equal(changed[0], changed[1])
  const board: TeamBoardData = JSON.parse(changed[0])
  assert.equal(board.cards.length, 1)
  assert.equal(board.cards[0].issue?.occurrences.length, 50)
  const idle = await Promise.all([poll(board.revision), poll(board.revision)])
  for (const reply of idle) assert.deepEqual(JSON.parse(reply), { revision: board.revision, unchanged: true })
  t.diagnostic(`Two readers, 50 occurrences: full ${Buffer.byteLength(changed.join(''))} bytes; unchanged ${Buffer.byteLength(idle.join(''))} bytes.`)

  async function race(first: unknown, second: unknown) {
    const responses = await Promise.all([first, second].map(value =>
      fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) })))
    assert.deepEqual(responses.map(r => r.status).sort(), [200, 409])
    const { card } = await responses.find(r => r.ok)!.json() as { card: TeamCard }
    assert.deepEqual((await a.read()).cards, [card])
    return card
  }
  const edit1 = edit(board.cards[0])
  const winner = await race({ ...edit1, description: 'first' }, { ...edit1, description: 'second' })
  await a.record(result(51, 'passed'))
  const [ready] = (await a.read()).cards
  const done = await race(verify(ready, 'run-51'), verify(ready, 'run-51'))
  assert.equal(done.description, winner.description)
  assert.equal(done.status, 'Done')
  assert.equal(done.issue?.verified?.run, 'run-51')
  await a.record(result(52))
  await assert.rejects(a.write(verify(ready, 'run-51')), { status: 409 })
  assert.equal((await a.read()).cards[0].issue?.recurred, true)
})
