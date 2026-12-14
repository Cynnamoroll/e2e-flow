import { strict as assert } from 'node:assert'
import test from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { runSchema } from '../shared/schema'
import Explorer from './Explorer'

function fixture() {
  const pass = { status: 'passed', durationMs: 20 }
  const steps = [
    { name: 'Shop', native: { kind: 'step', index: 0, api: 'test.step' } },
    { name: 'Cart', native: { kind: 'step', index: 7, parent: 0 } },
    { name: 'Pay', native: { kind: 'locator', index: 8, parent: 7, api: 'locator.click' } },
    { name: 'Receipt', native: { kind: 'assertion', index: 12, parent: 7 } },
  ].map(step => ({ ...pass, ...step, checkpoints: [] }))
  const attempt = { ...pass, steps, observations: [
    { action: 'Open', screenshot: 'a'.repeat(64) },
    { action: 'Click', error: 'Screenshot unavailable' },
    { action: 'Click', screenshot: 'b'.repeat(64) },
  ] }
  return runSchema.parse({
    ...pass, version: 1, id: 'native', project: 'Shop', startedAt: '2026-12-13T00:00:00Z',
    flows: [{ status: 'passed', id: 'one', name: 'Pay', attempts: [attempt, { ...pass, steps }] }],
  })
}

function render(run: ReturnType<typeof fixture>, index: number) {
  return renderToStaticMarkup(<Explorer runs={[run]} baselineId={null} route={`#runs?step=${index}&flow=Pay`}
    busy={false} refresh={async () => {}} report={() => {}}/>)
}

test('native chapters keep exact chronological links and resolve parent indexes within each retry', () => {
  const run = fixture()
  const html = render(run, 6)
  assert.deepEqual([...html.matchAll(/class="step" href="#runs\?run=native&amp;step=(\d+)&amp;flow=Pay"/g)]
    .map(match => Number(match[1])), [0, 1, 2, 3, 4, 5, 6, 7])
  assert.match(html, /Chapter.*Chapter.*Action.*Assertion/)
  assert.match(html, /locator\.click/)
  assert.match(html, /step=5&amp;flow=Pay">Inside Cart/)
  assert.doesNotMatch(html, /runner steps|attempt-gallery|aria-label="Evidence"/)
  run.flows[0].attempts[1].steps[3].native = { index: 12, kind: 'agent', api: 'agent.assert' }
  assert.match(render(run, 7), /<strong>Assertion<\/strong><code>agent\.assert<\/code>/)
  run.flows[0].attempts[1].steps.splice(1, 1)
  assert.doesNotMatch(render(run, 5), /Inside Cart/)
})

test('attempt images stay outside step evidence and unavailable observations do not add steps', () => {
  const html = render(fixture(), 3)
  assert.match(html, /Attempt 1 observations/)
  assert.match(html, /not linked to individual steps/)
  assert.match(html, /1 · Open.*Screenshot unavailable.*3 · Click/)
  assert.equal(html.match(/aria-label="Expand observation/g)?.length, 2)
  assert.match(html, /8 steps/)
  assert.doesNotMatch(html, /aria-label="Evidence"|Highlight diff/)
})

test('checkpoint and legacy attempts retain their folded runner rows', () => {
  const run = fixture()
  const [first, second] = run.flows[0].attempts
  first.steps[0].checkpoints.push({ name: 'Visit' })
  for (const step of second.steps) delete step.native
  const html = render(run, 0)
  assert.match(html, /3 runner steps/)
  assert.match(html, /4 runner steps/)
  assert.doesNotMatch(html, /data-kind=/)
})
