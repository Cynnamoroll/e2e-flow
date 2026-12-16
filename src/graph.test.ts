import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Attempt, Checkpoint, Run, Step } from '../shared/schema'
import { buildGraph, edgeVisitIndex, scopeGraph, searchMap } from './graph'
import MapView from './Map'
import { observedPaths } from './MapCanvas'
import { cardWidth, journeyLayout, zoomAt } from './mapLayout'
import { mapSelection } from './mapSelection'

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

function renderMap(current: Run, route = '', baseline?: Run) {
  return renderToStaticMarkup(createElement(MapView, {
    runs: baseline ? [current, baseline] : [current], baselineId: baseline?.id ?? null, route,
    report: () => assert.fail('Rendering a map must not draft a bug'),
  }))
}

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
  assert.equal(edgeVisitIndex(toEditor, 'to', 8, new Set([5, 6, 8])), 6)
})

test('an incoming edge shared with a passing flow keeps the pinned failed visit', () => {
  const current = run('shared', [attempt(step('Cart', cart), step('Pay', pay))], [
    { ...attempt(step('Cart', cart), { ...step('Pay', pay), status: 'failed', error: 'Wrong total' }), status: 'failed' },
  ])
  current.status = current.flows[1].status = 'failed'
  const graph = buildGraph(current, [current], null)
  const first = mapSelection(graph, current, '#map')
  const selected = mapSelection(graph, current, first.bugLink())
  assert.equal(selected.index, 3)
  const [shared] = graph.edges
  assert.deepEqual(shared.visits.map(v => v.index), [1, 3])
  assert.equal(edgeVisitIndex(shared, 'to', selected.index), 3)
  assert.equal(edgeVisitIndex(shared, 'from', selected.index), 2)
  assert.equal(edgeVisitIndex(shared, 'from', 2), 2)
  assert.equal(edgeVisitIndex(shared, 'to', 2), 3)
  assert.equal(edgeVisitIndex(shared, 'to', undefined, new Set([2, 3])), 3)
})

test('Kestrel bug jumps reveal the entire recorded rollback path and restore the filtered overview', () => {
  const { runs, baselineId }: { runs: Run[]; baselineId: string } =
    JSON.parse(readFileSync(new URL('../demo/fixture/history.json', import.meta.url), 'utf8'))
  const [current, baseline] = runs
  const graph = buildGraph(current, runs, baselineId)
  const select = (route: string) => mapSelection(graph, current, route)
  const firstSteps = current.flows[0].attempts[0].steps
  assert.ok(firstSteps.length >= 8)
  const last = firstSteps.length - 1
  const firstFlow = encodeURIComponent(current.flows[0].name).replaceAll('%20', '+')
  const uniqueNodes = new Set(firstSteps.map(s => s.checkpoints[0].screenId)).size
  const uniqueEdges = new Set(firstSteps.slice(1).map((s, i) =>
    `${firstSteps[i].checkpoints[0].screenId}->${s.checkpoints[0].screenId}`)).size
  for (const filter of ['status=Changed', 'area=releases', 'area=releases&status=Changed', 'q=confirm',
    `flow=${firstFlow}&area=releases&status=Changed`]) {
    const route = `#map?run=${current.id}&${filter}`
    const overview = select(route)
    assert.ok(overview.visible.visits.has(last), 'Rollback confirmation is already in the filtered graph')
    assert.ok(!overview.visible.visits.has(0), 'At least the start of the rollback path is hidden')
    const bug = select(overview.bugLink())
    assert.equal(bug.index, last)
    const path = observedPaths(bug.visible.nodes, bug.visible.edges).find(path => path.some(v => v.index === bug.index))
    assert.deepEqual(path?.map(v => v.index), Array.from({ length: firstSteps.length }, (_, i) => i))
    const html = renderMap(current, bug.here, baseline)
    assert.equal(html.match(/data-active="true"/g)?.length, uniqueNodes)
    assert.equal(html.match(/class="map-line(?: cross)? lit"/g)?.length, uniqueEdges)
    assert.equal(bug.overview, route)
    assert.equal(bug.params.get('return'), route)
    assert.equal(select(bug.bugLink(1)).overview, route)
    assert.equal(select(bug.bugLink(-1)).overview, route)
    assert.equal(select(bug.visitLink(last - 1)).overview, route)
    assert.deepEqual(select(bug.overview).visible.visits, overview.visible.visits)
  }
})

