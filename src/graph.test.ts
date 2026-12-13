import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Attempt, Checkpoint, Run, Step } from '../shared/schema'
import { buildGraph, edgeVisitIndex } from './graph'
import MapView from './Map'

const a = 'a'.repeat(64)
const b = 'b'.repeat(64)

function step(name: string, ...checkpoints: Checkpoint[]): Step {
  return { name, checkpoints, durationMs: 10, status: 'passed' }
}

function attempt(...steps: Step[]): Attempt {
  return { status: 'passed', durationMs: 50, steps }
}

function run(id: string, ...flows: Attempt[][]): Run {
  return {
    id, version: 1, status: 'passed', startedAt: '2026-12-13T00:00:00Z',
    durationMs: 100, project: 'Shop', browser: 'chromium', viewport: { width: 900, height: 600 },
    flows: flows.map((attempts, i) => ({ id: `flow-${i}`, name: `Flow ${i}`, status: 'passed', attempts })),
  }
}

const cart = { name: 'Cart', screenId: 'cart', screenshot: a }
const pay = { name: 'Pay', screenId: 'pay', action: 'Continue', screenshot: b }

test('merges only explicit screens while retaining directed actions, cycles, retries and distinct captures', () => {
  const current = run('current', [
    attempt(step('Review', cart), step('browser.evaluate'), step('Next', pay)),
    attempt(step('Review', cart), step('Next', { ...pay, action: 'Express' })),
  ], [
    attempt(step('Review', { ...cart, screenshot: b }), step('Next', pay), step('Return', cart)),
  ])
  const graph = buildGraph(current, [current], null)
  assert.deepEqual(graph.nodes.map(n => n.id), ['cart', 'pay'])
  assert.deepEqual(graph.nodes[0].visits.map(v => [v.flow, v.attempt, v.screenshot]), [
    ['Flow 0', 1, a], ['Flow 0', 2, a], ['Flow 1', 1, b], ['Flow 1', 1, a],
  ])
  assert.deepEqual(graph.edges.map(e => [e.from, e.to, e.action, e.visits.length]), [
    ['cart', 'pay', 'Continue', 2], ['cart', 'pay', 'Express', 1], ['pay', 'cart', undefined, 1],
  ])
  assert.equal(graph.edges[0].visits[1].href, '#runs?run=current&step=6')
})

test('a repeated cart action retains both exact endpoints through retries and helper steps', () => {
  const edit = { name: 'Edit quantity', screenId: 'edit', action: 'Edit quantity' }
  const saved = { ...cart, action: 'Save changes', screenshot: b }
  const current = run('loop', [attempt(step('Cart', cart))], [
    attempt(step('Cart', cart), step('Edit', edit), step('wait'), step('Saved', saved)),
    attempt(step('Cart', cart), step('Edit', edit), step('wait'), step('Saved', saved)),
  ])
  const { edges } = buildGraph(current, [current], null)
  assert.equal(edges.length, 2)
  const [toEditor, save] = edges
  assert.equal(edgeVisitIndex(save, 'to'), 4)
  assert.equal(edgeVisitIndex(save, 'to', 6), 8)
  assert.equal(edgeVisitIndex(save, 'from', 8), 6)
  assert.equal(edgeVisitIndex(toEditor, 'from', 6), 5)
  assert.equal(edgeVisitIndex(toEditor, 'to', 1), 2)
})

test('a saved-cart deep link pins its screenshot, title and exact step before earlier failures', () => {
  const current = run('loop', [attempt({ ...step('Cart', cart), status: 'failed' })], [
    attempt(step('Cart', cart), step('Edit quantity', { name: 'Edit quantity', screenId: 'edit' }),
      step('Saved cart', { ...cart, name: 'Saved cart', action: 'Save changes', screenshot: b })),
  ])
  function render(query: string) {
    const route = `#map?run=loop&node=cart${query}`
    return renderToStaticMarkup(createElement(MapView, { runs: [current], baselineId: null, route }))
  }
  for (const query of ['&visit=3', '&flow=Flow+1&visit=3']) {
    const [canvas, inspector] = render(query).split('<aside')
    assert.match(canvas, /aria-pressed="true" title="Inspect Saved cart"/)
    assert.match(canvas, new RegExp(`hash=${b}`))
    const first = inspector.split('</article>')[0]
    assert.match(first, /<h2>Saved cart<\/h2>/)
    assert.match(first, /aria-current="true"/)
    assert.match(first, /Flow 1.*Step 4.*Save changes/)
    assert.match(first, /href="#runs\?run=loop&amp;step=3"/)
    assert.match(first, new RegExp(`hash=${b}`))
  }
  for (const query of ['', '&flow=Flow+0&visit=3']) {
    const first = render(query).split('<aside')[1].split('</article>')[0]
    assert.match(first, /Step 1/)
    assert.doesNotMatch(first, /Saved cart/)
  }
})

