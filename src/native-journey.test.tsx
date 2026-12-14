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

test('a checkpoint keeps native actions, assertions and chapter links visible alongside its folded probes', () => {
  const run = fixture()
  const [first, second] = run.flows[0].attempts
  const screenshot = 'c'.repeat(64)
  first.steps[0].checkpoints.push({ name: 'Visit', screenId: 'visit', screenshot })
  const pass = { status: 'passed' as const, durationMs: 3, checkpoints: [] }
  first.steps.splice(1, 0,
    { ...pass, name: 'browser.evaluate', native: { index: 1, parent: 0, kind: 'resource', api: 'browser.evaluate' } },
    { ...pass, name: 'flow-checkpoint', screenshot, native: { index: 2, parent: 0, kind: 'app', api: 'app.screenshot' } },
    { ...pass, name: 'Verify', native: { index: 3, parent: 0, kind: 'assertion', api: 'expect.toHaveText' } })
  for (const step of second.steps) delete step.native
  const html = render(run, 5)
  assert.deepEqual([...html.matchAll(/class="step" href="#runs\?run=native&amp;step=(\d+)&amp;flow=Pay"/g)]
    .map(match => Number(match[1])), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
  const groups = [...html.matchAll(/<details class="trace-steps".*?<\/details>/g)].map(match => match[0])
  assert.deepEqual(groups.map(group => group.match(/(\d+) runner steps/)?.[1]), ['2', '4'])
  assert.match(groups[0], /browser\.evaluate.*flow-checkpoint/)
  assert.doesNotMatch(groups[0], /Verify|Cart|Receipt/)
  assert.doesNotMatch(groups[1], /data-kind=/)
  assert.match(html, /step=4&amp;flow=Pay" data-kind="Chapter"/)
  assert.match(html, /step=5&amp;flow=Pay" aria-current="step" data-kind="Action"/)
  assert.match(html, /step=6&amp;flow=Pay" data-kind="Assertion"/)
  assert.match(html, /<code>locator\.click<\/code>.*step=4&amp;flow=Pay">Inside Cart/)
  assert.match(render(run, 3), /<code>expect\.toHaveText<\/code>.*step=0&amp;flow=Pay">Inside Shop \/ Visit/)
  assert.match(render(run, 0), /node=visit&amp;visit=0/)
  assert.match(render(run, 2), /class="trace-steps" open=""/)
})
