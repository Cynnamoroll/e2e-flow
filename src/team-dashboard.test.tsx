import { strict as assert } from 'node:assert'
import test from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { DashboardShell } from '../app/Dashboard'
import { runSchema } from '../shared/schema'
import { assetUrl } from './source'
import { WorkspaceContext, type TeamHistory, type Workspace } from './Workspace'

const run = runSchema.parse({
  project: 'alpha', id: 'first', version: 1, startedAt: '2026-12-13T20:00:00Z', status: 'failed', durationMs: 12,
  flows: [{ id: 'checkout', name: 'Checkout', status: 'failed', attempts: [{
    status: 'failed', durationMs: 12,
    steps: [{ name: 'Receipt', status: 'failed', durationMs: 10, checkpoints: [], screenshot: 'a'.repeat(64) }],
  }] }],
})

function render(route: string, error: string | null = null, selected = run) {
  const history: TeamHistory = {
    data: error ? null : { runs: [selected], baselineId: null }, route, latestId: 'latest',
    summaries: ['latest', run.id].map(id => ({
      id, startedAt: run.startedAt, durationMs: 12, status: 'failed', flows: 1, failedFlows: 1,
      scopeKey: '', receivedAt: run.startedAt, delivery: 'filed',
    })),
    hasMore: true, loadMore: async () => {}, baseline: null, loading: false, error,
    refresh: async () => {}, inspect: () => {}, resume: () => {},
  }
  const workspace: Workspace = {
    scope: { project: 'alpha', role: 'viewer', request: async () => assert.fail('unexpected request') },
    history, RunReview: ({ run }) => <span>Review {run.id}</span>,
    IssueAction: ({ run, index, attempt }) => <span>Occurrence {run.id}:{index}:{attempt}</span>,
    Board: () => <span>Scoped board</span>,
  }
  return renderToStaticMarkup(<WorkspaceContext.Provider value={workspace}>
    <DashboardShell {...history} setHash={() => {}} exportHref="/api/p/alpha/export"/>
  </WorkspaceContext.Provider>)
}

test('team evidence stays on the project, including in a native run without screen IDs', () => {
  assert.equal(assetUrl('abc'), '/api/asset?hash=abc')
  Object.defineProperty(globalThis, 'location', { configurable: true, value: new URL('https://workspace.invalid/p/alpha') })
  try {
    const map = render('#map?run=first&step=0')
    assert.match(map, /Review native steps/)
    assert.match(map, /Comparison unavailable/)
    assert.doesNotMatch(map, /Choose a run to approve/)
    assert.match(map, /href="#runs\?run=first&amp;step=0/)
    assert.doesNotMatch(map, />Latest</)
    const runs = render('#runs?run=first&step=0')
    assert.equal(runs.match(/Review first/g)?.length, 1)
    assert.match(runs, /href="#issues\?run=first&amp;step=0"/)
    const issues = render('#issues?run=first&step=0')
    assert.doesNotMatch(issues, />All runs</)
    for (const html of [map, runs, issues]) {
      assert.match(html, /Occurrence first:0:0/)
      assert.match(html, /href="\/" aria-label="Projects"/)
      assert.match(html, /href="\/api\/p\/alpha\/export"/)
      assert.match(html, /src="\/api\/p\/alpha\/asset\?hash=a{64}"/)
      assert.match(html, /option value="latest"/)
      assert.doesNotMatch(html, /\/api\/asset|\/api\/export|\/demo-assets|Draft bug|Approve as baseline/)
    }
    assert.match(map, /Load older runs/)
    assert.match(runs, /Load older runs/)
    assert.match(render('#board?card=one'), /Scoped board/)
  } finally {
    Reflect.deleteProperty(globalThis, 'location')
  }
})

test('missing detail and outage show recovery instead of a misleading empty project', () => {
  for (const error of ['Run not found in this project.', 'Run history unavailable. Retrying automatically.']) {
    const html = render('#runs?run=absent', error)
    assert.ok(html.includes(error))
    assert.match(html, /role="alert".*Retry.*See latest run/)
    assert.doesNotMatch(html, /No runs yet|Occurrence|Receipt/)
  }
})

test('native wrappers and nested assertions keep their own flat index and retry in all issue actions', () => {
  for (const mapped of [false, true]) {
    const selected = structuredClone(run)
    const [attempt] = selected.flows[0].attempts
    const [failure] = attempt.steps
    const pass = { status: 'passed' as const, durationMs: 1, checkpoints: [] }
    const parent = {
      ...failure, name: 'Confirm order', native: { kind: 'step' as const, index: 7 },
      checkpoints: mapped ? [{ name: 'Confirmation', screenId: 'confirmation', screenshot: failure.screenshot }] : [],
    }
    attempt.steps = [
      { ...pass, name: 'Open' }, parent, { ...pass, name: 'Check' },
      { ...failure, native: { kind: 'assertion', index: 12, parent: 7 } },
    ]
    selected.flows[0].attempts.push(structuredClone(attempt))
    for (const page of ['runs', 'issues', 'map']) {
      for (const index of [1, 3, 5, 7]) {
        const html = render(`#${page}?run=first&step=${index}`, null, selected)
        assert.ok(html.includes(`Occurrence first:${index}:${index < 4 ? 0 : 1}`), `${page} step ${index}, mapped ${mapped}`)
      }
    }
  }
})