test('server renders without a browser and disambiguates same-name flows without breaking legacy links', () => {
  const current = run('same-title', [attempt(step('Cart', cart), step('Pay', pay))],
    [attempt(step('Cart', { ...cart, screenshot: b }), step('Pay', pay))])
  current.flows.forEach(flow => { flow.name = 'Order' })
  function render(route: string) {
    return renderToStaticMarkup(createElement(MapView, { runs: [current], baselineId: null, route }))
  }
  const initial = render('')
  assert.match(initial, /Order · flow-0/)
  assert.match(initial, /Order · flow-1/)
  assert.match(render('#map?flow=Order&node=cart'), /2 visits/)
  const filtered = render('#map?flow=Order&flowId=flow-1&node=cart&visit=0')
  assert.match(filtered, /1 visit/)
  assert.match(filtered, /Step 3/)
  assert.doesNotMatch(filtered, /Step 1|aria-current="true"/)
})

test('counts compatible runs once per observed node and edge without importing historical branches', () => {
  const selected = run('selected', [attempt(step('Open', cart, pay))])
  const other = run('prior', [attempt(step('Open', cart, pay, cart, pay, { name: 'Cart', screenId: 'alt' }))])
  const history = [selected, selected, other, { ...other, id: 'wrong-project', project: 'Inventory' },
    { ...other, id: 'wrong-browser', browser: 'webkit' }, { ...other, id: 'unknown-size', viewport: undefined },
    run('new-action', [attempt(step('Open', cart, { ...pay, action: 'Buy' }))])]
  const graph = buildGraph(selected, history, null)
  assert.equal(graph.runCount, 3)
  assert.deepEqual(graph.nodes.map(n => [n.id, n.runCount]), [['cart', 3], ['pay', 3]])
  assert.deepEqual(graph.edges.map(e => e.runCount), [2])
})

test('keeps legacy attempts separate, breaks unknown checkpoint links and preserves review offsets', () => {
  const current = run('mixed', [
    { ...attempt(step('Cart', { name: 'Cart', screenshot: a })), screenshot: b },
    attempt(step('Cart')),
  ], [attempt({ ...step('Repeated', cart, { name: 'Unknown' }, pay), screenshot: 'c'.repeat(64) })], [])
  const graph = buildGraph(current, [current], null)
  assert.deepEqual(graph.lanes.map(l => [l.flow, l.attempt, l.visits.length]), [
    ['Flow 0', 1, 2], ['Flow 0', 2, 1], ['Flow 2', 0, 0],
  ])
  assert.deepEqual(graph.edges, [])
  assert.deepEqual(graph.nodes.map(n => n.visits[0].index), [4, 6])
  assert.deepEqual(buildGraph(run('empty'), [], null).nodes, [])
})

test('keeps standalone failures and changed assertions separate from successful screen visits', () => {
  const reference = run('reference', [attempt(step('Cart', cart), { ...step('flow-checkpoint'), screenshot: a },
    { ...step('Receipt comparison'), screenshot: a }, step('Total'))])
  const current = structuredClone(reference)
  current.id = 'current'
  const steps = current.flows[0].attempts[0].steps
  steps[0].checkpoints[0].screenshot = b
  steps[1].screenshot = b
  steps[2].screenshot = b
  steps[3].status = 'failed'
  steps[3].error = 'Unexpected total'
  const graph = buildGraph(current, [reference, current], reference.id)
  assert.equal(graph.nodes[0].visits[0].status, 'passed')
  assert.deepEqual(graph.nodes[0].visits[0].changes, ['Visual'])
  assert.deepEqual(graph.issues.map(i => [i.index, i.title, i.failure]), [
    [2, 'Receipt comparison', undefined], [3, 'Total', 'Unexpected total'],
  ])
})

test('a failed checkpoint uses the parent error when the nested assertion carries the detail', () => {
  const failed = attempt(step('Cart', cart), { ...step('Confirm', pay), status: 'failed' },
    { ...step('Total'), status: 'failed', error: 'Expected $24' })
  failed.status = 'failed'
  failed.error = 'Expected $24'
  const graph = buildGraph(run('nested', [failed]), [], null)
  assert.equal(graph.nodes[0].visits[0].failure, undefined)
  assert.equal(graph.nodes[1].visits[0].failure, 'Expected $24')
  assert.equal(graph.issues[0].index, 2)
  failed.steps[1].error = 'Specific checkpoint error'
  assert.equal(buildGraph(run('specific', [failed]), [], null).nodes[1].visits[0].failure, 'Specific checkpoint error')
})