test('macro layout packs 108 screens across nine areas, keeps cycles local and mounts no screenshots', () => {
  const areas = Array.from({ length: 9 }, (_, i) => `area-${i}`)
  const cards = areas.map(area => Array.from({ length: 12 }, (_, i) => ({
    name: `Screen ${i}`, screenId: `${area}/screen-${i}`, screenshot: a,
  })))
  const current = run('scale', ...cards.map((members, i) => [attempt(step('Visit', ...members,
    members[0], cards[(i + 1) % 9][0]))]))
  const { nodes, edges } = buildGraph(current, [current], null)
  assert.equal(nodes.length, 108)
  for (const size of [{ width: 1280, height: 470 }, { width: 1440, height: 650 }, { width: 390, height: 485 }]) {
    const { plan, height, fit, initial } = journeyLayout(nodes, edges, size, size.width > 760)
    assert.ok(initial.scale < .42)
    if (size.width < 760) assert.ok(initial.scale * cardWidth >= 44)
    assert.equal(plan.positions.size, 108)
    assert.equal(plan.areas.length, 9)
    if (size.width > 760) {
      assert.equal(new Set(plan.areas.map(a => a.x)).size, 3)
      assert.equal(new Set(plan.areas.map(a => a.y)).size, 3)
    }
    assert.ok(fit > 0 && fit < .42 && plan.width * fit <= size.width && plan.height * fit <= size.height)
    assert.equal(plan.lines.filter(line => line.cross).length, 9)
    assert.equal(plan.lines.length, edges.length)
    for (const line of plan.lines) {
      assert.doesNotMatch(line.path, /NaN|Infinity/)
      assert.ok(line.x >= 0 && line.x <= plan.width && line.y >= 0 && line.y <= plan.height)
    }
    for (const area of plan.areas) {
      assert.ok(area.x >= 0 && area.y >= 0 && area.width + area.x <= plan.width && area.height + area.y <= plan.height)
      for (const node of area.nodes) {
        const { x, y } = plan.positions.get(node.id)!
        assert.ok(x >= area.x && y >= area.y && x + cardWidth <= area.width + area.x && y + height <= area.height + area.y)
      }
    }
  }
  const html = renderMap(current)
  assert.match(html, /data-tier="macro"/)
  assert.equal(html.match(/class="map-card"/g)?.length, 108)
  assert.match(html, /map-minimap/)
  assert.doesNotMatch(html, /<img /)
})

test('parallel, crossing and return action pills stay clear of cards and other pill stacks', () => {
  const pages = Array.from({ length: 6 }, (_, i) => ({ name: `Page ${i}`, screenId: `shop/page-${i}` }))
  const current = run('actions', [attempt(step('Visit', ...pages))],
    [attempt(step('Cross', pages[0], pages[3], pages[2], pages[5]))],
    [attempt(step('Reverse', pages[5], pages[2], pages[3], pages[0]))],
    [attempt(step('Alternate', pages[2], { ...pages[3], action: 'Open order' }))])
  const { nodes, edges } = buildGraph(current, [current], null)
  const { plan, height } = journeyLayout(nodes, edges, { width: 840, height: 600 }, true)
  assert.ok(plan.lines.some(line => line.actions.length > 1))
  for (const [i, line] of plan.lines.entries()) {
    const radius = 16 * line.actions.length
    for (const other of plan.lines.slice(0, i)) {
      assert.ok(Math.abs(line.x - other.x) >= 104 || Math.abs(line.y - other.y) >= radius + 16 * other.actions.length)
    }
    for (const point of plan.positions.values()) {
      assert.ok(line.x + 50 <= point.x || line.x - 50 >= point.x + cardWidth ||
        line.y + radius <= point.y || line.y - radius >= point.y + height)
    }
  }
})

