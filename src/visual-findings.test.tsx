import { strict as assert } from 'node:assert'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { DashboardShell } from '../app/Dashboard'
import { runSchema, type Finding, type Run } from '../shared/schema'
import Explorer from './Explorer'
import { RunMap } from './RunMap'
import { RunSelector } from './RunSelector'
import Visual, { FindingOverlay } from './Visual'
import { WorkspaceContext, type Workspace } from './Workspace'
import { isRunFullyApproved, review } from './review'

const shotA = 'a'.repeat(64)

function makeRun(overrides: Partial<Run> = {}, findings: Finding[] = []): Run {
  return runSchema.parse({
    version: 1,
    id: 'ios-run-1',
    project: 'Shop',
    startedAt: '2026-12-13T00:00:00Z',
    status: 'passed',
    durationMs: 120,
    viewport: { width: 400, height: 800 },
    target: { platform: 'ios', engine: '@e2e-dev/mobile', device: 'iPhone 16', os: 'iOS 18.2' },
    flows: [{
      id: 'checkout',
      name: 'Checkout',
      status: 'passed',
      attempts: [{
        status: 'passed',
        durationMs: 120,
        steps: [{
          name: 'Pay',
          status: 'passed',
          durationMs: 60,
          screenshot: shotA,
          viewport: { width: 400, height: 800 },
          checkpoints: [{
            name: 'Pay',
            screenId: 'pay',
            screenshot: shotA,
            viewport: { width: 400, height: 800 },
            ...(findings.length ? { findings } : {}),
          }],
        }],
      }],
    }],
    ...overrides,
  })
}

