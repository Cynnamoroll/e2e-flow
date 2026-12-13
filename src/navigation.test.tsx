import { strict as assert } from 'node:assert'
import test from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { runSchema, type Run } from '../shared/schema'
import Explorer from './Explorer'

function run(id: string) {
  const failed = id === 'candidate'
  const status = failed ? 'failed' : 'passed'
  const screenshot = (failed ? 'b' : 'a').repeat(64)
  const step = { status: 'passed', durationMs: 10, checkpoints: [] }
  return runSchema.parse({
    version: 1, id, project: 'Shop', startedAt: '2026-12-13T00:00:00Z', status, durationMs: 70,
    flows: [{ id: 'checkout', name: 'Checkout', status, attempts: [{ status, durationMs: 70, steps: [
      { ...step, name: 'Confirm', checkpoints: [{
        name: 'Confirm', screenshot,
        motion: [{ target: 'receipt', property: 'opacity', durationMs: failed ? 650 : 220, easing: 'linear' }],
        brand: { colors: [failed ? 'red' : 'green'], fonts: [], logos: [] },
      }] },
      { ...step, name: 'browser.evaluate' },
      { ...step, name: 'flow-checkpoint', screenshot },
      { ...step, name: 'receipt', status, screenshot: (failed ? 'c' : 'd').repeat(64) },
      { ...step, name: 'total', status },
    ] }] }],
  })
}

function render(route: string, candidate: Run, baseline = run('reference'), mapHref?: string) {
  return renderToStaticMarkup(<Explorer runs={[candidate, baseline]} baselineId={baseline.id} route={route} mapHref={mapHref}
    busy={false} refresh={async () => {}} report={() => {}}/>)
}

test('Back to map preserves the supplied selection or falls back to the current run', () => {
  const candidate = run('candidate')
  const baseline = run('reference')
  const map = '#map?run=candidate&node=receipt%2Fsuccess&flow=checkout'
  assert.match(render('#runs', candidate, baseline, map), /href="#map\?run=candidate&amp;node=receipt%2Fsuccess&amp;flow=checkout"/)
  assert.match(render('#runs?run=reference', candidate, baseline), /href="#map\?run=reference"/)
  assert.match(render('#runs?run=candidate', candidate), /href="#map\?run=candidate"/)
})

test('Issues opens failures first, keeps plain failures text-only and links the selected evidence to Runs', () => {
  const candidate = run('candidate')
  const list = render('#issues', candidate)
  assert.ok(list.indexOf('Checkout / receipt') < list.indexOf('Checkout / Confirm'))
  assert.match(list, /href="#issues\?run=candidate&amp;step=3" aria-current="true"/)
  assert.match(list, /View screenshot: Checkout \/ receipt/)
  assert.doesNotMatch(list, /View screenshot: Checkout \/ total/)
  const plain = render('#issues?run=candidate&step=4', candidate)
  assert.doesNotMatch(plain, /aria-label="Evidence"/)
  const motion = render('#issues?run=candidate&step=0&view=Motion', candidate)
  assert.match(motion, /650 ms/)
  assert.match(motion, /href="#runs\?run=candidate&amp;step=0&amp;view=Motion"/)
  assert.match(motion, /href="#issues\?run=candidate&amp;step=0&amp;view=Brand"/)
  assert.match(render('#issues?run=missing&step=0', candidate), /Issue unavailable/)
})

test('a screenshot failure keeps its diff and links to the prior motion and brand changes', () => {
  const candidate = run('candidate')
  const detail = render('#runs?run=candidate&step=3', candidate)
  assert.match(detail, /Highlight diff/)
  for (const view of ['Motion', 'Brand']) {
    assert.ok(detail.includes(`href="#runs?run=candidate&amp;step=0&amp;view=${view}"`))
  }
  assert.doesNotMatch(render('#runs?run=candidate&step=4', candidate), /aria-label="Evidence"|Confirm · (Motion|Brand)/)
  const flow = candidate.flows[0]
  const attempt = flow.attempts[0]
  candidate.flows.push({ ...flow, id: 'another', attempts: [{ ...attempt, steps: [attempt.steps[3]] }] })
  assert.doesNotMatch(render('#runs?run=candidate&step=5', candidate), /step=0&amp;view=Motion|Compare preceding checkpoint/)
})

test('Runs and Issues group only passing helper steps with identical approved and current screenshots', () => {
  const candidate = run('candidate')
  const baseline = run('reference')
  const issues = () => render('#issues', candidate, baseline)
  const summary = () => render('#runs', candidate, baseline)
  assert.match(summary(), />2 changed</)
  assert.doesNotMatch(issues(), /flow-checkpoint/)
  assert.match(issues(), /Checkout \/ receipt/)
  assert.match(issues(), /Checkout \/ total/)
  assert.match(summary(), /flow-checkpoint/)
  const helper = candidate.flows[0].attempts[0].steps[2]
  helper.status = 'failed'
  assert.match(summary(), />3 changed</)
  assert.match(issues(), /Checkout \/ flow-checkpoint/)
  helper.status = 'passed'
  helper.screenshot = 'e'.repeat(64)
  assert.match(summary(), />3 changed</)
  assert.match(issues(), /Checkout \/ flow-checkpoint/)
  helper.screenshot = 'b'.repeat(64)
  baseline.flows[0].attempts[0].steps[2].screenshot = 'f'.repeat(64)
  assert.match(summary(), />3 changed</)
  assert.match(issues(), /Checkout \/ flow-checkpoint/)
})
