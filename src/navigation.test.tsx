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
    browser: 'chromium', viewport: { width: 900, height: 600 },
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

test('missing probes remain visible without failing passing steps or hiding assertion errors', () => {
  const current = run('current')
  const baseline = run('reference')
  const attempt = current.flows[0].attempts[0]
  const step = attempt.steps[0]
  const capture = step.checkpoints[0]
  delete capture.motion
  capture.error = 'motion probe missing'
  const detail = render('#runs?run=current&step=0', current, baseline)
  assert.match(detail, /0 failed/)
  assert.match(detail, /motion probe missing/)
  assert.match(detail, /Incomplete evidence: motion/)
  assert.match(render('#issues', current, baseline), /No failures or changes found/)
  step.status = attempt.status = 'failed'
  attempt.error = 'Expected receipt total'
  const issue = render('#issues', current, baseline)
  assert.match(issue, /role="alert"[^>]*>Expected receipt total/)
  assert.match(issue, /motion probe missing/)
  step.error = 'Expected exactly one receipt'
  assert.match(render('#issues', current, baseline), /role="alert"[^>]*>Expected exactly one receipt/)
})

test('run labels normalize the timestamp to UTC instead of using the rendering locale', () => {
  const current = run('current')
  current.startedAt = '2026-12-13T23:45:01.234-08:00'
  assert.match(render('#runs', current), /Shop · 2026-12-14 07:45:01 UTC · passed/)
})

test('Run information preserves a Map return and explains why an unknown environment cannot be approved', () => {
  const current = run('candidate')
  const origin = '#map?run=candidate&step=4&review=1'
  delete current.browser
  const html = render(`#runs?run=candidate&step=4&return=${encodeURIComponent(origin)}`, current)
  assert.match(html, /<summary>Run information<\/summary>/)
  assert.match(html, /href="#map\?run=candidate&amp;step=4&amp;review=1"/)
  assert.match(html, /disabled="">Approve as baseline/)
  assert.match(html, /Baseline approval requires a recorded browser and viewport/)
  assert.match(html, /class="runner-details" open=""/)
  assert.doesNotMatch(html, /Confirm approval/)
})

test('Runs links missing checkpoints to the approved attempt without adding current steps or issues', () => {
  const baseline = run('reference')
  const flow = baseline.flows[0]
  const attempt = flow.attempts[0]
  attempt.steps.push({ ...attempt.steps[0], name: 'Receipt', checkpoints: [{ name: 'Receipt', screenshot: 'e'.repeat(64) }] })
  flow.attempts.push(structuredClone(attempt))
  baseline.flows.push({ ...flow, id: 'other', name: 'Other' })
  const current = run('current')
  const result = render('#runs', current, baseline)
  assert.match(result, /Missing evidence: 1 baseline checkpoint/)
  assert.match(result, /href="#runs\?run=reference&amp;step=5"[^>]*>Checkout · Attempt 1 \/ Receipt/)
  assert.match(result, /5 steps/)
  assert.match(result, /0 failed/)
  assert.match(result, /0 changed/)
  assert.match(render('#issues', current, baseline), /No failures or changes found/)
  assert.doesNotMatch(render('#runs', current, { ...baseline, browser: 'different' }), /Missing evidence:/)
  assert.doesNotMatch(render('#runs?run=reference', current, baseline), /Missing evidence:/)
})

