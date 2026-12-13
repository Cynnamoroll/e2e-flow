import { strict as assert } from 'node:assert'
import test from 'node:test'
import { runSchema } from '../shared/schema'
import { review } from './review'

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