test('large flat runs group by first flow; small flat runs keep a clean canvas and fit on tablets', () => {
  const current = run('flat', [attempt(step('Checkout', cart, pay, cart))])
  const { nodes, edges } = buildGraph(current, [current], null)
  const { plan, fit } = journeyLayout(nodes, edges, { width: 768, height: 774 }, true)
  assert.equal(plan.areas.length, 0)
  assert.equal(plan.lines.length, 2)
  assert.ok(fit >= .85 && fit * plan.width <= 768 && fit * plan.height <= 774)
  const large = run('large', [attempt(step('Checkout', cart))], [attempt(step('Pages', cart, ...Array.from({ length: 12 },
    (_, i) => ({ name: `Page ${i}`, screenId: `page-${i}` }))))])
  const graph = buildGraph(large, [large], null)
  assert.equal(graph.nodes[0].area, 'Flow 0')
  assert.ok(graph.nodes.slice(1).every(n => n.area === 'Flow 1'))
})

test('zoom keeps the pointer over the same world position including clamped extremes', () => {
  const camera = { scale: .25, x: 32, y: -15 }
  const anchor = { x: 212, y: 85 }
  for (const factor of [.01, 1.2, 100]) {
    const next = zoomAt(camera, factor, anchor, .1)
    assert.ok(next.scale >= .1 && next.scale <= 2)
    assert.equal((anchor.x - next.x) / next.scale, 720)
    assert.equal((anchor.y - next.y) / next.scale, 400)
  }
})

test('Failing paths retain recorded context across areas but not passing retries or adjacent flows', () => {
  const begin = { ...cart, screenId: 'shop/cart' }
  const end = { ...pay, screenId: 'checkout/pay' }
  const other = { name: 'Other', screenId: 'settings/preferences' }
  const current = run('paths', [
    attempt(step('Cart', begin), { ...step('Pay', end), status: 'failed', error: 'Receipt is stale' }),
    attempt(step('Retry', begin, other, end)),
  ], [attempt(step('Settings', other))])
  const graph = buildGraph(current, [current], null)
  const failed = mapSelection(graph, current, '#map?run=paths&status=Failing+paths')
  assert.deepEqual(failed.visible.nodes.map(n => n.id), ['shop/cart', 'checkout/pay'])
  assert.deepEqual(failed.visible.edges.map(e => [e.from, e.to]), [['shop/cart', 'checkout/pay']])
  assert.deepEqual(failed.visible.nodes[0].visits.map(v => v.index), [0])
  assert.equal(mapSelection(graph, current, failed.bugLink()).index, 1)
  assert.equal(mapSelection(graph, current, failed.bugLink()).overview, failed.overview)
  assert.equal(mapSelection(graph, current, '#map?area=checkout').visible.nodes.length, 1)
  assert.equal(mapSelection(graph, current, '#map?area=checkout').visible.edges.length, 0)
  const shop = mapSelection(graph, current, '#map?area=shop')
  const outside = mapSelection(graph, current, shop.bugLink())
  assert.equal(outside.index, 1)
  assert.equal(outside.overview, shop.overview)
  assert.equal(outside.visible.nodes.length, 3)
  assert.equal(mapSelection(graph, current, outside.visitLink(0)).overview, shop.overview)
  for (const query of ['checkout', 'receipt IS stale', 'PAY']) assert.equal(searchMap(failed.visible, query)[0].index, 1)
  assert.equal(searchMap(failed.visible, 'Flow 0').length, 2)
  assert.equal(searchMap(failed.visible, 'preferences').length, 0)
})

