import assert from 'node:assert/strict'
import test from 'node:test'
import { runSchema } from '../shared/schema'
import { captureItem, journeyGallery } from './Visual'
import { review } from './review'

const cart = '1'.repeat(64)
const receipt = '2'.repeat(64)
const changed = '3'.repeat(64)

function fixture(id: string) {
  const status = id === 'candidate' ? 'failed' : 'passed'
  const data = { status: 'passed', durationMs: 1 }
  const capture = (name: string, screenshot: string) => ({
    ...data, name, checkpoints: [{ name, screenshot }],
  })
  const summary = status === 'failed' ? changed : receipt
  const attempt = { ...data, steps: [capture('Prior', cart)] }
  return runSchema.parse({
    id, version: 1, project: 'Paper', status, startedAt: '2026-12-13T00:00:00Z', durationMs: 20,
    browser: 'chromium', viewport: { width: 900, height: 600 },
    flows: [
      { id: 'browse', name: 'Browse', status: 'passed', attempts: [attempt] },
      { id: 'checkout', name: 'Checkout', status, attempts: [attempt, { status, durationMs: 16, steps: [
        capture('Cart', cart),
        { ...capture('Confirm', summary), status, error: status === 'failed' ? 'Wrong amount' : undefined },
        { ...data, name: 'flow-checkpoint', screenshot: summary, checkpoints: [] },
        { ...data, name: 'Assert title', checkpoints: [] },
        capture('Cart', cart),
      ] }] },
    ],
  })
}

test('the expanded pair keeps one-based journey steps and matching failure context without crossing attempts', () => {
  const run = fixture('candidate')
  const entries = review(run, fixture('reference'))
  const { items, first, count } = journeyGallery({ run, entries, index: 3 })
  assert.equal(first, 1)
  assert.equal(count, 2)
  assert.deepEqual(items.map(item => [item.step, item.label, item.hash]), [
    [3, 'Cart', cart], [4, 'Approved', receipt], [4, 'Current', changed], [7, 'Cart', cart],
  ])
  for (const item of items.slice(first, first + count)) {
    assert.equal(item.flow, 'Checkout · Attempt 2')
    assert.equal(item.title, 'Confirm')
    assert.equal(item.status, 'failed · 1 ms')
    assert.equal(item.failure, 'Wrong amount')
    assert.equal(item.approvedHash, receipt)
    assert.equal(item.currentHash, changed)
  }
  const thumbnail = captureItem(run, entries[3], 3, 'current')!
  assert.equal(thumbnail.label, 'Confirm')
  assert.equal(thumbnail.approvedHash, receipt)
  assert.equal(thumbnail.step, 4)
  assert.match(thumbnail.detail!, /Visual changed/)
})

test('reference-only matchers offer no Current fullscreen item, and approved images retain source labels', () => {
  const run = fixture('candidate')
  const baseline = fixture('reference')
  const matcher = { name: 'screen vs receipt.png', status: 'passed' as const, durationMs: 1, screenshot: receipt, checkpoints: [] }
  const steps = run.flows[1].attempts[1].steps
  const approved = baseline.flows[1].attempts[1].steps
  for (const screenshotSource of [undefined, 'project-reference'] as const) {
    approved[1] = steps[1] = { ...matcher, screenshotSource }
    const entries = review(run, baseline)
    const { items, first, count } = journeyGallery({ run, entries, index: 3 })
    assert.equal(count, 1)
    assert.equal(items[first].role, 'approved')
    assert.equal(items[first].approvedLabel, screenshotSource ? 'Project reference' : 'Source unverified')
    assert.equal(items[first].currentHash, undefined)
    assert.equal(captureItem(run, entries[3], 3, 'current'), undefined)
    assert.equal(journeyGallery({ run, entries: review(run), index: 3 }).count, 0)
    steps[1] = { ...matcher, status: 'failed', screenshotSource: 'actual', screenshot: changed }
    const failed = journeyGallery({ run, entries: review(run, baseline), index: 3 })
    assert.deepEqual(failed.items.slice(failed.first, failed.first + failed.count).map(i => i.hash), [receipt, changed])
  }
})

test('incompatible, missing and reference-only captures never borrow another step image', () => {
  const run = fixture('candidate')
  const baseline = fixture('reference')
  const entries = review(run, { ...baseline, browser: 'other' })
  assert.equal(captureItem(run, entries[5], 5, 'current'), undefined)
  const { items, first, count } = journeyGallery({ run, entries, index: 3 })
  assert.equal(count, 1)
  assert.equal(items[first].approvedHash, undefined)
  assert.match(items[first].detail!, /Browser mismatch/)
  delete run.flows[1].attempts[1].steps[1].checkpoints[0].screenshot
  const referenceOnly = journeyGallery({ run, entries: review(run, baseline), index: 3 })
  const item = referenceOnly.items[referenceOnly.first]
  assert.equal(referenceOnly.count, 1)
  assert.equal(item.role, 'approved')
  assert.equal(item.hash, receipt)
  assert.equal(item.currentHash, undefined)
})
