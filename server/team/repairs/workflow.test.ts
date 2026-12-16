import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { chmodSync, cpSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import type { RepairAttempt, RepairPreview, RepairResponse, RepairState } from '../../../shared/repair.ts'
import type { Run } from '../../../shared/schema.ts'
import { authorizeProject, teamEndpoint } from '../auth.ts'
import { boardEvidence } from '../board-evidence.ts'
import { deliver, getCard, withBoard } from '../board-store.ts'
import { teamRequest } from '../context.ts'
import { acceptRun, approveBaseline } from '../history-store.ts'
import { cookieName, openIdentities, setPassword, workspace } from '../identity.ts'
import { handleRepairs } from './api.ts'
import { describe, loadRepairs, type RepairConfig } from './config.ts'
import type { Adapters, ModelResult, TestRequest } from './contracts.ts'
import { syntheticGitHub } from './github.fixture.ts'
import { github } from './github.ts'
import { applyPatch, treeDigest } from './patch.ts'
import { record, withRepairs } from './store.ts'

const base = 'b'.repeat(40)
const path = 'src/receipt.json'
const files = [{ path, text: '{"total":"$42.00","accent":"#2563eb"}\n' }]
const viewport = { width: 900, height: 600 }
const target = { testId: 'receipt.e2e.ts::Receipt%20total', targetId: 'chromium' }
const draft = 'https://github.com/synthetic/checkout/pull/5'
const origin = 'https://team.test'
const modelResult: ModelResult = {
  patch: { edits: [{ path, before: '$42.00', after: '$24.00' }] },
  usage: { inputTokens: 200, outputTokens: 20 },
}

function pendingResponse() {
  let resolve!: () => void
  const promise = new Promise<void>(done => { resolve = done })
  return { promise, resolve }
}

function run(id: string, status: 'failed' | 'passed'): Run {
  return {
    version: 1, id, project: 'alpha', commit: base, branch: 'main', browser: 'chromium', viewport,
    startedAt: '2026-01-01T00:00:00Z', durationMs: 1, status,
    flows: [{
      ...target, id: 'receipt', name: 'Private flow', status,
      attempts: [{ status, durationMs: 1, steps: [{
        status, name: 'Private step', durationMs: 1, checkpoints: [],
        error: status === 'failed' ? 'private raw assertion data' : undefined,
        native: { kind: 'assertion', api: 'expect.toHaveText', index: 0, contextHash: '1'.repeat(64) },
      }] }],
    }],
  }
}

async function fixture(t: TestContext, secondFailure = false, withReference = true) {
  const scratch = mkdtempSync(join(tmpdir(), 'repair-workflow-'))
  let root = join(scratch, 'workspace')
  mkdirSync(root, { mode: 0o700 })
  const password = randomBytes(32).toString('hex')
  const identities = openIdentities(root, true)
  identities.exec("INSERT INTO projects VALUES ('alpha'), ('bravo')")
  for (const project of ['alpha', 'bravo']) mkdirSync(join(root, 'projects', project), { mode: 0o700 })
  for (const role of ['contributor', 'reviewer', 'viewer']) {
    await setPassword(identities, role, password)
    identities.prepare("INSERT INTO memberships VALUES('alpha',?,?)").run(role, role)
  }
  const dir = () => join(root, 'projects', 'alpha')
  let accounts = workspace(root)
  t.after(() => {
    accounts.close()
    identities.close()
    rmSync(scratch, { recursive: true, force: true })
  })
  const cookies = new Map<string, string>()
  async function login(handle: string) {
    const token = await accounts.login(handle, password, '127.0.0.1')
    assert.ok(token && token !== 'limited')
    cookies.set(handle, `${cookieName}=${token}`)
  }
  await login('reviewer')
  async function restart(restore = false) {
    accounts.close()
    if (restore) {
      const copy = join(scratch, 'restored')
      cpSync(root, copy, { recursive: true })
      root = copy
    }
    accounts = workspace(root)
    await login('reviewer')
  }
  const failed = run('broken', 'failed')
  if (secondFailure) {
    const steps = failed.flows[0].attempts[0].steps
    steps.push({ ...steps[0], name: 'Private accent', native: { ...steps[0].native!, index: 1 } })
  }
  await acceptRun(dir(), failed, 'ci')
  await acceptRun(dir(), run('reference', 'passed'), 'ci')
  if (withReference) assert.ok(approveBaseline(dir(), 'reference', 0, 'reviewer').ok)
  deliver(dir(), failed)
  const issues = withBoard(dir(), db => db.prepare('SELECT id FROM cards ORDER BY rowid').all().map(item => String(item.id)))
  const [issue] = issues
  const config: RepairConfig = {
    github: syntheticGitHub().config,
    eve: { url: 'http://127.0.0.1:10001', token: randomBytes(32).toString('hex') },
    sandbox: { url: 'http://127.0.0.1:10002', token: randomBytes(32).toString('hex') },
    model: 'fixture/receipt-v1', inputTokens: 8192, outputTokens: 1024, jobsPerDay: 4,
    contexts: boardEvidence(failed).map((failure, i) => ({ ...target, operation: failure.fingerprint!,
      context: i ? 'Receipt accent should be blue.' : 'Receipt total must be $24.00, observed $42.00' })),
    policy: { recipe: 'receipt-v1', tests: [target], image: 'flow-receipt@sha256:' + '1'.repeat(64),
      browser: 'chromium', viewport, seconds: 120 },
  }
  const calls = { model: 0, sandbox: 0, cancel: 0, publish: 0 }
  const prompts: string[] = []
  const adapters: Adapters = {
    github: {
      head: async () => base,
      snapshot: async () => ({ files, tree: treeDigest(files) }),
      publish: async (_, guard) => { guard(); calls.publish++; return draft },
      reconcile: async () => null,
    },
    eve: {
      async start(request) {
        calls.model++
        prompts.push(request.context)
        assert.deepEqual(request.files, files)
        assert.ok(!JSON.stringify(request).includes('private raw assertion'))
        return { state: 'complete', result: modelResult }
      },
      status: async () => ({ state: 'complete', result: modelResult }),
      cancel: async () => { calls.cancel++ },
    },
    sandbox: {
      async start({ id, source, policy, base }: TestRequest) {
        calls.sandbox++
        return { state: 'complete', result: {
          id, base, tree: source.tree, policy, assets: {},
          run: { ...run('retested', 'passed'), commit: base, job: `${id}:${source.tree}` },
        } }
      },
      status: async () => ({ state: 'missing' }),
      cancel: async () => { calls.cancel++ },
    },
    applyPatch,
    verify: () => ({ functional: 'passed', visual: 'passed', failures: 0 }),
  }
  const load = () => ({ config, adapters, setup: describe(config) })
  const route = teamEndpoint(async (req, res) => handleRepairs(await authorizeProject(req, res), load))
  async function call(input?: object, expected = 200, role = 'reviewer', url =
    `/api/p/alpha/repairs${input ? '' : '?issue=' + issue}`) {
    const req = {
      url, method: input ? 'POST' : 'GET', headers: { origin, 'content-type': 'application/json', cookie: cookies.get(role) },
      async *[Symbol.asyncIterator]() { if (input) yield Buffer.from(JSON.stringify(input)) },
    } as unknown as IncomingMessage
    let code = 0
    let output = ''
    const res = {
      setHeader() {}, writeHead(status: number) { code = status }, end(data: string) { output = data },
    } as unknown as ServerResponse
    await teamRequest.run({ req, origin, url, workspace: accounts }, () => route(req, res))
    assert.equal(code, expected, `Unexpected ${code} for ${url.split('?')[0]}`)
    if (url.endsWith('/patch') && code === 200) return output as unknown as RepairResponse
    return JSON.parse(output) as RepairResponse
  }
  const setup = (await call()).setup
  async function preview(step = 0, previous?: string, status = 200) {
    const url = `/api/p/alpha/repairs/context?issue=${issues[step]}&run=${failed.id}&step=${step}`
    return await call(undefined, status, 'reviewer', url + (previous ? `&previous=${previous}` : '')) as unknown as RepairPreview
  }
  const initial = (await preview()).consent!
  assert.ok(initial)
  function request(action: 'repair' | 'retest' = 'repair') {
    return { requestId: randomUUID(), issue, action, run: failed.id, step: 0, base, policy: setup.policy,
      ...(action === 'repair' ? { consent: initial.digest } : {}) }
  }
  function act(attempt: RepairAttempt, action: string) {
    const { id, revision, patch, check, base } = attempt
    return { action, requestId: randomUUID(), issue, id, revision,
      ...(['approve', 'publish'].includes(action) ? { base, patch: patch?.digest, evidence: check?.digest } : {}),
      ...(action === 'revise' ? { policy: setup.policy } : {}) }
  }
  async function revision(attempt: RepairAttempt) {
    return { ...act(attempt, 'revise'), consent: (await preview(0, attempt.id)).consent!.digest }
  }
  async function wait(state: RepairState, selected = issue) {
    for (let i = 0; i < 100; i++) {
      const [attempt] = (await call(undefined, 200, 'reviewer', `/api/p/alpha/repairs?issue=${selected}`)).attempts
      if (attempt.state === state) return attempt
      if (!['queued', 'testing', 'generating', 'publishing'].includes(attempt.state)) {
        assert.fail(`Expected ${state}, got ${attempt.state}: ${attempt.events.at(-1)?.message}`)
      }
      await delay(10)
    }
    throw new Error('Worker did not finish')
  }
  return { call, act, request, login, restart, wait, calls, adapters, issue, config, identities, dir, scratch,
    prompts, preview, revision, issues, initial,
    logout: () => accounts.logout(cookies.get('reviewer')) }
}

test('project and role gates, exact occurrence, manual SHA retest and usage ceiling', async t => {
  const f = await fixture(t)
  await f.login('viewer')
  await f.call(f.request(), 403, 'viewer')
  await f.call(undefined, 403, 'reviewer', `/api/p/bravo/repairs?issue=${f.issue}`)
  await f.call({ ...f.request(), base: 'a'.repeat(40) }, 409)
  await f.call({ ...f.request(), step: 1 }, 409)
  await f.call({ ...f.request(), model: 'not allowed' }, 400)
  await f.call({ ...f.request('retest'), base: 'a'.repeat(40) })
  const retest = await f.wait('review')
  assert.equal(retest.base, 'a'.repeat(40))
  assert.equal(retest.patch, undefined)
  assert.ok(!retest.actions.includes('approve'))
  assert.deepEqual(f.calls, { model: 0, sandbox: 1, publish: 0, cancel: 0 })
  f.config.jobsPerDay = 1
  const latest = (await f.preview()).consent!
  await f.call({ ...f.request(), policy: latest.policy, consent: latest.digest }, 429)
})

test('teammate continuation, exact review, deduplication and ambiguous draft reconciliation', async t => {
  const f = await fixture(t)
  await f.login('contributor')
  const request = f.request()
  await f.call(request, 200, 'contributor')
  await f.call(request, 200, 'contributor')
  const review = await f.wait('review')
  assert.equal(review.owner, 'contributor')
  assert.equal(review.check?.baselineId, 'reference')
  assert.equal(review.usage?.inputTokens, 200)
  assert.match(review.patch!.diff, /\$24\.00/)
  assert.equal(await f.call(undefined, 200, 'reviewer', `/api/p/alpha/repairs/${review.id}/patch`), review.patch!.diff)
  const result = await f.call(undefined, 200, 'reviewer', `/api/p/alpha/repairs/${review.id}/run`)
  assert.equal((result as unknown as { run: Run }).run.id, 'retested')
  await f.call(f.request(), 409)
  await f.call(f.act(review, 'approve'), 403, 'contributor')
  await f.call(f.act(review, 'publish'), 403)
  await f.call({ ...f.act(review, 'approve'), patch: '0'.repeat(64) }, 409)
  await f.call({ ...f.act(review, 'approve'), evidence: '0'.repeat(64) }, 409)
  await f.call(f.act(review, 'approve'))
  const approved = await f.wait('approved')
  assert.equal(f.calls.publish, 0)
  await f.restart()
  const renewed = await f.wait('review')
  assert.equal(renewed.approval?.by, 'reviewer')
  await f.call(f.act(approved, 'publish'), 409)
  await f.call(f.act(renewed, 'approve'))
  const publish = f.act(await f.wait('approved'), 'publish')
  f.adapters.github.publish = async (_, guard) => { guard(); f.calls.publish++; throw new Error('lost response') }
  await f.call(publish)
  const uncertain = await f.wait('unknown')
  await f.call(publish)
  f.adapters.github.reconcile = async () => draft
  await f.call(f.act(uncertain, 'recover'))
  assert.equal((await f.wait('published')).draft, draft)
  assert.deepEqual(f.calls, { model: 1, sandbox: 1, publish: 1, cancel: 0 })
  assert.equal(withBoard(f.dir(), db => getCard(db, f.issue))?.status, 'To do')
  assert.equal(statSync(join(f.dir(), 'repairs.sqlite')).mode & 0o777, 0o600)
})

test('visual drift is not a pass, revision preserves history, branch drift blocks approval', async t => {
  const f = await fixture(t)
  const verify = f.adapters.verify
  f.adapters.verify = () => ({ functional: 'passed', visual: 'changed', failures: 0 })
  await f.call(f.request())
  const drift = await f.wait('blocked')
  assert.equal(drift.check?.functional, 'passed')
  await f.call(f.act(drift, 'approve'), 403)
  f.adapters.verify = verify
  const revision = await f.revision(drift)
  await f.call({ ...revision, consent: f.initial.digest }, 409)
  await f.call(revision)
  const review = await f.wait('review')
  assert.equal(review.previous, drift.id)
  assert.equal(review.consent?.digest, revision.consent)
  assert.equal(review.consent?.context, `${f.initial.context} Previous attempt: visual evidence changed.`)
  assert.deepEqual(f.prompts, [f.initial.context, review.consent?.context])
  assert.equal((await f.call()).attempts[1].check?.visual, 'changed')
  f.adapters.github.head = async () => 'c'.repeat(40)
  await f.call(f.act(review, 'approve'))
  await f.wait('stale')
  assert.equal(f.calls.publish, 0)
})

test('uncertain model job is queried only, sessions revoke and cancellation discards late results', async t => {
  const f = await fixture(t)
  f.adapters.eve.start = async () => { f.calls.model++; throw new Error('private transport details') }
  await f.call(f.request())
  const unknown = await f.wait('unknown')
  assert.ok(!JSON.stringify(unknown).includes('private transport details'))
  await f.restart()
  await f.call(f.act(unknown, 'recover'))
  const recovered = await f.wait('blocked')
  assert.ok(recovered.patch)
  assert.equal(f.calls.model, 1)
  const signal = pendingResponse()
  f.adapters.eve.start = async () => { await signal.promise; return { state: 'complete', result: modelResult } }
  await f.call(await f.revision(recovered))
  const active = await f.wait('generating')
  await f.call(f.act(active, 'cancel'))
  signal.resolve()
  await f.wait('cancelled')
  assert.equal(f.calls.cancel, 1)
  assert.equal(f.calls.sandbox, 0)
  f.logout()
  await f.call(undefined, 401)
})

test('changed evidence and restored workspaces cannot revive approval or repeat an old request', async t => {
  const f = await fixture(t)
  await f.call(f.request())
  const review = await f.wait('review')
  await f.call(f.act(review, 'approve'))
  const approved = await f.wait('approved')
  withRepairs(f.dir(), db => db.exec("UPDATE evidence SET result='{}'"))
  await f.call(f.act(approved, 'publish'), 409)
  await f.restart(true)
  await f.wait('stale')
  await f.call(f.act(approved, 'publish'), 409)
  await f.call(f.request('retest'), 409)
  assert.equal(f.calls.publish, 0)
})

test('operator file off by default and unsafe files fail closed without exposing settings', async t => {
  const f = await fixture(t)
  const saved = process.env.FLOW_REPAIRS_FILE
  t.after(() => {
    if (saved === undefined) delete process.env.FLOW_REPAIRS_FILE
    else process.env.FLOW_REPAIRS_FILE = saved
  })
  delete process.env.FLOW_REPAIRS_FILE
  assert.equal(loadRepairs('alpha', f.dir()).setup.enabled, false)
  const file = join(f.scratch, 'config.json')
  process.env.FLOW_REPAIRS_FILE = file
  writeFileSync(file, JSON.stringify({ alpha: f.config }), { mode: 0o600 })
  const { setup } = loadRepairs('alpha', f.dir())
  assert.equal(setup.enabled, true)
  assert.ok(!JSON.stringify(setup).includes(f.config.eve.token))
  assert.ok(!JSON.stringify(setup).includes('PRIVATE KEY'))
  chmodSync(file, 0o644)
  assert.equal(loadRepairs('alpha', f.dir()).setup.enabled, false)
  chmodSync(file, 0o600)
  const [mapping] = f.config.contexts
  for (const contexts of [[mapping, mapping], [{ ...mapping, context: 'é'.repeat(449) }],
    [{ ...mapping, operation: '*' }], [{ ...mapping, context: 'two\nlines' }], [{ ...mapping, testId: 'unknown' }]]) {
    writeFileSync(file, JSON.stringify({ alpha: { ...f.config, contexts } }))
    assert.equal(loadRepairs('alpha', f.dir()).setup.enabled, false)
  }
  writeFileSync(file, JSON.stringify({ alpha: { ...f.config, contexts: [{ ...mapping, context: f.config.eve.token }] } }))
  const rejected = loadRepairs('alpha', f.dir()).setup
  assert.equal(rejected.enabled, false)
  assert.ok(!JSON.stringify(rejected).includes(f.config.eve.token))
  assert.equal(loadRepairs('bravo', f.dir()).setup.enabled, false)
})

test('GitHub transport opens only the approved draft on the selected synthetic repository', async t => {
  const f = await fixture(t)
  const endpoint = syntheticGitHub()
  f.adapters.github = github(endpoint.config, endpoint.fetch)
  f.config.github.publish = false
  await f.call(f.request())
  const review = await f.wait('review')
  assert.equal(review.actions.includes('approve'), false)
  await f.call(f.act(review, 'approve'), 403)
  f.config.github.publish = true
  await f.call(f.act(review, 'approve'))
  assert.equal(endpoint.state.pr, false)
  assert.equal(endpoint.state.ref, '')
  await f.call(f.act(await f.wait('approved'), 'publish'))
  assert.equal((await f.wait('published')).draft, 'https://github.com/synthetic/checkout/pull/17')
  assert.equal(endpoint.calls.filter(call => call.path === '/pulls' && call.method === 'POST').length, 1)
})

test('membership revoked before the next effect prevents retest, even with an in-flight model response', async t => {
  const f = await fixture(t)
  await f.login('contributor')
  const signal = pendingResponse()
  f.adapters.eve.start = async () => { await signal.promise; return { state: 'complete', result: modelResult } }
  await f.call(f.request(), 200, 'contributor')
  await f.wait('generating')
  f.identities.exec("UPDATE memberships SET role='viewer' WHERE handle='contributor'")
  f.identities.exec("UPDATE memberships SET role='contributor' WHERE handle='contributor'")
  signal.resolve()
  await f.wait('blocked')
  assert.equal(f.calls.sandbox, 0)
})

test('substituted candidate source cannot pass or be offered for approval', async t => {
  const f = await fixture(t)
  const start = f.adapters.sandbox.start
  f.adapters.sandbox.start = async (input, signal) => {
    const job = await start(input, signal)
    if (job.state === 'complete') job.result.run.job = `${input.id}:${treeDigest(files)}`
    return job
  }
  await f.call(f.request())
  const blocked = await f.wait('blocked')
  assert.equal(blocked.check, undefined)
  await f.call(f.act(blocked, 'approve'), 400)
  await f.call({ ...f.act(blocked, 'approve'), evidence: '0'.repeat(64) }, 403)
})

test('two failures in one test at one SHA send only their distinct approved prompts', async t => {
  const f = await fixture(t, true)
  const other = (await f.preview(1)).consent!
  assert.notEqual(other.operation, f.initial.operation)
  assert.equal(f.initial.testId, other.testId)
  assert.equal(other.version, 1)
  const second = { ...f.request(), step: 1, issue: f.issues[1] }
  await f.call(second, 409)
  await f.call({ ...f.request(), consent: other.digest }, 409)
  await f.call(f.request())
  const first = await f.wait('review')
  assert.deepEqual(first.consent, f.initial)
  await f.call({ ...second, consent: other.digest })
  const result = await f.wait('review', second.issue)
  assert.equal(result.base, first.base)
  assert.deepEqual(result.consent, other)
  assert.deepEqual(f.prompts, ['Receipt total must be $24.00, observed $42.00', 'Receipt accent should be blue.'])
  await f.restart()
  assert.deepEqual((await f.wait('review', second.issue)).consent, other)
})

test('unmapped or ambiguous prompts cannot disclose source or spend a job; manual retest remains available', async t => {
  const f = await fixture(t)
  const [mapping] = f.config.contexts
  let reads = 0
  const snapshot = f.adapters.github.snapshot
  f.adapters.github.snapshot = async (...args) => { reads++; return snapshot(...args) }
  for (const contexts of [[mapping, mapping], [{ ...mapping, targetId: 'unrelated' }], []]) {
    f.config.contexts = contexts
    const data = await f.preview()
    assert.equal(data.operation, mapping.operation)
    assert.equal(data.consent, undefined)
    const setup = (await f.call()).setup
    await f.call({ ...f.request(), policy: setup.policy }, 409)
  }
  assert.equal(reads, 0)
  assert.equal((await f.call()).attempts.length, 0)
  await f.call({ ...f.request('retest'), policy: (await f.call()).setup.policy })
  await f.wait('review')
  assert.equal(reads, 1)
  assert.equal(f.calls.model, 0)
})

test('mapping changes invalidate pending approval and revision even after a new setup preview', async t => {
  const f = await fixture(t)
  await f.call(f.request())
  const review = await f.wait('review')
  const revision = await f.revision(review)
  f.config.contexts[0].context = 'A different reviewed diagnosis.'
  const next = (await f.preview()).consent!
  await f.call(revision, 409)
  await f.call({ ...revision, policy: next.policy, consent: next.digest }, 409)
  await f.call(f.act(review, 'approve'), 409)
  const stale = await f.wait('stale')
  assert.ok(!stale.actions.includes('revise'))
  assert.deepEqual(stale.consent, f.initial)
  await f.preview(0, stale.id, 409)
  await f.call({ ...f.request(), policy: next.policy }, 409)
  assert.equal(f.calls.model, 1)
  await f.call({ ...f.request(), policy: next.policy, consent: next.digest })
  assert.deepEqual((await f.wait('review')).consent, next)
})

test('publication grants expire across unseen role transitions but not another project’s membership', async t => {
  const f = await fixture(t)
  await f.call(f.request())
  for (const change of [
    `DELETE FROM memberships WHERE project='alpha' AND handle='reviewer';
     INSERT INTO memberships VALUES ('alpha','reviewer','reviewer');`,
    `UPDATE memberships SET role='contributor' WHERE handle='reviewer';
     UPDATE memberships SET role='reviewer' WHERE handle='reviewer';`,
  ]) {
    await f.call(f.act(await f.wait('review'), 'approve'))
    const approval = await f.wait('approved')
    f.identities.exec(change)
    await f.call(f.act(approval, 'publish'), 409)
    assert.equal(f.calls.publish, 0)
  }
  await f.call(f.act(await f.wait('review'), 'approve'))
  const legacy = await f.wait('approved')
  withRepairs(f.dir(), db => {
    const data = record(db, legacy.id)
    data.approved!.session = data.approved!.session.split(':')[0]
    db.prepare('UPDATE attempts SET record=? WHERE id=?').run(JSON.stringify(data), legacy.id)
  })
  await f.call(f.act(legacy, 'publish'), 409)
  await f.call(f.act(await f.wait('review'), 'approve'))
  const current = await f.wait('approved')
  f.identities.exec(`INSERT INTO memberships VALUES ('bravo','reviewer','reviewer');
    DELETE FROM memberships WHERE project='bravo' AND handle='reviewer'`)
  await f.call(f.act(current, 'publish'))
  assert.equal((await f.wait('published')).draft, draft)
  assert.equal(f.calls.publish, 1)
})

test('revoke and regrant while publishing cannot authorize a later GitHub write', async t => {
  const f = await fixture(t)
  await f.call(f.request())
  await f.call(f.act(await f.wait('review'), 'approve'))
  f.adapters.github.publish = async (_, guard) => {
    f.identities.exec(`DELETE FROM memberships WHERE handle='reviewer';
      INSERT INTO memberships VALUES ('alpha','reviewer','reviewer')`)
    guard()
    f.calls.publish++
    return draft
  }
  await f.call(f.act(await f.wait('approved'), 'publish'))
  await f.wait('unknown')
  assert.equal(f.calls.publish, 0)
})

test('a newly approved reference permits one fresh proposal for a previously blocked occurrence', async t => {
  const f = await fixture(t, false, false)
  const first = f.request()
  await f.call(first)
  const blocked = await f.wait('blocked')
  assert.equal(blocked.check?.baselineId, null)
  assert.deepEqual(blocked.consent?.reference, { runId: null, version: 0 })
  assert.equal(blocked.blocksNewRepair, true)
  const pendingRevision = await f.revision(blocked)
  assert.ok(approveBaseline(f.dir(), 'reference', 0, 'reviewer').ok)
  const response = await f.call(first)
  assert.deepEqual(response.setup.reference, { runId: 'reference', version: 1 })
  assert.equal(response.attempts[0].state, 'stale')
  assert.equal(response.attempts[0].blocksNewRepair, false)
  assert.deepEqual(response.attempts[0].actions, [])
  await f.call(f.request(), 409)
  await f.call(pendingRevision, 409)
  const consent = (await f.preview()).consent!
  assert.deepEqual(consent.reference, response.setup.reference)
  assert.notEqual(consent.digest, first.consent)
  assert.equal(consent.policy, first.policy)
  assert.equal(f.calls.model, 1)
  const fresh = { ...f.request(), consent: consent.digest }
  await Promise.all([f.call(fresh), f.call(fresh)])
  await f.call({ ...fresh, requestId: randomUUID() }, 409)
  const accepted = await f.wait('review')
  assert.equal(accepted.blocksNewRepair, true)
  assert.equal(accepted.check?.baselineId, 'reference')
  assert.equal(accepted.previous, undefined)
  assert.equal(accepted.approval, undefined)
  assert.equal((await f.call()).attempts.length, 2)
  assert.equal(f.calls.model, 2)
  assert.equal(f.calls.sandbox, 2)
})

test('a changed reference preserves old decisions, including when the original run is approved again', async t => {
  const f = await fixture(t)
  await f.call(f.request())
  await f.call(f.act(await f.wait('review'), 'approve'))
  const approved = await f.wait('approved')
  await acceptRun(f.dir(), run('alternate', 'passed'), 'ci')
  assert.ok(approveBaseline(f.dir(), 'alternate', 1, 'reviewer').ok)
  await f.call(f.act(approved, 'publish'), 409)
  const alternate = (await f.preview()).consent!
  assert.notEqual(alternate.digest, f.initial.digest)
  assert.deepEqual(alternate.reference, { runId: 'alternate', version: 2 })
  assert.ok(approveBaseline(f.dir(), 'reference', 2, 'reviewer').ok)
  await f.call(f.request(), 409)
  await f.call({ ...f.request(), consent: alternate.digest }, 409)
  const consent = (await f.preview()).consent!
  assert.deepEqual(consent.reference, { runId: 'reference', version: 3 })
  assert.notEqual(consent.digest, f.initial.digest)
  await f.call({ ...f.request(), consent: consent.digest })
  const next = await f.wait('review')
  const history = (await f.call()).attempts[1]
  assert.equal(history.id, approved.id)
  assert.equal(history.state, 'stale')
  assert.equal(history.blocksNewRepair, false)
  assert.deepEqual(history.actions, [])
  assert.deepEqual(history.consent?.reference, { runId: 'reference', version: 1 })
  assert.deepEqual(history.approval, approved.approval)
  assert.deepEqual(history.check, approved.check)
  assert.equal(next.approval, undefined)
  await f.call(f.act(next, 'publish'), 403)
  await f.call(f.act(approved, 'publish'), 409)
  assert.equal(f.calls.model, 2)
  assert.equal(f.calls.publish, 0)
})

test('new references never resubmit a repair whose outcome is unknown or already published', async t => {
  const f = await fixture(t, true)
  await f.call(f.request())
  await f.call(f.act(await f.wait('review'), 'approve'))
  await f.call(f.act(await f.wait('approved'), 'publish'))
  await f.wait('published')
  const second = { ...f.request(), step: 1, issue: f.issues[1], consent: (await f.preview(1)).consent!.digest }
  f.adapters.eve.start = async () => { f.calls.model++; throw new Error('lost response') }
  await f.call(second)
  await f.wait('unknown', second.issue)
  assert.ok(approveBaseline(f.dir(), 'reference', 1, 'reviewer').ok)
  await f.call({ ...f.request(), consent: (await f.preview()).consent!.digest }, 409)
  await f.call({ ...second, requestId: randomUUID(), consent: (await f.preview(1)).consent!.digest }, 409)
  const published = await f.wait('published')
  assert.equal(published.draft, draft)
  assert.equal(published.blocksNewRepair, true)
  assert.equal((await f.wait('unknown', second.issue)).blocksNewRepair, true)
  assert.deepEqual(f.calls, { model: 2, sandbox: 1, cancel: 0, publish: 1 })
})

test('a reference change cannot duplicate an in-flight model request or authorize a stale retest', async t => {
  const f = await fixture(t)
  const signal = pendingResponse()
  const start = f.adapters.eve.start
  f.adapters.eve.start = async (input, abort) => {
    const response = await start(input, abort)
    await signal.promise
    return response
  }
  await f.call(f.request())
  await f.wait('generating')
  assert.ok(approveBaseline(f.dir(), 'reference', 1, 'reviewer').ok)
  assert.equal((await f.wait('generating')).blocksNewRepair, true)
  const next = { ...f.request(), consent: (await f.preview()).consent!.digest }
  await f.call(next, 409)
  assert.equal(f.calls.model, 1)
  signal.resolve()
  const stale = await f.wait('stale')
  assert.equal(stale.blocksNewRepair, false)
  assert.equal(f.calls.sandbox, 0)
  await f.call({ ...next, requestId: randomUUID() })
  assert.equal((await f.wait('review')).consent?.reference?.version, 2)
  assert.equal(f.calls.model, 2)
  assert.equal(f.calls.sandbox, 1)
})
