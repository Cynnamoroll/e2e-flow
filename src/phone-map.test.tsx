import { strict as assert } from 'node:assert'
import test from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { runSchema, type Run } from '../shared/schema'
import { buildGraph, nodeVisit } from './graph'
import { mapSelection } from './mapSelection'
import { PhoneMap } from './PhoneMap'

const error = 'expect.toHaveText failed\nexpected: text "Community"\nobserved: text "Enterprise" (match count 1)'
const current = 'a'.repeat(64)
const reference = 'b'.repeat(64)

function fixture(failed: boolean) {
  const status = failed ? 'failed' : 'passed'
  const step = { status: 'passed', durationMs: 1, name: 'Members', checkpoints: [{ name: 'Members', screenId: 'people' }] }
  return runSchema.parse({
    version: 1, id: failed ? 'candidate' : 'reference', startedAt: '2026-12-13T12:00:00Z',
    status, durationMs: 25, project: 'shop', browser: 'chromium', viewport: { width: 900, height: 600 },
    flows: [
      { name: 'A long name that must wrap without losing its final words', id: 'main', status, attempts: [{
        status, durationMs: 15, steps: [step, {
          name: 'Access', status, durationMs: 2, error: failed ? error : undefined,
          checkpoints: [{ name: 'Access', screenId: 'access', screenshot: failed ? current : reference }],
        }, step],
      }] },
      { name: 'Native checks', id: 'plain', status, attempts: [{
        status, durationMs: 10, steps: [{ status, name: 'Seat limit', durationMs: 5, checkpoints: [] }],
      }] },
    ],
  })
}

function render(route: string, run: Run = fixture(true), approved = true) {
  const runs = approved ? [run, fixture(false)] : [run]
  return renderToStaticMarkup(<PhoneMap run={run} runs={runs} route={route}
    baselineId={approved ? 'reference' : null} report={() => assert.fail()}/>)
}

