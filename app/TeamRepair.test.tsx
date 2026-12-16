import { strict as assert } from 'node:assert'
import test from 'node:test'
import { renderToStaticMarkup as render } from 'react-dom/server'
import type { RepairAttempt, RepairConsent, RepairRequest, RepairSetup } from '../shared/repair'
import { runSchema } from '../shared/schema'
import type { TeamCard } from '../shared/team-board'
import type { TeamScope } from '../src/Workspace'
import { TeamRepair } from './TeamRepair'
import { readPreview } from './TeamRepairConsent'
import { requestRepairs } from './TeamRepairData'
import { TeamRepairEvidence } from './TeamRepairEvidence'
import { blockingRepair, Disclosures, TeamRepairRequest } from './TeamRepairRequest'
import { RepairDecision, TeamRepairReview } from './TeamRepairReview'

const setup: RepairSetup = {
  enabled: true, publish: false, repository: 'synthetic/checkout', branch: 'main',
  files: ['receipt.json', 'theme.css'], editable: ['receipt.json'], policy: 'd'.repeat(64),
  reference: { runId: 'approved', version: 1 },
  model: 'local-model', tests: ['Receipt (desktop)'],
  limits: { jobsPerDay: 4, inputTokens: 8192, outputTokens: 1024, seconds: 120 },
}
const consent: RepairConsent = {
  version: 1, operation: 'e'.repeat(64), testId: 'receipt.e2e.ts::Receipt%20total', targetId: 'chromium',
  context: 'Expected $24.00.', digest: 'f'.repeat(64), policy: setup.policy!, reference: setup.reference,
}
const attempt: RepairAttempt = {
  id: 'candidate', revision: 2, issue: 'card', run: 'failed', step: 0, base: 'b'.repeat(40),
  repository: 'synthetic/checkout', branch: 'main', mode: 'repair', owner: 'developer', events: [],
  state: 'blocked', actions: ['revise'], consent, patch: { digest: 'a'.repeat(64), diff: '-42\n+24\n' },
  check: { baselineId: 'approved', runId: 'retest', functional: 'passed', visual: 'changed', failures: 0, digest: 'c'.repeat(64) },
}
const scope: TeamScope = { project: 'store', role: 'viewer', request: async () => assert.fail('Unexpected request') }

test('only an issue-backed card has a launcher; renders no project details before opening', () => {
  const card: TeamCard = { id: 'card', title: 'Receipt', description: '', kind: 'Bug', assignee: '', revision: '1', status: 'In progress' }
  assert.equal(render(<TeamRepair card={card} scope={scope}/>), '')
  const html = render(<TeamRepair card={{ ...card, issue: { occurrences: [], reliable: true, recurred: false } }} scope={scope}/>)
  assert.match(html, /Repairs/)
  assert.doesNotMatch(html, /<dialog|Receipt|Eve/)
})

test('explicit manual retest does not include model context or model terms', () => {
  const repair = render(<Disclosures setup={setup} consent={consent}/>)
  const manual = render(<Disclosures setup={setup}/>)
  assert.match(repair, /local-model.*receipt.json.*Expected \$24.00.*theme.css.*8192.*1024/)
  assert.match(repair, /receipt.e2e.ts::Receipt%20total.*chromium.*Operation key.*e{64}/)
  assert.doesNotMatch(manual, /local-model|Expected \$24.00|tokens/)
  assert.match(manual, /Vercel Sandbox.*receipt.json, theme.css.*Receipt \(desktop\).*4 jobs.*120s/)
})

test('preview uses the exact issue, step and previous attempt, showing the revision signal verbatim', async () => {
  const signal = new AbortController().signal
  const selection = { issue: 'card', run: 'failure', step: 0 }
  const revised = { ...consent, context: `${consent.context} Previous attempt: visual evidence changed.`, digest: 'a'.repeat(64) }
  const paths: string[] = []
  const user: TeamScope = { ...scope, role: 'contributor', request: async (path, init) => {
    assert.equal(init?.signal, signal)
    assert.equal(init?.body, undefined)
    paths.push(path)
    return Response.json({ operation: consent.operation, consent: paths.length === 1 ? consent : revised })
  } }
  const first = await readPreview(user, selection, setup, signal)
  const next = await readPreview(user, { ...selection, previous: 'candidate' }, setup, signal)
  assert.deepEqual(paths, ['/repairs/context?issue=card&run=failure&step=0', '/repairs/context?issue=card&run=failure&step=0&previous=candidate'])
  assert.deepEqual(first.consent, consent)
  assert.deepEqual(next.consent, revised)
  assert.ok(render(<Disclosures setup={setup} consent={next.consent}/>).includes(revised.context))
})