test('a saved-cart deep link pins its screenshot, title and exact step before earlier failures', () => {
  const current = run('loop', [attempt({ ...step('Cart', cart), status: 'failed' })], [
    attempt(step('Cart', cart), step('Edit quantity', { name: 'Edit quantity', screenId: 'edit' }),
      step('Saved cart', { ...cart, name: 'Saved cart', action: 'Save changes', screenshot: b })),
  ])
  function render(query: string) {
    const route = `#map?run=loop&node=cart${query}`
    return renderMap(current, route)
  }
  for (const query of ['&visit=3', '&flow=Flow+1&visit=3']) {
    const canvas = render(`${query}&panel=journey`)
    assert.match(canvas, /aria-pressed="true" title="Inspect Saved cart"/)
    assert.match(canvas, /data-tier="macro"/)
    assert.doesNotMatch(canvas, /map-evidence|Screen details/)
    const first = render(query).split('class="map-evidence"')[1]
    assert.match(first, /<h1[^>]*>Flow 1<\/h1>/)
    assert.match(first, /Saved cart · Step 4 · Attempt 1/)
    assert.match(first, /aria-current="step">Flow 1 · Attempt 1 · Step 4 · Save changes/)
    const href = first.match(/href="#runs\?([^"]+)" class="me-details"/)?.[1]
    assert.ok(href)
    const params = new URLSearchParams(href.replaceAll('&amp;', '&'))
    assert.equal(params.get('run'), 'loop')
    assert.equal(params.get('step'), '3')
    assert.equal(params.get('flow'), query.includes('flow=') ? 'Flow 1' : null)
    assert.match(params.get('return')!, /node=cart&visit=3/)
    assert.match(first, new RegExp(`hash=${b}`))
    assert.doesNotMatch(first, new RegExp(`hash=${a}`))
  }
  assert.match(render(''), /Cart · Step 1 · Attempt 1/)
  const missing = render('&flow=Flow+0&visit=3')
  assert.match(missing, /visit is unavailable.*Step 1/)
  assert.doesNotMatch(missing, /Saved cart|map-evidence/)
})

