import { strict as assert } from 'node:assert'
import test from 'node:test'
import { runSchema, type Run } from '../shared/schema'
import { bugDraft, failureSummary, failureTitle } from './failure'
import { review, reviewRun } from './review'

const step = {
  name: 'Confirm', status: 'passed', durationMs: 420,
  checkpoints: [{
    name: 'Summary', screenshot: 'a'.repeat(64),
    brand: { colors: ['#222'], fonts: ['Inter'], logos: ['/logo.svg'] },
    motion: [{ target: 'receipt', property: 'opacity', durationMs: 200, easing: 'linear' }],
  }],
}
function run(id: string) {
  return runSchema.parse({
    version: 1, id, project: 'Shop', startedAt: '2026-12-13T00:00:00Z',
    status: 'passed', durationMs: 840, browser: 'Chromium', viewport: { width: 800, height: 600 },
    flows: [{
      id: 'checkout', name: 'Checkout', status: 'passed',
      attempts: [{ status: 'passed', durationMs: 840, steps: [step, step] }],
    }],
  })
}

test('project and uncertain legacy references never become current captures or hide failed actuals', () => {
  const current = run('candidate')
  const baseline = run('baseline')
  const matcher = {
    name: 'screen vs receipt.png', status: 'passed' as const, durationMs: 2, checkpoints: [], screenshot: 'a'.repeat(64),
  }
  const steps = current.flows[0].attempts[0].steps
  baseline.flows[0].attempts[0].steps = [matcher]
  for (const screenshotSource of [undefined, 'project-reference'] as const) {
    steps[0] = { ...matcher, screenshotSource }
    const [entry] = review(current, baseline)
    assert.equal(entry.before, matcher.screenshot)
    assert.equal(entry.after, undefined)
    assert.equal(entry.screenshot, undefined)
    assert.match(entry.note, /project reference/i)
    assert.deepEqual(entry.changes, [])
    assert.equal(review(current)[0].after, undefined)
  }
  steps[0] = { ...matcher, status: 'failed', screenshot: 'b'.repeat(64), screenshotSource: 'actual' }
  const [failure] = review(current, baseline)
  assert.equal(failure.before, matcher.screenshot)
  assert.equal(failure.after, steps[0].screenshot)
  assert.deepEqual(failure.changes, ['Visual'])
  assert.match(failure.note, /older report omitted its source/)
  steps[0] = { ...matcher, screenshotSource: 'actual' }
  assert.equal(review(current, baseline)[0].after, matcher.screenshot)
})

test('compares repeated checkpoints without mixing steps and retains assertion failures', () => {
  const current = run('candidate')
  const steps = current.flows[0].attempts[0].steps
  const capture = steps[1].checkpoints[0]
  capture.screenshot = 'b'.repeat(64)
  capture.motion![0].durationMs = 800
  capture.brand!.logos = []
  steps.unshift({ name: 'Open', status: 'failed', durationMs: 10, error: 'Expected 200', checkpoints: [] })
  const [failure, first, second] = review(current, run('reference'))
  assert.equal(failure.failure, 'Expected 200')
  assert.equal(failure.before, undefined)
  assert.deepEqual(first.changes, [])
  assert.deepEqual(second.changes, ['Visual', 'Motion', 'Brand'])
  assert.equal(second.motion[0].before?.duration, 200)
  assert.equal(second.motion[0].after?.duration, 800)
  assert.equal(second.brand[2].after, undefined)
})

test('does not invent a comparison without a compatible approved reference', () => {
  const current = run('candidate')
  const baseline = run('reference')
  for (const reference of [undefined, current, { ...baseline, browser: 'WebKit' },
    { ...baseline, viewport: undefined }, { ...baseline, project: 'Other' }]) {
    const [entry] = review(current, reference)
    assert.equal(entry.compare, false)
    assert.equal(entry.before, undefined)
    assert.equal(entry.after, 'a'.repeat(64))
    assert.ok(entry.note)
    assert.deepEqual(entry.changes, [])
  }
})

test('unknown or mixed browser and viewport never compare, while known-scope approvals still do', () => {
  const without = (source: Run, ...keys: ('browser' | 'viewport')[]) => {
    const copy = structuredClone(source)
    for (const key of keys) delete copy[key]
    return copy
  }
  const current = run('candidate')
  const baseline = run('reference')
  current.flows[0].attempts[0].steps[1].checkpoints[0].screenshot = 'b'.repeat(64)
  const pairs: [Run, Run][] = [
    [without(current, 'browser'), without(baseline, 'browser')],
    [without(current, 'viewport'), without(baseline, 'viewport')],
    [without(current, 'browser', 'viewport'), without(baseline, 'browser', 'viewport')],
    [without(current, 'browser'), baseline],
    [current, without(baseline, 'viewport')],
    [without(current, 'browser'), without(baseline, 'viewport')],
    [{ ...current, browser: ' ' }, { ...baseline, browser: ' ' }],
    [{ ...current, browser: 'unknown' }, { ...baseline, browser: 'unknown' }],
    [{ ...current, browser: ' Unknown ' }, { ...baseline, browser: ' Unknown ' }],
    [{ ...current, browser: 'UNKNOWN' }, baseline],
  ]
  for (const [index, [a, b]] of pairs.entries()) {
    const { entries, missing } = reviewRun(a, b)
    assert.deepEqual(missing, [], `pair ${index}`)
    for (const entry of entries) {
      assert.equal(entry.compare, false, `pair ${index}`)
      assert.equal(entry.before, undefined)
      assert.deepEqual(entry.changes, [])
      assert.match(entry.note, /Browser or viewport not recorded/)
    }
  }
  const known = review(current, baseline)
  assert.ok(known.every(entry => entry.compare))
  assert.deepEqual(known[1].changes, ['Visual'])
})