test('missing, conflicting, denied or stale previews cannot enable Eve', async () => {
  const read = (data: unknown, status = 200) => readPreview({ ...scope, request: async () => Response.json(data, { status }) },
    { issue: 'card', run: 'failure', step: 0 }, setup, new AbortController().signal)
  const unmapped = await read({ operation: consent.operation, problem: 'Not mapped' })
  assert.equal(unmapped.operation, consent.operation)
  assert.equal(unmapped.consent, undefined)
  assert.equal((await read({ consent, problem: 'Ambiguous' })).consent, undefined)
  assert.equal((await read({ consent: { ...consent, policy: 'b'.repeat(64) } })).consent, undefined)
  await assert.rejects(read({ operation: 'a'.repeat(64), consent }))
  await assert.rejects(read({ consent }, 403))
})

test('a new proposal requires the exact preview reference including reapproval of the same run', async () => {
  const selection = { issue: attempt.issue, run: attempt.run, step: attempt.step }
  const read = (settings: RepairSetup, next: RepairConsent) => readPreview({
    ...scope, request: async path => {
      assert.equal(path, '/repairs/context?issue=card&run=failed&step=0')
      return Response.json({ consent: next })
    },
  }, selection, settings, new AbortController().signal)
  for (const reference of [{ runId: 'approved', version: 2 }, { runId: 'other', version: 1 }, { runId: null, version: 0 }]) {
    const settings = { ...setup, reference }
    assert.equal((await read(settings, consent)).consent, undefined)
    const fresh = { ...consent, reference, digest: '1'.repeat(64) }
    const result = await read(settings, fresh)
    assert.deepEqual(result.consent, fresh)
    const html = render(<Disclosures setup={settings} consent={result.consent}/>)
    if (reference.runId) {
      assert.ok(html.includes(`Approved reference · version ${reference.version}`))
      assert.ok(html.includes(`<code>${reference.runId}</code>`))
    } else assert.match(html, /No approved reference/)
  }
  assert.equal((await read(setup, { ...consent, reference: undefined })).consent, undefined)
  assert.equal((await read({ ...setup, reference: undefined }, consent)).consent, undefined)
})

test('a stale or previously unreferenced repair allows a new proposal only when the server releases that occurrence', () => {
  const blocked = (...items: RepairAttempt[]) => blockingRepair(items, attempt.run, attempt.step, attempt.base)
  const released: RepairAttempt = { ...attempt, state: 'stale', blocksNewRepair: false, actions: [] }
  const missing: RepairAttempt = {
    ...attempt, blocksNewRepair: false, actions: [],
    check: { ...attempt.check!, baselineId: null, visual: 'incomplete' },
  }
  assert.equal(blocked(released, missing), undefined)
  assert.equal(blocked({ ...released, blocksNewRepair: undefined })?.id, attempt.id)
  assert.equal(blocked({ ...released, step: 1, blocksNewRepair: true }), undefined)
  assert.equal(blocked({ ...released, mode: 'retest', blocksNewRepair: true }), undefined)
  const newer = { ...attempt, id: 'newer', blocksNewRepair: true }
  assert.equal(blocked(released, newer), newer)
  for (const state of ['unknown', 'published', 'publishing', 'queued', 'generating', 'testing'] as const) {
    const unsafe = { ...released, state }
    assert.equal(blocked(unsafe), unsafe)
  }
})

test('reopening an older failure for a fresh proposal does not select the latest occurrence instead', () => {
  const card: TeamCard = {
    id: attempt.issue, title: 'Receipt', description: '', kind: 'Bug', assignee: '', revision: '1', status: 'In progress',
    issue: { reliable: true, recurred: true, occurrences: [
      { run: 'newer', step: 2, startedAt: '2026-12-15T02:00:00Z', url: '#newer' },
      { run: attempt.run, step: attempt.step, startedAt: '2026-12-15T00:00:00Z', url: '#original' },
    ] },
  }
  const html = render(<TeamRepairRequest card={card} initialFailure={`${attempt.run}:${attempt.step}`}
    data={{ setup, attempts: [{ ...attempt, state: 'stale', blocksNewRepair: false, actions: [] }] }}
    scope={{ ...scope, role: 'contributor' }} disabled={false} submit={() => assert.fail('Unexpected write')}/>)
  assert.match(html, /<option value="failed:0" selected=""/)
  assert.doesNotMatch(html, /<option value="newer:2" selected=""/)
})