test('server renders without a browser and disambiguates same-name flows without breaking legacy links', () => {
  const current = run('same-title', [attempt(step('Cart', cart), step('Pay', pay))],
    [attempt(step('Cart', { ...cart, screenshot: b }), step('Pay', pay))])
  current.flows.forEach(flow => { flow.name = 'Order' })
  function render(route: string) {
    return renderMap(current, route)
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
  assert.equal(scopeGraph(graph, current, { flow: '', flowId: '' }).changed, 2)
  const changed = mapSelection(graph, current, '#map?run=current&status=Changed')
  assert.deepEqual([...changed.visible.visits], [0, 2])
  assert.equal(changed.visible.issues[0].title, 'Receipt comparison')
  assert.equal(mapSelection(graph, current, changed.bugLink()).overview, changed.overview)
})

test('review starts on a mapped failure, then retains every unmapped failure in review order', () => {
  const current = run('review', [
    attempt({ ...step('First assertion'), status: 'failed' }),
    attempt(step('Cart', cart), { ...step('Later assertion'), status: 'failed' }),
  ], [attempt({ ...step('Checkout', pay), status: 'failed' })], [])
  current.flows[2].status = 'blocked'
  current.flows.forEach(f => { f.name = 'Cart' })
  const graph = buildGraph(current, [current], null)
  const scope = (flow: string, flowId = '') => scopeGraph(graph, current, { flow, flowId })
  assert.deepEqual(scope('').failures, [3, 0, 2, 4])
  assert.deepEqual(scope('Cart').failures, [3, 0, 2, 4])
  assert.deepEqual(scope('Cart', 'flow-0').failures, [0, 2])
  assert.deepEqual(scope('Cart', 'flow-1').failures, [3])
  assert.deepEqual(scope('Cart', 'flow-2').failures, [4])
  assert.deepEqual(scope('Unknown').failures, [])
  assert.equal(graph.entries[2].attemptIndex, 1)
  assert.equal(graph.entries[4].attemptIndex, undefined)
})

test('failed runs open on the graph; exact step, visit and node links open the drawer beside it', () => {
  const current = run('candidate', [attempt(
    { ...step('No image'), status: 'failed', error: 'Missing order' },
    step('Cart', cart),
    { ...step('Pay', pay), status: 'failed', error: 'Unexpected total' },
  )])
  current.status = 'failed'
  const route = '#map?run=candidate'
  const graph = buildGraph(current, [current], null)
  for (const link of ['', '#map', route, `${route}&panel=journey&visit=2`, `${route}&panel=paths`, `${route}&review=1`]) {
    const html = renderMap(current, link)
    assert.match(html, /map-canvas/)
    assert.match(html, /Bug 1 of 2/)
    assert.match(html, /Fit bugs.*Fit all/)
    assert.doesNotMatch(html, /map-drawer|Journey map|map-evidence/)
  }
  for (const query of ['node=pay', 'node=pay&visit=2', 'visit=2', 'step=2']) {
    const html = renderMap(current, `${route}&${query}`)
    assert.match(html, /map-canvas.*aria-pressed="true" title="Inspect Pay"/)
    assert.match(html, /class="map-drawer".*Bug 1 of 2.*Expand.*Close evidence/)
    assert.match(html, /Pay · Step 3 · Attempt 1/)
    assert.match(html, /Unexpected total/)
  }
  const first = mapSelection(graph, current, route)
  const open = mapSelection(graph, current, first.bugLink())
  assert.equal(open.index, 2)
  const second = mapSelection(graph, current, open.bugLink(1))
  assert.equal(second.index, 0)
  assert.equal(second.bugLink(-1), first.bugLink())
  assert.equal(second.bugLink(1), first.bugLink())
  const plain = renderMap(current, second.here)
  assert.match(plain, /Bug 2 of 2/)
  assert.match(plain, /Runner details.*<pre>Missing order<\/pre>/)
  assert.doesNotMatch(plain, /Highlight Diff|View Current/)
  const passing = renderMap(run('passing', [attempt(step('Cart', cart))]))
  assert.match(passing, /Flow map/)
  assert.doesNotMatch(passing, /map-drawer|Bug navigation|Fit bugs/)
})

test('scoped changed link includes overlapping failures but not matching passing screenshot helpers', () => {
  const baseline = run('baseline', [attempt(step('Cart', cart))],
    [attempt(step('Cart', { ...cart }), { ...step('flow-checkpoint'), screenshot: a })])
  baseline.flows.forEach(flow => { flow.name = 'Order' })
  const current = structuredClone(baseline)
  current.id = 'candidate'
  current.status = 'failed'
  const steps = current.flows[1].attempts[0].steps
  steps[0].status = 'failed'
  steps[0].checkpoints[0].screenshot = steps[1].screenshot = b
  const html = renderMap(current, '#map?run=candidate&flow=Order&flowId=flow-1', baseline)
  assert.match(html, /href="#issues\?run=candidate&amp;flow=Order&amp;flowId=flow-1&amp;kind=Changed"/)
  assert.match(html, /1 changed step/)
  assert.match(html, /Bug 1 of 1/)
  const passing = renderMap(current, '#map?run=candidate&flow=Order&flowId=flow-0', baseline)
  assert.doesNotMatch(passing, /aria-label="Failure evidence"|changed step/)
})

test('bug navigation keeps exact retry and overview filter without accepting external return targets', () => {
  const current = run('loop', [
    attempt(step('Cart', cart), step('Pay', pay)),
    attempt(step('Cart', cart), { ...step('Pay', pay), status: 'failed' }),
  ])
  current.status = 'failed'
  const graph = buildGraph(current, [current], null)
  const selection = (route: string) => mapSelection(graph, current, route)
  const overview = selection('#map?run=loop&flow=Flow+0')
  assert.equal(overview.index, -1)
  const first = selection(overview.bugLink())
  assert.equal(first.index, 3)
  const repeated = selection(first.visitLink(0))
  assert.equal(repeated.index, 0)
  assert.equal(repeated.scope.flow, 'Flow 0')
  assert.equal(repeated.overview, overview.here)
  assert.equal(repeated.details.get('return'), repeated.here)
  assert.equal(selection('#map?run=loop&visit=0&return=https://example.org/').overview, '#map?run=loop')
})

test('unscoped screenshots never get comparison actions or compatible history counts', () => {
  const current = run('candidate', [attempt({ ...step('Cart', cart), status: 'failed' })])
  current.status = 'failed'
  delete current.viewport
  const baseline = { ...current, id: 'previous' }
  const html = renderMap(current, '#map?step=0', baseline)
  assert.match(html, /Comparison unavailable/)
  assert.match(html, /View Current/)
  assert.doesNotMatch(html, /View Approved|Highlight Diff<\/button>|Seen in/)
  assert.equal(buildGraph(current, [current, baseline], baseline.id).runCount, 0)
})

test('review renders the recorded values and both full frames beside a macro graph', () => {
  const baseline = run('before', [attempt(step('Pay', pay))])
  const current = structuredClone(baseline)
  current.id = 'after'
  current.status = 'failed'
  const failed = current.flows[0].attempts[0].steps[0]
  failed.status = 'failed'
  failed.error = 'expect.toHaveText failed\nexpected: text "Free"\nobserved: text "Paid" (match count 1)'
  failed.checkpoints[0].screenshot = a
  const html = renderMap(current, '#map?run=after&step=0', baseline)
  assert.match(html, /Expected<strong>Free<\/strong>.*Observed<strong>Paid<\/strong>/)
  assert.match(html, /Highlight Diff<\/button>/)
  assert.equal(html.match(/Fullscreen/g)?.length, 2)
  assert.equal(html.match(/<img /g)?.length, 2)
  assert.match(html, new RegExp(`View Approved.*hash=${b}.*View Current.*hash=${a}`))
  assert.doesNotMatch(html, /More evidence/)
})

test('initial failure review markup is independent of browser CSS support inside closed More evidence', () => {
  const capture = { ...cart, brand: { colors: ['rgb(40, 33, 72)'], fonts: ['Inter'], logos: [] } }
  const current = run('initial', [attempt({ ...step('Cart', capture), status: 'failed' })])
  current.status = 'failed'
  const prior = Object.getOwnPropertyDescriptor(globalThis, 'CSS')
  try {
    Reflect.deleteProperty(globalThis, 'CSS')
    const server = renderMap(current, '#map?step=0')
    assert.match(server, /More evidence.*rgb\(40, 33, 72\)/)
    Object.defineProperty(globalThis, 'CSS', {
      configurable: true, value: { supports: (name: string, value: string) => name === 'color' && value.startsWith('rgb') },
    })
    assert.equal(renderMap(current, '#map?step=0'), server)
  } finally {
    if (prior) Object.defineProperty(globalThis, 'CSS', prior)
    else Reflect.deleteProperty(globalThis, 'CSS')
  }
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

test('accepted test.fail assertions remain inspectable but cannot outrank actionable failures or changes', () => {
  const accepted = attempt(
    { ...step('Cart', cart), status: 'failed', error: 'Expected cart mismatch' },
    { ...step('Nested assertion'), status: 'failed', error: 'Expected text' },
  )
  accepted.expectedFailure = true
  const candidate = run('candidate', [accepted])
  const baseline = run('reference', [attempt(step('Cart', { ...cart, screenshot: b }))])
  const overview = renderMap(candidate, '', baseline)
  assert.match(overview, /Flow map.*Expected failure/)
  assert.doesNotMatch(overview, /Review failures|changed step|map-status failed/)
  const detail = renderMap(candidate, '#map?step=0', baseline)
  assert.match(detail, /Attempt passed \(expected failure\).*Expected cart mismatch/)
  assert.doesNotMatch(detail, /Failure evidence|Previous failure|Failure 0/)
  const unexpected = attempt(step('Action'))
  unexpected.expectedFailure = true
  unexpected.status = 'failed'
  unexpected.error = 'Test passed unexpectedly'
  candidate.flows[0].attempts.push(unexpected)
  candidate.status = 'failed'
  const graph = buildGraph(candidate, [candidate, baseline], baseline.id)
  const selected = mapSelection(graph, candidate, '#map')
  assert.deepEqual(selected.failures, [3])
  assert.equal(selected.changed, 0)
  assert.equal(selected.index, -1)
  assert.equal(mapSelection(graph, candidate, selected.bugLink()).entry.failure, 'Test passed unexpectedly')
  assert.deepEqual(graph.issues, [])
  assert.equal(graph.entries[1].expectedError, 'Expected text')
  unexpected.steps[0].status = 'failed'
  unexpected.steps[0].error = 'Real assertion failure'
  assert.match(renderMap(candidate, '#map?step=2'), /Bug 1 of 1.*Real assertion failure/)
})

test('native report and observed bundle jump to the diagnostic, keeping every wrapper and retry in the same queue', () => {
  const mismatch = 'expect.toHaveText failed\nlocator: getByTestId("total")\nexpected: text "$24.00"\nobserved: text "$42.00" (match count 1)'
  const confirm: Attempt = {
    ...attempt(
      { ...step('/'), native: { index: 0, kind: 'app', api: 'app.open' } },
      { ...step('Confirm order'), status: 'failed', native: { index: 1, kind: 'step', api: 'test.step' } },
      { ...step('Click'), native: { index: 2, parent: 1, kind: 'locator', api: 'locator.click' } },
      { ...step('getByTestId("total")'), status: 'failed', error: mismatch,
        native: { index: 3, parent: 1, kind: 'assertion', api: 'expect.toHaveText' } },
    ), status: 'failed', error: mismatch, screenshot: a,
  }
  const visual: Attempt = {
    ...attempt(step('/'), step('Click'), { ...step('screen vs receipt.png'), status: 'failed', screenshot: b,
      error: 'Screenshot mismatch', native: { index: 2, kind: 'assertion', api: 'expect.toHaveScreenshot' } }),
    status: 'failed', screenshot: a,
  }
  const current = run('outside', [confirm, structuredClone(confirm)], [attempt(step('/'), step('Invoice'))],
    [visual, structuredClone(visual)])
  current.status = 'failed'
  current.flows.forEach((flow, i) => {
    flow.testId = `case-${i}`
    flow.name = ['Receipt total', 'Invoice status', 'Confirmed receipt'][i]
    flow.status = flow.attempts[0].status
  })
  const route = '#map?run=outside'
  for (const observed of [false, true]) {
    if (observed) confirm.observations = [{ action: 'Click', screenshot: b }]
    const graph = buildGraph(current, [current], null)
    const active = mapSelection(graph, current, route)
    assert.equal(active.index, -1)
    assert.equal(mapSelection(graph, current, active.bugLink()).index, 3)
    assert.deepEqual(active.failures, [3, 1, 8, 6, 14, 18])
    assert.equal(active.entries[1].assertionIndex, 3)
    assert.equal(active.entries[6].assertionIndex, 8)
    const html = renderMap(current, active.bugLink())
    assert.match(html, /6 failed steps across 2 tests/)
    assert.match(html, /Receipt total .*Attempt 1.*Receipt total .*Attempt 2/)
    assert.match(html, /Total assertion · Step 4 · Attempt 1/)
    assert.match(html, /Expected<strong>\$24\.00.*Observed<strong>\$42\.00/)
    assert.doesNotMatch(html, /<img |Highlight Diff<\/button>/)
    const parent = renderMap(current, `${route}&step=6`)
    assert.match(parent, /Confirm order · Step 7 · Attempt 2/)
    assert.match(parent, /href="#map\?run=outside&amp;step=8&amp;review=1">Review failed assertion · Step 9/)
    assert.doesNotMatch(parent, /<pre>failed|<p>failed|\$42\.00|<img /)
  }
  const wrapper = confirm.steps[1]
  wrapper.error = 'Order processing stopped'
  assert.match(renderMap(current, `${route}&step=1`), /Order processing stopped/)
  delete wrapper.error
  wrapper.screenshot = b
  assert.equal(mapSelection(buildGraph(current, [current], null), current, route).failures[0], 1)
  delete wrapper.screenshot
  confirm.steps[3].native!.parent = 0
  assert.equal(mapSelection(buildGraph(current, [current], null), current, route).failures[0], 1)
  confirm.steps[3].native!.parent = 1
  confirm.steps[2].native = { index: 1, kind: 'step' }
  assert.equal(mapSelection(buildGraph(current, [current], null), current, route).failures[0], 1)
})
