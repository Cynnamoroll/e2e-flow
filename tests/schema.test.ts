import assert from 'node:assert/strict'
import { test } from 'node:test'
import { attemptSchema, checkpointSchema, runSchema, stepSchema } from '../shared/schema.ts'

test('native metadata allows source indices and API identifiers, not raw parameters or forward parents', () => {
  const native = { index: 5, parent: 0, kind: 'assertion', api: 'expect.toHaveText' }
  const step = { name: 'Check', durationMs: 1, status: 'passed', checkpoints: [], native }
  assert.deepEqual(stepSchema.parse(step), step)
  for (const change of [{ index: -1 }, { index: 1.5 }, { parent: 5 }, { parent: 7 },
    { kind: 'input value' }, { api: 'fill("value")' }, { api: 'https://example.test' }, { target: 'button' }]) {
    assert(!stepSchema.safeParse({ ...step, native: { ...native, ...change } }).success)
  }
})

test('optional attempt observations are ordered, bounded, and reject raw input fields', () => {
  const screenshot = 'a'.repeat(64)
  const frame = { action: 'Click', screenshot }
  const attempt = { durationMs: 1, status: 'passed', steps: [] }
  const limit = { action: 'Capture limit', error: 'Additional observations omitted' }
  const observations = [{ action: 'Open', screenshot }, ...Array(22).fill(frame), limit]
  assert.deepEqual(attemptSchema.parse({ ...attempt, observations }).observations, observations)
  for (const invalid of [[], [...observations, frame], Array(24).fill(frame), [limit, frame],
    [{ action: 'Customer name', screenshot }], [{ action: 'Fill' }], [{ action: 'Open', screenshot: 'unknown' }],
    [{ ...frame, input: 'value' }], [{ ...frame, action: 'Click #target' }], [{ ...frame, action: 'https://example.test' }],
    [{ ...frame, error: 'Failed\nStack trace' }], [{ ...frame, error: 'x'.repeat(257) }]]) {
    assert(!attemptSchema.safeParse({ ...attempt, observations: invalid }).success)
  }
})

test('version 1 keeps legacy, action-only, and explicitly tagged captures distinct', () => {
  const checkpoints = [
    { name: 'Cart' },
    { name: 'Cart', action: 'View cart' },
    { name: 'Cart', screenId: 'cart' },
    { name: 'Cart', screenId: 'cart', action: 'Retour au panier', screenshot: 'a'.repeat(64) },
    { name: 'Cart', screenId: 'cart', action: 'Añadir artículo', screenshot: 'b'.repeat(64) },
  ]
  const result = { status: 'passed', durationMs: 100 }
  const run = {
    version: 1, id: 'journey', project: 'fixture', startedAt: '2026-01-01T00:00:00Z', ...result,
    flows: [{
      id: 'shop', name: 'Shop', status: 'passed',
      attempts: [{ ...result, steps: [{ ...result, name: 'Browse', checkpoints }] }],
    }],
  }
  assert.deepEqual(runSchema.parse(run), run)
})

test('screen IDs are bounded explicit slugs, never URLs or inferred names', () => {
  for (const screenId of ['a', 'cart-2', 'a'.repeat(64), 'checkout/receipt', 'settings/brand-theme', 'shop/checkout/cart-2']) {
    assert.equal(checkpointSchema.parse({ name: 'Cart', screenId }).screenId, screenId)
  }
  for (const screenId of ['', 'Cart', 'a b', 'a--b', 'a-', 'a'.repeat(65), '/cart', 'cart/', 'checkout//receipt',
    'settings/Brand', 'cart/2', 'cart/../receipt', 'settings/a b', 'shop.test', 'https://shop.test/cart']) {
    assert.equal(checkpointSchema.safeParse({ name: 'Cart', screenId }).success, false)
  }
})

test('action labels reject URLs, addresses, multiline text and oversized input', () => {
  for (const action of ['Go back', 'Review & pay', '确认订单', 'x'.repeat(80)]) {
    assert.equal(checkpointSchema.parse({ name: 'Cart', action }).action, action)
  }
  for (const action of ['', ' ', ' Go', 'Go ', 'Go\nback', 'x'.repeat(81), '12345', 'https://shop.test', 'shop.test', 'x@example.test', 'token=abc']) {
    assert.equal(checkpointSchema.safeParse({ name: 'Cart', action }).success, false)
  }
})