test('viewers retain exact patch and independent outcomes but no actions, even with a contributor response', () => {
  const props = { setup, attempt, disabled: false, submit: () => assert.fail('Unexpected write') }
  const html = render(<TeamRepairReview {...props} scope={scope} testAttempt={0}/>)
  assert.match(html, /Functional · passed.*Visual · changed/)
  assert.match(html, /The tests passed, but the result differs from the approved baseline/)
  assert.doesNotMatch(html, /0 failures/)
  assert.match(html, /Failed step 1 · Test attempt 1/)
  assert.match(html, /Activity and source details.*Base commit · <code>b{40}.*Approved baseline at verification · <code>approved/)
  assert.match(html, /Activity and source details.*Expected \$24.00.*Operation key.*e{64}/)
  assert.match(html, /href="\/api\/p\/store\/repairs\/candidate\/patch"/)
  assert.match(html, /Draft publication is disabled/)
  assert.doesNotMatch(html, /Request revision|Approve for draft|Publish draft|Cancel attempt/)
  const contributor = render(<TeamRepairReview {...props} scope={{ ...scope, role: 'contributor' }}/>)
  assert.match(contributor, /Request revision/)
  assert.doesNotMatch(contributor, /Publish draft|Approve for draft/)
  for (const old of [{ ...attempt, state: 'stale' as const }, { ...attempt, consent: undefined },
    { ...attempt, consent: { ...consent, policy: '0'.repeat(64) } }]) {
    assert.doesNotMatch(render(<TeamRepairReview {...props} attempt={old} scope={{ ...scope, role: 'contributor' }}/>), /Request revision/)
  }
})

test('approval and publication are distinct opt-ins requiring clean evidence and a session-authorized action', () => {
  const clean: RepairAttempt = {
    ...attempt, state: 'review', actions: ['approve'], check: { ...attempt.check!, visual: 'passed' },
  }
  const decision = (item: RepairAttempt, role: TeamScope['role'] = 'reviewer') =>
    render(<RepairDecision setup={{ ...setup, publish: true }} attempt={item} scope={{ ...scope, role }}
      disabled={false} submit={() => assert.fail('Unexpected write')}/>)
  assert.equal(decision(clean, 'viewer'), '')
  assert.equal(decision(clean, 'contributor'), '')
  assert.equal(decision({ ...clean, check: attempt.check }), '')
  assert.equal(decision({ ...clean, check: { ...clean.check!, baselineId: null } }), '')
  assert.equal(decision({ ...clean, state: 'approved', actions: [] }), '')
  assert.equal(decision({ ...clean, consent: { ...consent, reference: { runId: 'approved', version: 2 } } }), '')
  assert.match(decision(clean), /disabled="">Approve for draft PR/)
  assert.match(decision(clean), /<code>b{40}<\/code>/)
  assert.doesNotMatch(decision(clean), /Publish draft PR/)
  const publish = decision({ ...clean, state: 'approved', actions: ['publish'] })
  assert.match(publish, /disabled="">Publish draft PR/)
  assert.doesNotMatch(publish, /Approve for draft PR/)
})

test('an outdated decision remains inspectable without authorization to publish, approve or revise', () => {
  const old: RepairAttempt = {
    ...attempt, state: 'stale', approval: { by: 'prior-reviewer', at: '2026-12-15T00:00:00Z' },
    check: { ...attempt.check!, visual: 'passed', baselineId: 'old-reference' },
    actions: ['approve', 'publish', 'revise'],
  }
  const props = {
    attempt: old, setup: { ...setup, publish: true }, scope: { ...scope, role: 'reviewer' as const },
    disabled: false, submit: () => assert.fail('Unexpected write'),
  }
  const html = render(<TeamRepairReview {...props}/>)
  assert.match(html, /Previously approved by @prior-reviewer/)
  assert.match(html, /Approved baseline at verification · <code>old-reference/)
  assert.doesNotMatch(html, /Request revision|Publish draft PR|Approve for draft PR/)
  assert.equal(render(<RepairDecision {...props}/>), '')
})