test('Visual renders dark-mode FindingsPanel, HiDPI logical-viewport px SVG overlays, norm overlays, and phone-safe overlay class', async () => {
  const findings: Finding[] = [
    {
      id: 'det-overlap',
      source: 'deterministic',
      category: 'overlap',
      severity: 'blocker',
      title: 'Overlapping button #1 and button #2',
      detail: 'button #1 overlaps button #2 by 40x20px',
      box: { x: 40, y: 200, width: 100, height: 80, unit: 'px' },
      screenshot: shotA,
    },
    {
      id: 'ai-brand',
      source: 'vision-ai',
      category: 'brand-drift',
      severity: 'issue',
      title: 'Header uses light background in dark theme',
      detail: 'Detected bright white header bar against dark canvas',
      box: { x: 0.1, y: 0.05, width: 0.8, height: 0.1, unit: 'norm' },
      screenshot: shotA,
    },
    {
      id: 'ai-polish',
      source: 'vision-ai',
      category: 'layout',
      severity: 'polish',
      title: 'Slightly uneven padding',
      detail: 'Left margin is 2px narrower than right margin',
      screenshot: shotA,
    },
  ]

  const run = makeRun({}, findings)
  const entries = review(run)
  const html = renderToStaticMarkup(<Visual run={run} entries={entries} index={0}/>)

  assert.match(html, /aria-label="Visual findings"/)
  assert.match(html, /Overlapping button #1 and button #2/)
  assert.match(html, /Header uses light background in dark theme/)
  assert.match(html, /Slightly uneven padding/)
  assert.match(html, /class="finding-sev blocker">blocker/)
  assert.match(html, /class="finding-sev issue">issue/)
  assert.match(html, /class="finding-sev polish">polish/)
  assert.match(html, /deterministic/)
  assert.match(html, /vision-ai/)
  assert.match(html, /brand-drift/)

  // Logical viewport 400x800 scales px box (40,200,100,80) -> (10%,25%,25%,10%), not halved by 2x HiDPI PNG.
  assert.match(html, /class="finding-overlay finding-overlay-svg"/)
  assert.match(html, /data-finding-id="det-overlap"/)
  assert.match(html, /x="10" y="25" width="25" height="10"/)
  assert.match(html, /data-finding-id="ai-brand"/)
  assert.match(html, /x="10" y="5" width="80" height="10"/)
  assert.doesNotMatch(html, /data-finding-id="ai-polish"/)

  // Direct check that HiDPI 800x1600 naturalSize would differ if mistakenly used instead of logical 400x800 viewport.
  const wrongHiDpi = renderToStaticMarkup(<FindingOverlay findings={[findings[0]]} naturalSize={{ width: 800, height: 1600 }}/>)
  assert.match(wrongHiDpi, /x="5" y="12\.5" width="12\.5" height="5"/)

  // Phone CSS scopes the 27x27 icon rule AND shrink-wraps .frame-media without object-fit letterboxing.
  const phoneCss = await readFile(new URL('./phone.css', import.meta.url), 'utf8')
  assert.match(phoneCss, /\.phone-frame svg:not\(\.finding-overlay-svg\)/)
  assert.match(phoneCss, /\.phone-frame \.frame-media \{ width: fit-content; max-width: 100% \}/)
  assert.doesNotMatch(phoneCss, /\.phone-frame img \{[^}]*object-fit:\s*contain/)
})

test('RunSelector, Issues, and RunMap support multi-device filters in local and team history without overlapping selects', () => {
  const iphoneRun = makeRun({ id: 'ios-iphone', target: { platform: 'ios', device: 'iPhone 16', os: 'iOS 18.2' } }, [{
    id: 'f-issue',
    source: 'deterministic',
    category: 'failing-ui',
    severity: 'issue',
    title: 'Zero-size button #2',
    detail: 'button #2 has 0px width',
    screenshot: shotA,
  }])
  const ipadRun = makeRun({ id: 'ios-ipad', target: { platform: 'ios', device: 'iPad Pro', os: 'iPadOS 18.2' } })
  const webRun = makeRun({
    id: 'web-run-1',
    browser: 'chromium',
    target: { platform: 'web', engine: '@e2e-dev/web' },
  })

  // Local multi-device selector shows platform-level + per-device options.
  const localHtml = renderToStaticMarkup(
    <RunSelector run={iphoneRun} runs={[iphoneRun, ipadRun, webRun]} link={id => `#runs?run=${id}`}/>,
  )
  assert.match(localHtml, /aria-label="Filter by platform or device"/)
  assert.match(localHtml, />All iOS<\/option>/)
  assert.match(localHtml, />iOS · iPhone 16<\/option>/)
  assert.match(localHtml, />iOS · iPad Pro<\/option>/)
  assert.match(localHtml, />Web · chromium<\/option>/)
  assert.match(localHtml, /data-verdict="ready-with-issues">Ready with issues/)

  // Team history ALSO renders the multi-device filter (no longer disabled in team mode).
  const mockWorkspace: Workspace = {
    scope: { project: 'Shop', role: 'reviewer', request: async () => new Response() },
    history: {
      data: { runs: [iphoneRun], baselineId: null },
      route: '#runs',
      latestId: iphoneRun.id,
      summaries: [
        {
          id: iphoneRun.id, startedAt: iphoneRun.startedAt, durationMs: 120, status: 'passed',
          target: iphoneRun.target, viewport: iphoneRun.viewport, flows: 1, failedFlows: 0,
          scopeKey: 'k1', receivedAt: iphoneRun.startedAt, delivery: 'filed',
        },
        {
          id: ipadRun.id, startedAt: ipadRun.startedAt, durationMs: 120, status: 'passed',
          target: ipadRun.target, viewport: ipadRun.viewport, flows: 1, failedFlows: 0,
          scopeKey: 'k2', receivedAt: ipadRun.startedAt, delivery: 'filed',
        },
      ],
      hasMore: false,
      loadMore: async () => {},
      baseline: null,
      loading: false,
      error: null,
      refresh: async () => {},
      inspect: () => {},
      resume: () => {},
    },
    RunReview: () => null,
    IssueAction: () => null,
    Board: () => null,
  }

  const teamSelectorHtml = renderToStaticMarkup(
    <WorkspaceContext.Provider value={mockWorkspace}>
      <RunSelector run={iphoneRun} runs={[iphoneRun]} link={id => `#runs?run=${id}`}/>
    </WorkspaceContext.Provider>,
  )
  assert.match(teamSelectorHtml, /aria-label="Filter by platform or device"/)
  assert.match(teamSelectorHtml, />iOS · iPhone 16<\/option>/)
  assert.match(teamSelectorHtml, />iOS · iPad Pro<\/option>/)

  // Map renders platform/device filter outside <label class="map-run"> and preserves controlled targetFilter across run switches.
  const mapHtml = renderToStaticMarkup(
    <RunMap run={iphoneRun} runs={[iphoneRun, ipadRun]} baselineId={null} route="#map?run=ios-iphone"
      targetFilter="target:ios:iPad Pro" onTargetFilterChange={() => {}} report={() => {}}/>,
  )
  assert.match(mapHtml, /class="map-run-controls"/)
  assert.match(mapHtml, /class="map-flow map-platform-control"/)
  assert.match(mapHtml, /value="target:ios:iPad Pro" selected=""/)
  const mapRunMatch = /<label class="map-run"[^>]*>([\s\S]*?)<\/label>/.exec(mapHtml)
  assert.ok(mapRunMatch)
  assert.equal((mapRunMatch[1].match(/<select\b/g) ?? []).length, 1)

  // Explorer uses baselinesByScope so approving Android after iOS lets iOS runs compare against iOS baseline without Target mismatch.
  const androidBase = makeRun({
    id: 'and-base',
    viewport: { width: 412, height: 915 },
    target: { platform: 'android', device: 'Pixel 9', os: 'Android 15' },
  })
  const iosBase = makeRun({ id: 'ios-base', target: { platform: 'ios', device: 'iPhone 16', os: 'iOS 18.2' } })
  const iosCand = makeRun({ id: 'ios-cand', target: { platform: 'ios', device: 'iPhone 16', os: 'iOS 18.2' } })
  const explorerScoped = renderToStaticMarkup(
    <Explorer
      runs={[iosCand, androidBase, iosBase]}
      baselineId="and-base"
      baselinesByScope={{
        '[null,400,800,{"platform":"ios","device":"iPhone 16","os":"iOS 18.2"}]': 'ios-base',
        '[null,412,915,{"platform":"android","device":"Pixel 9","os":"Android 15"}]': 'and-base',
      }}
      route="#runs?run=ios-cand&step=0"
      busy={false}
      refresh={async () => {}}
      report={() => {}}
    />,
  )
  assert.match(explorerScoped, /Baseline: ios-base/)
  assert.doesNotMatch(explorerScoped, /Target mismatch/)

  // Passing iOS run with visual findings appears in #issues with multi-device filter.
  const issuesHtml = renderToStaticMarkup(
    <Explorer runs={[iphoneRun, ipadRun, webRun]} baselineId={null} route="#issues?run=ios-iphone"
      busy={false} refresh={async () => {}} report={() => {}}/>,
  )
  assert.match(issuesHtml, /iOS · iPhone 16/)
  assert.match(issuesHtml, /Ready with issues/)
  assert.match(issuesHtml, /Visual findings/)
  assert.match(issuesHtml, /Zero-size button #2/)
  assert.match(issuesHtml, /aria-label="Filter by platform or device"/)
})

test('partially superseded mixed runs allow re-approval, show per-step baseline links, and keep Dashboard Issues nav in sync', () => {
  const iphoneShot = 'a'.repeat(64)
  const pixelOldShot = 'b'.repeat(64)
  const pixelNewShot = 'c'.repeat(64)

  const mixed1 = runSchema.parse({
    version: 1,
    id: 'mixed-1',
    project: 'Shop',
    startedAt: '2026-12-13T00:00:00Z',
    status: 'passed',
    durationMs: 100,
    flows: [
      {
        id: 'ios-checkout',
        name: 'Checkout iOS',
        target: { platform: 'ios', device: 'iPhone 16' },
        status: 'passed',
        attempts: [{ status: 'passed', durationMs: 50, steps: [{ name: 'Pay', status: 'passed', durationMs: 50, checkpoints: [{ name: 'Pay', screenId: 'pay', screenshot: iphoneShot }] }] }],
      },
      {
        id: 'and-checkout',
        name: 'Checkout Android',
        target: { platform: 'android', device: 'Pixel 9' },
        status: 'passed',
        attempts: [{ status: 'passed', durationMs: 50, steps: [{ name: 'Pay', status: 'passed', durationMs: 50, checkpoints: [{ name: 'Pay', screenId: 'pay', screenshot: pixelOldShot }] }] }],
      },
    ],
  })

  const pixel2 = runSchema.parse({
    version: 1,
    id: 'pixel-2',
    project: 'Shop',
    startedAt: '2026-12-13T01:00:00Z',
    status: 'passed',
    durationMs: 50,
    target: { platform: 'android', device: 'Pixel 9' },
    flows: [
      {
        id: 'and-checkout',
        name: 'Checkout Android',
        target: { platform: 'android', device: 'Pixel 9' },
        status: 'passed',
        attempts: [{ status: 'passed', durationMs: 50, steps: [{ name: 'Pay', status: 'passed', durationMs: 50, checkpoints: [{ name: 'Pay', screenId: 'pay', screenshot: pixelNewShot }] }] }],
      },
    ],
  })

  const mixedNext = runSchema.parse({
    ...mixed1,
    id: 'mixed-next',
    startedAt: '2026-12-13T02:00:00Z',
    flows: [
      mixed1.flows[0],
      {
        ...mixed1.flows[1],
        attempts: [{ status: 'passed', durationMs: 50, steps: [{ name: 'Pay', status: 'passed', durationMs: 50, checkpoints: [{ name: 'Pay', screenId: 'pay', screenshot: pixelNewShot }] }] }],
      },
    ],
  })

  const bothMixedScopes = {
    '[null,null,null,{"platform":"ios","device":"iPhone 16"}]': 'mixed-1',
    '[null,null,null,{"platform":"android","device":"Pixel 9"}]': 'mixed-1',
  }
  const supersededScopes = {
    '[null,null,null,{"platform":"ios","device":"iPhone 16"}]': 'mixed-1',
    '[null,null,null,{"platform":"android","device":"Pixel 9"}]': 'pixel-2',
  }
  assert.equal(isRunFullyApproved(mixed1, 'mixed-1', bothMixedScopes), true)
  assert.equal(isRunFullyApproved(mixed1, 'pixel-2', supersededScopes), false)

  const runs = [mixedNext, pixel2, mixed1]

  // Reopening superseded mixed-1 (on both iPhone step 0 and Pixel step 1) keeps "Approve as baseline" available.
  const mixed1Step0Html = renderToStaticMarkup(
    <Explorer runs={runs} baselineId="pixel-2" baselinesByScope={supersededScopes}
      route="#runs?run=mixed-1&step=0" busy={false} refresh={async () => {}} report={() => {}}/>,
  )
  assert.doesNotMatch(mixed1Step0Html, />Approved baseline</)
  assert.match(mixed1Step0Html, />Approve as baseline</)

  const mixed1Step1Html = renderToStaticMarkup(
    <Explorer runs={runs} baselineId="pixel-2" baselinesByScope={supersededScopes}
      route="#runs?run=mixed-1&step=1" busy={false} refresh={async () => {}} report={() => {}}/>,
  )
  assert.doesNotMatch(mixed1Step1Html, />Approved baseline</)
  assert.match(mixed1Step1Html, />Approve as baseline</)
  assert.match(mixed1Step1Html, /Baseline: pixel-2/)

  // Subsequent mixed-next links each step to its own device's current baseline.
  const nextStep0Html = renderToStaticMarkup(
    <Explorer runs={runs} baselineId="pixel-2" baselinesByScope={supersededScopes}
      route="#runs?run=mixed-next&step=0" busy={false} refresh={async () => {}} report={() => {}}/>,
  )
  assert.match(nextStep0Html, /Baseline: mixed-1/)

  const nextStep1Html = renderToStaticMarkup(
    <Explorer runs={runs} baselineId="pixel-2" baselinesByScope={supersededScopes}
      route="#runs?run=mixed-next&step=1" busy={false} refresh={async () => {}} report={() => {}}/>,
  )
  assert.match(nextStep1Html, /Baseline: pixel-2/)

  // DashboardShell Issues nav uses per-flow scoped baselines:
  // 1) mixed-next Pixel step matches pixel-2 (no diff) -> Issues tab must NOT link to nonexistent step=1.
  const shellNextHtml = renderToStaticMarkup(
    <DashboardShell
      data={{ runs, baselineId: 'pixel-2', baselinesByScope: supersededScopes }}
      route="#runs?run=mixed-next&step=1"
      latestId={mixedNext.id}
      loading={false}
      refresh={async () => {}}
      inspect={() => {}}
      resume={() => {}}
      error={null}
      setHash={() => {}}
    />,
  )
  assert.match(shellNextHtml, /href="#issues\?run=mixed-next"/)
  assert.doesNotMatch(shellNextHtml, /href="#issues\?run=mixed-next&amp;step=1"/)

  // 2) mixed-1 Pixel step differs from pixel-2 -> Issues tab links directly to step=1.
  const shellOldHtml = renderToStaticMarkup(
    <DashboardShell
      data={{ runs, baselineId: 'pixel-2', baselinesByScope: supersededScopes }}
      route="#runs?run=mixed-1&step=1"
      latestId={mixedNext.id}
      loading={false}
      refresh={async () => {}}
      inspect={() => {}}
      resume={() => {}}
      error={null}
      setHash={() => {}}
    />,
  )
  assert.match(shellOldHtml, /href="#issues\?run=mixed-1&amp;step=1"/)
})