test('distinguishes missing observations from captured empty lists and matches attempt scope', () => {
  const current = run('candidate')
  const attempts = current.flows[0].attempts
  delete attempts[0].steps[0].checkpoints[0].motion
  attempts[0].steps[1].checkpoints[0].motion = []
  attempts.push({ status: 'failed', durationMs: 100, steps: [], error: 'Timed out', screenshot: 'b'.repeat(64) })
  const [missing, empty, retry] = review(current, run('reference'))
  assert.match(missing.note, /Incomplete evidence: motion/)
  assert.deepEqual(missing.changes, [])
  assert.deepEqual(empty.changes, ['Motion'])
  assert.equal(retry.failure, 'Timed out')
  assert.equal(retry.before, undefined)
  assert.equal(retry.after, 'b'.repeat(64))
})

test('runner screenshot helpers follow their checkpoint across insertions, deletions and retries', () => {
  function capture(name: string, hash: string) {
    const screenshot = hash.repeat(64)
    const data = { status: 'passed' as const, durationMs: 1 }
    return [
      { ...data, name, screenshot, checkpoints: [{ name, screenshot }] },
      { ...data, name: 'browser.evaluate', checkpoints: [] },
      { ...data, name: 'flow-checkpoint', screenshot, checkpoints: [] },
    ]
  }
  const baseline = run('reference')
  baseline.flows[0].attempts[0].steps = [...capture('Cart', 'a'), ...capture('Receipt', 'b')]
  const current = structuredClone(baseline)
  current.id = 'current'
  current.flows[0].attempts[0].steps.splice(3, 0, ...capture('Review', 'c'))
  for (const rows of [review(current, baseline), review(baseline, current)]) {
    assert.deepEqual(rows.flatMap(row => row.changes), [])
    assert.equal(rows.at(-1)?.before, 'b'.repeat(64))
  }
  const inserted = review(current, baseline)[5]
  assert.equal(inserted.before, undefined)
  assert.match(inserted.note, /No matching/)
  current.flows[0].attempts.push({ status: 'passed', durationMs: 2, steps: capture('Receipt', 'd') })
  assert.equal(review(current, baseline).at(-1)?.before, undefined)
})

test('conflicting tagged screens do not share evidence, including their screenshot helpers', () => {
  function tagged(id: string, screenId?: string) {
    const result = run(id)
    const attempt = result.flows[0].attempts[0]
    const point = attempt.steps[0].checkpoints[0]
    point.screenId = screenId
    point.screenshot = (id === 'current' ? 'c' : 'b').repeat(64)
    attempt.steps[1] = { name: 'flow-checkpoint', status: 'passed', durationMs: 1, screenshot: point.screenshot, checkpoints: [] }
    return result
  }
  const current = tagged('current', 'cart')
  for (const row of review(current, tagged('reference', 'payment'))) {
    assert.equal(row.compare, false)
    assert.equal(row.before, undefined)
    assert.deepEqual(row.changes, [])
    assert.match(row.note, /screen/i)
  }
  for (const id of [undefined, 'cart']) {
    assert.deepEqual(review(current, tagged('reference', id)).map(row => row.changes), [['Visual'], ['Visual']])
  }
})

test('summaries use observed runner facts, not guesses about ambiguous or negated assertions', () => {
  const text = 'expect.toHaveText failed\nlocator: getByTestId("total")\nexpected: text "$24.00"\nobserved: text "$42.00" (match count 1)'
  assert.equal(failureSummary(text), 'Expected $24.00, saw $42.00')
  assert.equal(failureSummary(text.replace('count 1', 'count 2')), 'expect.toHaveText failed')
  assert.equal(failureSummary(text.replace('expected: text', 'expected: not text')), 'expect.toHaveText failed')
  assert.equal(failureTitle('getByTestId("total")', text), 'Total assertion')
  assert.equal(failureTitle('Confirm', text), 'Confirm')
  assert.equal(failureSummary('expect.toHaveScreenshot failed\n18079 pixels (3.3% of the image) differ from snapshots/file.png'), '18,079 pixels differ')
  assert.equal(failureTitle('screen vs receipt.png'), 'Receipt screenshot')
  assert.equal(failureSummary('Service unavailable\nat example.ts:12'), 'Service unavailable')
})

test('manual Board drafts preserve exact evidence links without raw assertion or user-supplied text', () => {
  const entry = review(run('candidate'))[0]
  entry.failure = 'expect.toHaveText failed\nobserved: private input'
  entry.flow = 'private flow'
  entry.title = 'private label'
  assert.deepEqual(bugDraft('candidate', 3, entry, 'Motion'), {
    title: 'Text assertion failed · Step 4',
    description: 'Run candidate, step 4. Attempt 1.',
    url: '/#runs?run=candidate&step=3&view=Motion',
  })
})