test('phone opens an exact failure in a sheet with one evidence frame and a Back to map action', () => {
  const html = render('#map?run=candidate&visit=1')
  assert.match(html, /Bug 1 of 2/)
  assert.match(html, /without losing its final words<\/h1>/)
  assert.match(html, /Access · Step 2 · Attempt 1/)
  assert.match(html, /Expected<strong>Community/)
  assert.match(html, /Observed<strong>Enterprise/)
  assert.equal(html.match(/<img /g)?.length, 1)
  assert.ok(html.includes(current) && !html.includes(reference))
  assert.match(html, /Highlight Diff<\/button>/)
  assert.match(html, /#runs\?run=candidate&amp;step=1&amp;return=/)
  assert.match(html, /map-workspace" inert.*map-drawer.*Back to map.*map-evidence/)
  assert.doesNotMatch(html, /map-canvas/)
  const approved = render('#map?run=candidate&node=access&visit=1&frame=approved')
  assert.ok(approved.includes(reference) && !approved.includes(current))
  assert.equal(approved.match(/<img /g)?.length, 1)
})

test('phone opens the interactive map directly with filters and all distinct native paths', () => {
  for (const route of ['#map', '#map?run=candidate', '#map?run=candidate&panel=journey&node=access&visit=1']) {
    const html = render(route)
    assert.match(html, /Bug 1 of 2/)
    assert.match(html, /Failing paths.*Changed.*map-canvas/)
    assert.match(html, /Native checks.*Seat limit/)
    assert.doesNotMatch(html, /phone-capture|map-drawer|Journey map/)
  }
  const html = render('#map?node=people')
  assert.match(html, /visit=0/)
  assert.match(html, /visit=2/)
  assert.match(render('#map', fixture(false), false), /map-canvas/)
})

test('phone keeps missing probe and capture warnings exactly once with either frame or no images', () => {
  const run = fixture(true)
  const baseline = fixture(false)
  const approved = baseline.flows[0].attempts[0].steps[1].checkpoints[0]
  const capture = run.flows[0].attempts[0].steps[1].checkpoints[0]
  approved.brand = { colors: ['#fff'], fonts: [], logos: [] }
  capture.error = 'Brand probe timed out'
  for (const frame of ['current', 'approved', 'approved-only', 'none']) {
    if (frame === 'approved-only') delete capture.screenshot
    if (frame === 'none') delete approved.screenshot
    const html = renderToStaticMarkup(<PhoneMap run={run} runs={[run, baseline]} baselineId={baseline.id}
      route={`#map?run=candidate&visit=1&frame=${frame}`} report={() => assert.fail()}/>)
    assert.equal(html.match(/Incomplete evidence: [^<]*brand\./g)?.length, 1)
    assert.equal(html.match(/Current evidence: Brand probe timed out/g)?.length, 1)
    assert.equal(html.match(/class="phone-toggle"/g)?.length ?? 0, frame === 'current' || frame === 'approved' ? 1 : 0)
  }
})

test('phone minimap is on demand only above ten screens', () => {
  const run = fixture(false)
  const step = run.flows[0].attempts[0].steps[0]
  for (const count of [10, 11, 108]) {
    step.checkpoints = Array.from({ length: count - 2 }, (_, i) => ({ name: `Screen ${i}`, screenId: `area/page-${i}` }))
    const html = render('#map', run, false)
    assert.equal(html.match(/class="map-card"/g)?.length, count)
    assert.equal(html.includes('aria-label="Toggle minimap" aria-expanded="false"'), count > 10)
    assert.doesNotMatch(html, /class="map-minimap"/)
  }
})

test('phone explains absent evidence and never substitutes a different visit or neighboring screenshot', () => {
  const noImage = render('#map?run=candidate&step=3')
  assert.match(noImage, /Seat limit · Step 4/)
  assert.match(noImage, /No screenshot recorded/)
  assert.doesNotMatch(noImage, /<img |Highlight Diff<\/button>/)
  const noBaseline = render('#map?step=1', fixture(true), false)
  assert.match(noBaseline, /No approved baseline/)
  assert.doesNotMatch(noBaseline, /Highlight Diff<\/button>|>Approved<\/button>/)
  assert.match(render('#map?node=people&visit=1'), /visit is unavailable/)
  assert.match(render('#map?panel=failures'), /Next bug/)
  assert.match(render('#map?panel=context'), /900 × 600/)
})

test('phone navigation skips an expected failure while keeping its original assertion available', () => {
  const run = fixture(true)
  const [accepted] = run.flows[0].attempts
  accepted.expectedFailure = true
  accepted.status = 'passed'
  const initial = render('#map', run)
  assert.match(initial, /Bug 1 of 1/)
  assert.match(initial, /href="#map\?run=candidate&amp;step=3&amp;review=1"/)
  assert.match(render('#map?step=3', run), /Seat limit · Step 4/)
  const detail = render('#map?step=1', run)
  assert.match(detail, /Attempt passed \(expected failure\)/)
  assert.match(detail, /expect.toHaveText failed/)
  assert.doesNotMatch(detail, /Failure 0|panel=failures/)
})

test('All paths opens the displayed failed visit even when Step 15 and Step 34 have the same title and image', () => {
  const run = fixture(true)
  const action = { status: 'passed' as const, name: 'Action', checkpoints: [], durationMs: 1 }
  const confirm = { ...action, name: 'Confirm', checkpoints: [{ name: 'Confirm', screenId: 'receipt', screenshot: current }] }
  const [checkout, receipt] = run.flows
  checkout.name = 'Checkout'
  checkout.status = checkout.attempts[0].status = 'passed'
  checkout.attempts[0].steps = [...Array.from({ length: 14 }, () => action), confirm]
  receipt.name = 'Receipt total'
  receipt.attempts[0].steps = [...Array.from({ length: 18 }, () => action), { ...confirm, status: 'failed', error }]
  const graph = buildGraph(run, [run], null)
  const node = graph.nodes[0]
  assert.deepEqual(node.visits.map(v => [v.index, v.screenshot]), [[14, current], [33, current]])
  const route = '#map?run=candidate&flow=Checkout&panel=paths'
  assert.match(render(route, run, false), /aria-description="Receipt total · Attempt 1 · Step 34"/)
  const preview = nodeVisit(node)
  const all = mapSelection(graph, run, route)
  const selected = mapSelection(graph, run, all.visitLink(preview.index))
  assert.equal(selected.params.get('node'), 'receipt')
  assert.equal(selected.params.get('visit'), '33')
  assert.equal(selected.params.get('review'), '1')
  assert.equal(selected.entry.failure, error)
  assert.equal(selected.overview, '#map?run=candidate')
  assert.equal(nodeVisit(node, node.visits[0]).index, 14)
  assert.equal(mapSelection(graph, run, all.visitLink(14)).entry.passed, true)
})