test('a rejected consent stays rejected until the user explicitly authorizes a new proposal', async () => {
  const sent: string[] = []
  const user: TeamScope = {
    ...scope, role: 'contributor',
    async request(path, init) {
      assert.equal(path, '/repairs')
      sent.push(String(init?.body))
      return Response.json({ error: 'Approved reference changed. Review again.' }, { status: 409 })
    },
  }
  const original: RepairRequest = {
    requestId: crypto.randomUUID(), issue: attempt.issue, action: 'repair', run: attempt.run, step: attempt.step,
    base: attempt.base, policy: consent.policy, consent: consent.digest,
  }
  const response = await requestRepairs(user, attempt.issue, new AbortController().signal, original)
  assert.match(response.error!, /reference changed/)
  assert.deepEqual(sent, [JSON.stringify(original)])
})

function run(id: string, screenshot: string, color: string) {
  const passed = { status: 'passed', durationMs: 10 }
  return runSchema.parse({
    ...passed, version: 1, id, project: 'store', startedAt: '2026-12-15T00:00:00Z',
    browser: 'chromium', viewport: { width: 900, height: 600 },
    flows: [{ id: 'receipt', name: 'Receipt', status: 'passed', attempts: [{ ...passed, steps: [{
      ...passed, name: 'Total', checkpoints: [{
        name: 'Total', screenshot, brand: { colors: [color], fonts: ['Inter'], logos: [] },
        motion: [{ target: 'summary', property: 'width', easing: 'linear', durationMs: 300 }],
      }],
    }] }] }],
  })
}

test('retest images use the private evidence path, with change, reference and observation context', () => {
  const current = run('retest', 'a'.repeat(64), '#dc2626')
  const baseline = run('approved', 'b'.repeat(64), '#2563eb')
  const html = render(<TeamRepairEvidence run={current} baseline={baseline} attempt="candidate"/>)
  assert.match(html, /Receipt · passed.*<h3>Total<\/h3>.*<select aria-label="Retest step"/)
  assert.match(html, /Visual, Brand changed/)
  assert.match(html, /\/api\/p\/store\/repairs\/candidate\/asset\?hash=a{64}/)
  assert.doesNotMatch(html, /\/api\/p\/store\/asset\?hash=a/)
  assert.match(html, /#2563eb.*#dc2626.*<details><summary>Unchanged details<\/summary>.*Motion timeline.*Inter/)
  const incomplete = render(<TeamRepairEvidence run={current} attempt="candidate"/>)
  assert.match(incomplete, /No approved comparison available/)
  assert.doesNotMatch(incomplete, /Visual, Brand changed/)
})

test('ambiguous POST is not retried automatically and user retries send identical pinned commands', async () => {
  const signal = new AbortController().signal
  const payloads: string[] = []
  const user: TeamScope = {
    ...scope, role: 'contributor',
    async request(path, init) {
      assert.equal(path, '/repairs')
      assert.equal(init?.method, 'POST')
      payloads.push(String(init?.body))
      if (payloads.length === 1) throw Error('lost response')
      return Response.json({ setup, attempts: [attempt] })
    },
  }
  const command: RepairRequest = {
    requestId: crypto.randomUUID(), issue: 'card', action: 'repair', run: 'failed', step: 0,
    base: attempt.base, policy: consent.policy, consent: consent.digest,
  }
  await assert.rejects(requestRepairs(user, 'card', signal, command), /lost response/)
  assert.equal(payloads.length, 1)
  const result = await requestRepairs(user, 'card', signal, command)
  assert.deepEqual(result.data?.attempts, [attempt])
  assert.deepEqual(payloads, [JSON.stringify(command), JSON.stringify(command)])
})

test('deny access and reject mixed issue responses rather than showing another issue', async () => {
  const signal = new AbortController().signal
  const user = { ...scope, request: async () => new Response(null, { status: 403 }) }
  assert.match((await requestRepairs(user, 'card', signal)).error!, /Access denied/)
  await assert.rejects(requestRepairs({ ...scope, request: async path => {
    assert.equal(path, '/repairs?issue=wrong%26issue')
    return Response.json({ setup, attempts: [attempt] })
  } }, 'wrong&issue', signal))
})