test('Runs folds routine steps in order without hiding failures or losing a deep-linked child', () => {
  const candidate = run('candidate')
  const trace = render('#runs', candidate)
  assert.deepEqual([...trace.matchAll(/class="step" href="#runs\?run=candidate&amp;step=(\d+)"/g)].map(m => m[1]), ['0', '1', '2', '3', '4'])
  const folded = trace.match(/<details class="trace-steps".*?<\/details>/)?.[0] ?? ''
  assert.match(folded, /2 runner steps/)
  assert.match(folded, /browser\.evaluate.*flow-checkpoint/)
  assert.doesNotMatch(folded, /receipt|total|open=""/)
  assert.match(trace, /Failure 1 of 2/)
  const active = render('#runs?run=candidate&step=1', candidate)
  assert.match(active, /class="trace-steps" open=""/)
  assert.match(active, /step=1" aria-current="step"/)
  const flow = candidate.flows[0]
  flow.attempts.push(structuredClone(flow.attempts[0]))
  candidate.flows.push({ ...flow, id: 'other' })
  const scoped = render('#runs?run=candidate&flow=Checkout&flowId=other', candidate)
  assert.match(scoped, /Checkout · Attempt 2/)
  assert.match(scoped, /10 steps/)
  assert.match(scoped, /step=13&amp;flow=Checkout&amp;flowId=other" aria-current="step"/)
  assert.doesNotMatch(scoped, /class="step" href="#runs\?run=candidate&amp;step=3&amp;/)
})

test('Issues keeps filtered evidence and links only the selected mapped or unmapped occurrence', () => {
  const current = run('candidate')
  const steps = current.flows[0].attempts[0].steps
  steps[0].checkpoints[0].screenId = 'receipt'
  steps[0].status = 'failed'
  steps[0].error = 'expect.toHaveText failed\nexpected: text "$24.00"\nobserved: text "$42.00" (match count 1)'
  const filtered = render('#issues?run=candidate&step=0&kind=Motion&q=Checkout', current)
  assert.match(filtered, /Checkout: expected \$24\.00, saw <span class="observed">\$42\.00/)
  assert.match(filtered, /Motion timeline/)
  assert.match(filtered, /#map\?run=candidate&amp;flow=Checkout&amp;node=receipt&amp;visit=0&amp;review=1&amp;view=Motion/)
  assert.match(filtered, /#issues\?run=candidate&amp;step=0&amp;view=Visual&amp;kind=Motion&amp;q=Checkout/)
  const explicit = render('#issues?run=candidate&step=0&view=Visual&kind=Motion', current)
  assert.match(explicit, /Highlight diff/)
  assert.doesNotMatch(explicit, /Motion timeline/)
  const plain = render('#issues?run=candidate&step=4', current)
  assert.match(plain, /#map\?run=candidate&amp;flow=Checkout&amp;step=4/)
  assert.doesNotMatch(plain, /node=receipt|aria-label="Evidence"/)
  assert.match(plain, /Runner details/)
  assert.match(plain, /Draft bug/)
})

test('Issues and Runs review tagged failures first, then unmapped failures in original order', () => {
  const current = run('candidate')
  const steps = current.flows[0].attempts[0].steps
  const mapped = structuredClone(steps[0])
  mapped.status = 'failed'
  mapped.checkpoints[0].screenId = 'receipt'
  steps.splice(4, 0, mapped)
  const issues = render('#issues', current)
  const rows = [...issues.matchAll(/class="issueRow" href="#issues\?run=candidate&amp;step=(\d+)"/g)]
  assert.deepEqual(rows.map(m => m[1]), ['4', '3', '5', '0'])
  const initial = render('#runs', current)
  assert.match(initial, /step=4" aria-current="step"/)
  assert.match(initial, /Failure 1 of 3/)
  assert.match(render('#runs?run=candidate&step=3', current), /Failure 2 of 3/)
  assert.match(render('#runs?run=candidate&step=5', current), /Failure 3 of 3/)
  assert.deepEqual([...initial.matchAll(/class="step" href="#runs\?run=candidate&amp;step=(\d+)"/g)].map(m => m[1]), ['0', '1', '2', '3', '4', '5'])
})

test('Runs and Issues skip expected failures from passed attempts, but retain their exact runner output', () => {
  const candidate = run('candidate')
  const [accepted] = candidate.flows[0].attempts
  accepted.expectedFailure = true
  accepted.status = 'passed'
  accepted.steps[4].error = 'Expected text'
  accepted.steps[4].native = { kind: 'assertion', index: 8 }
  candidate.flows[0].attempts.push({
    expectedFailure: true, status: 'failed', error: 'Test passed unexpectedly', durationMs: 5,
    steps: [{ name: 'Action', status: 'passed', durationMs: 5, checkpoints: [] }],
  })
  const runs = render('#runs', candidate)
  assert.match(runs, /1 failed/)
  assert.match(runs, /0 changed/)
  assert.match(runs, /step=6" aria-current="step"/)
  const details = render('#runs?run=candidate&step=4', candidate)
  assert.match(details, /Attempt passed \(expected failure\)/)
  assert.match(details, /<pre>Expected text<\/pre>/)
  assert.doesNotMatch(details, /role="alert"|aria-label="Failed steps"/)
  const issues = render('#issues', candidate)
  assert.match(issues, /1 failed step/)
  assert.match(issues, /Test passed unexpectedly/)
  assert.deepEqual([...issues.matchAll(/class="issueRow" href="#issues\?run=candidate&amp;step=(\d+)"/g)].map(row => row[1]), ['6'])
  candidate.flows[0].attempts.pop()
  candidate.status = candidate.flows[0].status = 'passed'
  assert.match(render('#issues', candidate), /No failures or changes found/)
})
