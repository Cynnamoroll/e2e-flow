import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkpointSchema, runSchema } from '../shared/schema.js'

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
  for (const screenId of ['a', 'cart-2', 'a'.repeat(64)]) {
    assert.equal(checkpointSchema.parse({ name: 'Cart', screenId }).screenId, screenId)
  }
  for (const screenId of ['', 'Cart', 'a b', 'a--b', 'a-', 'a'.repeat(65), '/cart', 'shop.test', 'https://shop.test/cart']) {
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
