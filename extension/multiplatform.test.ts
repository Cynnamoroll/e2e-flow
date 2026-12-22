import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { App, Report, Screen } from 'e2e'
import { defineEngine, type EngineSnapshot, type OperationContext } from 'e2e/engine'
import { baselineForRun, encode, runKey, saveScopedBaseline } from '../server/history.ts'
import { filesystem } from '../server/storage.ts'
import { acceptRun, approveBaseline, withHistory, baselines as listBaselines } from '../server/team/history-store.ts'
import { analyzeBrandDrift, analyzeLayoutTree, computeVerdict, type LayoutNode } from '../shared/analyze.ts'
import {
  attemptSchema, brandProfileSchema, checkpointSchema, findingSchema, flowSchema,
  runSchema, targetSchema, verdictSchema, type Finding, type Run,
} from '../shared/schema.ts'
import { hasComparisonScope, sameComparisonScope } from '../shared/scope.ts'
import { runScope, scopeKey } from '../shared/team-history.ts'
import { checkpoint } from './checkpoint.ts'
import { collectObservationFindings, collectObservations, observeEngine } from './observations.ts'
import { record } from './reporter.ts'
import { digest } from './upload.ts'

const pngBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
const pngHash = digest(pngBytes)

function opContext(runId: string, attemptId: string): OperationContext {
  return {
    signal: new AbortController().signal,
    timeoutMs: 5000,
    runId,
    attemptId,
    origin: 'test',
  }
}

// Compile-time guard: real e2e 0.26.1 { app, screen } fixtures must pass to checkpoint without TS2559.
async function compileCheckNativeScreen({ app, screen }: { app: App; screen: Screen }) {
  await checkpoint({ app, screen }, 'Checkout')
}
void compileCheckNativeScreen

test('schema preserves v1 web backward compatibility and validates multi-platform findings and verdict', () => {
  const legacyRun = {
    version: 1,
    id: 'legacy-1',
    startedAt: '2026-01-01T00:00:00Z',
    durationMs: 120,
    status: 'passed',
    project: 'web-app',
    browser: 'chromium',
    viewport: { width: 1280, height: 720 },
    flows: [{
      id: 'flow-1',
      name: 'Checkout',
      status: 'passed',
      attempts: [{
        status: 'passed',
        durationMs: 120,
        steps: [{ name: 'Open', status: 'passed', durationMs: 20, checkpoints: [{ name: 'Home' }] }],
      }],
    }],
  }
  assert.deepEqual(runSchema.parse(legacyRun), legacyRun)

  const finding = findingSchema.parse({
    id: 'f-1',
    source: 'deterministic',
    category: 'overlap',
    severity: 'blocker',
    title: 'Buttons overlap',
    detail: 'button #1 overlaps button #2 by 20x20px',
    box: { x: 10, y: 20, width: 20, height: 20, unit: 'px' },
    rule: 'interactive-overlap',
    screenshot: pngHash,
    confidence: 1,
  })
  const target = targetSchema.parse({
    platform: 'ios',
    engine: '@e2e-dev/mobile',
    device: 'iPhone 16 Pro',
    os: 'iOS 18.2',
    app: 'com.acme.shop',
  })
  const profile = brandProfileSchema.parse({
    name: 'Acme',
    colors: ['#112233'],
    fonts: ['Inter'],
    logos: ['/logo.svg'],
    theme: 'dark',
    rules: ['Keep CTA high contrast'],
    referenceImages: ['home.png'],
  })
  assert.equal(profile.theme, 'dark')
  assert.equal(verdictSchema.parse('ready-with-issues'), 'ready-with-issues')

  const modernRun = runSchema.parse({
    ...legacyRun,
    id: 'ios-1',
    target,
    verdict: 'failed',
    findings: [finding],
    flows: [{
      ...legacyRun.flows[0],
      target,
      attempts: [{
        status: 'passed',
        durationMs: 120,
        findings: [finding],
        observations: [
          { action: 'Tap', screenshot: pngHash },
          { action: 'Swipe', screenshot: pngHash },
          { action: 'Fill', screenshot: pngHash },
          { action: 'Type', screenshot: pngHash },
          { action: 'Press', screenshot: pngHash },
          { action: 'Scroll', screenshot: pngHash },
          { action: 'Hover', screenshot: pngHash },
          { action: 'Secondary tap', screenshot: pngHash },
          { action: 'Clear', screenshot: pngHash },
          { action: 'Focus', screenshot: pngHash },
        ],
        steps: [{
          name: 'Checkout',
          status: 'passed',
          durationMs: 20,
          viewport: { width: 390, height: 844 },
          findings: [finding],
          checkpoints: [{ name: 'Cart', viewport: { width: 390, height: 844 }, findings: [finding], screenshot: pngHash }],
        }],
      }],
    }],
  })
  assert.equal(modernRun.target?.platform, 'ios')
  assert.equal(modernRun.verdict, 'failed')
  assert.equal(attemptSchema.parse(modernRun.flows[0].attempts[0]).observations?.length, 10)
  assert.equal(flowSchema.parse(modernRun.flows[0]).target?.device, 'iPhone 16 Pro')
  assert.deepEqual(checkpointSchema.parse(modernRun.flows[0].attempts[0].steps[0].checkpoints[0]).viewport, { width: 390, height: 844 })
})

test('comparison scope supports legacy web matching new web targets, rejects web without browser, and distinguishes multi-platform targets', () => {
  const vp = { width: 1280, height: 720 }
  assert.equal(hasComparisonScope({ browser: 'chromium', viewport: vp }), true)
  assert.equal(hasComparisonScope({ browser: 'unknown', viewport: vp }), false)
  assert.equal(hasComparisonScope({ target: { platform: 'web', engine: '@e2e-dev/web' }, viewport: vp }), false)
  assert.equal(hasComparisonScope({ browser: 'unknown', target: { platform: 'web' }, viewport: vp }), false)
  assert.equal(hasComparisonScope({ target: { platform: 'unknown' }, viewport: vp }), false)
  assert.equal(hasComparisonScope({ target: { platform: 'ios' } }), false)

  const scopes = [
    { target: { platform: 'ios', engine: '@e2e-dev/mobile', device: 'iPhone 16', os: 'iOS 18' } },
    { target: { platform: 'android', engine: '@e2e-dev/mobile', device: 'Pixel 9', os: 'Android 15' }, viewport: { width: 412, height: 915 } },
    { target: { platform: 'macos', engine: '@e2e-dev/desktop', os: 'macOS 15' }, viewport: { width: 1440, height: 900 } },
    { target: { platform: 'windows', engine: '@e2e-dev/desktop', os: 'Windows 11' }, viewport: { width: 1920, height: 1080 } },
    { target: { platform: 'electron', engine: '@e2e-dev/electron', os: 'Linux' }, viewport: { width: 1280, height: 800 } },
    { browser: 'chromium', target: { platform: 'web', engine: '@e2e-dev/web', os: 'linux' }, viewport: vp },
  ]
  for (const scope of scopes) {
    assert.equal(hasComparisonScope(scope), true, JSON.stringify(scope))
    assert.equal(sameComparisonScope(scope, { ...scope, target: { ...scope.target } }), true)
  }

  for (let i = 0; i < scopes.length; i++) {
    for (let j = i + 1; j < scopes.length; j++) {
      assert.equal(sameComparisonScope(scopes[i], scopes[j]), false)
    }
  }

  // Legacy web run matches new web run with detected engine and OS.
  assert.equal(sameComparisonScope(
    { browser: 'chromium', viewport: vp },
    { browser: 'chromium', viewport: vp, target: { platform: 'web', engine: '@e2e-dev/web', os: 'linux' } },
  ), true)
  // Two named web devices with identical Chromium dimensions have distinct scopes and storage keys.
  const webDevA = { browser: 'chromium', viewport: vp, target: { platform: 'web', device: 'MacBook Air' } }
  const webDevB = { browser: 'chromium', viewport: vp, target: { platform: 'web', device: 'Surface Pro' } }
  assert.equal(sameComparisonScope(webDevA, webDevB), false)
  assert.notEqual(scopeKey(runScope(webDevA)), scopeKey(runScope(webDevB)))
  assert.equal(scopeKey(runScope({ browser: 'chromium', viewport: vp })), scopeKey(runScope({ browser: 'chromium', viewport: vp, target: { platform: 'web', engine: '@e2e-dev/web' } })))
  assert.equal(sameComparisonScope({ browser: 'chromium', viewport: vp }, { browser: 'firefox', viewport: vp }), false)
  assert.equal(sameComparisonScope(
    { target: { platform: 'ios', device: 'iPhone 16', os: 'iOS 18.0' } },
    { target: { platform: 'ios', device: 'iPhone 16', os: 'iOS 18.1' } },
  ), false)
})

test('team history and local storage preserve distinct per-device baselines (iOS, Android, Web)', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'flow-baselines-'))
  t.after(() => rm(dir, { recursive: true, force: true }))

  const base = {
    version: 1 as const,
    startedAt: '2026-01-01T00:00:00Z',
    durationMs: 10,
    status: 'passed' as const,
    project: 'acme',
    flows: [],
  }
  const webRun: Run = { ...base, id: 'web-1', browser: 'chromium', viewport: { width: 1280, height: 720 }, target: { platform: 'web', engine: '@e2e-dev/web', os: 'linux' } }
  const iosRun: Run = { ...base, id: 'ios-1', viewport: { width: 390, height: 844 }, target: { platform: 'ios', device: 'iPhone 16', os: 'iOS 18' } }
  const androidRun: Run = { ...base, id: 'and-1', viewport: { width: 390, height: 844 }, target: { platform: 'android', device: 'Pixel 9', os: 'Android 15' } }

  // Team history scope keys keep iOS and Android distinct and match legacy web.
  assert.equal(scopeKey(runScope(webRun)), scopeKey(runScope({ browser: 'chromium', viewport: { width: 1280, height: 720 } })))
  assert.notEqual(scopeKey(runScope(iosRun)), scopeKey(runScope(androidRun)))

  const teamDir = join(dir, 'team')
  await mkdir(teamDir, { recursive: true })
  await acceptRun(teamDir, webRun, 'ci')
  await acceptRun(teamDir, iosRun, 'ci')
  await acceptRun(teamDir, androidRun, 'ci')
  assert.equal(approveBaseline(teamDir, webRun.id, 0, 'alex').ok, true)
  assert.equal(approveBaseline(teamDir, iosRun.id, 0, 'alex').ok, true)
  assert.equal(approveBaseline(teamDir, androidRun.id, 0, 'alex').ok, true)
  const storedBaselines = withHistory(teamDir, db => listBaselines(db))
  assert.equal(storedBaselines.length, 3)

  // Local store keeps separate baselines per scope without clobbering earlier devices.
  const store = filesystem(join(dir, 'local'))
  await store.create(runKey(webRun.id), encode(webRun))
  await store.create(runKey(iosRun.id), encode(iosRun))
  await store.create(runKey(androidRun.id), encode(androidRun))
  await saveScopedBaseline(store, webRun)
  await saveScopedBaseline(store, iosRun)
  await saveScopedBaseline(store, androidRun)
  assert.equal(await baselineForRun(store, webRun), 'web-1')
  assert.equal(await baselineForRun(store, iosRun), 'ios-1')
  assert.equal(await baselineForRun(store, androidRun), 'and-1')

  // Mixed iOS + Android run (even if carrying legacy web browser/viewport) must NOT overwrite legacy web approval,
  // and native mixed run without browser/viewport is still eligible for approval.
  const webSmall: Run = { ...base, id: 'web-400', browser: 'chromium', viewport: { width: 400, height: 800 } }
  const mixedWithBrowser: Run = {
    ...base,
    id: 'mixed-ios-and',
    browser: 'chromium',
    viewport: { width: 400, height: 800 },
    flows: [
      { id: 'f-ios', name: 'Pay', target: { platform: 'ios', device: 'iPhone 16' }, status: 'passed', attempts: [] },
      { id: 'f-and', name: 'Pay', target: { platform: 'android', device: 'Pixel 9' }, status: 'passed', attempts: [] },
    ],
  }
  const nativeMixedNoViewport: Run = {
    ...base,
    id: 'mixed-native-only',
    flows: mixedWithBrowser.flows,
  }
  assert.equal(hasComparisonScope(nativeMixedNoViewport), true)
  await store.create(runKey(webSmall.id), encode(webSmall))
  await store.create(runKey(mixedWithBrowser.id), encode(mixedWithBrowser))
  await saveScopedBaseline(store, webSmall)
  await saveScopedBaseline(store, mixedWithBrowser)
  assert.equal(await baselineForRun(store, webSmall), 'web-400')
  assert.equal(await baselineForRun(store, mixedWithBrowser), 'mixed-ios-and')
})

test('analyzeLayoutTree flags overlaps, clipping, zero-size interactive and content nodes, and never leaks raw text', () => {
  const tree: LayoutNode = {
    role: 'main',
    rect: { x: 0, y: 0, width: 390, height: 844 },
    children: [
      {
        role: 'button',
        name: 'SECRET-PAY-TOKEN',
        rect: { x: 20, y: 100, width: 140, height: 44 },
        children: [{ role: 'text', text: 'SECRET-CHILD', rect: { x: 30, y: 110, width: 100, height: 24 } }],
      },
      {
        role: 'button',
        name: 'SECRET-CANCEL',
        rect: { x: 100, y: 108, width: 120, height: 44 },
      },
      { role: 'text', text: 'SECRET-SUBTOTAL', rect: { x: 20, y: 200, width: 120, height: 24 } },
      { role: 'text', text: 'SECRET-PRICE', rect: { x: 80, y: 204, width: 100, height: 24 } },
      { role: 'button', name: 'Hidden CTA', states: { hidden: true }, rect: { x: 0, y: 0, width: 390, height: 844 } },
      { role: 'link', name: 'SECRET-TERMS', rect: { x: 350, y: 300, width: 80, height: 32 } },
      { role: 'button', name: 'SECRET-ZERO-BTN', rect: { x: 20, y: 400, width: 0, height: 32 } },
      { role: 'image', name: 'SECRET-ZERO-IMG', rect: { x: 20, y: 460, width: 0, height: 0 } },
    ],
  }

  const findings = analyzeLayoutTree(tree, { width: 390, height: 844 }, pngHash)
  assert(findings.every(f => findingSchema.safeParse(f).success))
  assert.doesNotMatch(JSON.stringify(findings), /SECRET-/)

  const blockerOverlaps = findings.filter(f => f.category === 'overlap' && f.severity === 'blocker')
  assert.equal(blockerOverlaps.length, 1)
  assert.equal(blockerOverlaps[0].rule, 'interactive-overlap')
  assert.deepEqual(blockerOverlaps[0].box, { x: 100, y: 108, width: 60, height: 36, unit: 'px' })
  assert.equal(blockerOverlaps[0].screenshot, pngHash)

  const textOverlaps = findings.filter(f => f.category === 'overlap' && f.severity === 'issue' && f.title.includes('text #'))
  assert(textOverlaps.length >= 1)

  const clipped = findings.filter(f => f.category === 'layout' && f.rule === 'viewport-clip')
  assert.equal(clipped.length, 1)
  assert(clipped[0].title.includes('link #'))

  const zeroInteractive = findings.filter(f => f.category === 'failing-ui' && f.rule === 'zero-size-interactive')
  assert.equal(zeroInteractive.length, 1)
  assert(zeroInteractive[0].title.includes('button #'))

  const zeroContent = findings.filter(f => f.category === 'failing-ui' && f.rule === 'zero-size-content')
  assert.equal(zeroContent.length, 1)
  assert(zeroContent[0].title.includes('image #'))
})

test('analyzeBrandDrift detects off-brand colors, fonts, and logos while accepting normalized on-brand tokens', () => {
  const profile = {
    name: 'Acme',
    colors: ['#112233', '#ffffff', 'rgb(0, 128, 255)'],
    fonts: ['Inter', 'IBM Plex Mono'],
    logos: ['/assets/acme-*.svg', 'brand-mark.png'],
  }

  const onBrand = analyzeBrandDrift({
    colors: ['rgb(17, 34, 51)', '#fff', 'rgba(0, 128, 255, 1)', 'rgba(0, 0, 0, 0)', 'transparent'],
    fonts: ['600 16px/24px "Inter", -apple-system, sans-serif', '400 13px/18px IBM Plex Mono, monospace'],
    logos: ['/assets/acme-dark.svg', '/cdn/brand-mark.png'],
  }, profile, pngHash)
  assert.deepEqual(onBrand, [])

  const drifted = analyzeBrandDrift({
    colors: ['#112233', '#ff00ff', 'rgb(255, 0, 255)'],
    fonts: ['400 16px/24px "Comic Sans MS", cursive'],
    logos: ['/legacy/old-logo.png'],
  }, profile, pngHash)
  assert.equal(drifted.length, 3)
  assert.deepEqual(drifted.map(f => f.rule).sort(), ['brand-color-drift', 'brand-font-drift', 'brand-logo-drift'])
  assert(drifted.every(f => f.category === 'brand-drift' && f.severity === 'issue' && f.screenshot === pngHash))
})

test('computeVerdict returns all five Revyl Atlas verdicts accurately', () => {
  const baseFlow = (status: Run['status'], findings?: Finding[]): Run['flows'] => [{
    id: 'f',
    name: 'Flow',
    status,
    attempts: [{
      status,
      durationMs: 10,
      steps: [{ name: 'Step', status, durationMs: 10, checkpoints: [{ name: 'CP', ...(findings ? { findings } : {}) }] }],
    }],
  }]
  const makeFinding = (severity: Finding['severity']): Finding => ({
    id: `f-${severity}`,
    source: 'deterministic',
    category: 'layout',
    severity,
    title: `Finding ${severity}`,
    detail: 'Detail',
  })

  assert.equal(computeVerdict({ status: 'passed', flows: baseFlow('passed') }), 'ready')
  assert.equal(computeVerdict({ status: 'passed', flows: baseFlow('passed', [makeFinding('polish')]) }), 'ready-with-polish')
  assert.equal(computeVerdict({ status: 'passed', flows: baseFlow('passed', [makeFinding('polish'), makeFinding('issue')]) }), 'ready-with-issues')
  assert.equal(computeVerdict({ status: 'passed', flows: baseFlow('passed', [makeFinding('blocker')]) }), 'failed')
  assert.equal(computeVerdict({ status: 'failed', flows: baseFlow('failed') }), 'failed')
  assert.equal(computeVerdict({ status: 'skipped', flows: baseFlow('skipped') }), 'inconclusive')
  assert.equal(computeVerdict({ status: 'cancelled', flows: baseFlow('passed') }), 'inconclusive')
  assert.equal(computeVerdict({ status: 'passed', flows: [] }), 'inconclusive')
})

test('observeEngine enforces web allowlist, fails closed on redirects and secure fields, and supports iOS, Android, macOS, Windows, Electron', async t => {
  const project = await mkdtemp(join(tmpdir(), 'flow-multiplatform-obs-'))
  const artifactsDir = join(project, 'artifacts')
  const bundleDir = join(project, 'bundle')
  await mkdir(artifactsDir, { recursive: true })
  await mkdir(bundleDir, { recursive: true })
  t.after(() => rm(project, { recursive: true, force: true }))

  function makeMockEngine(
    platform: string,
    opts: { withOverlap?: boolean; location?: () => string | undefined; secure?: boolean; hiddenSecure?: boolean; pixelFallbackOnly?: boolean } = {},
  ) {
    let shotCount = 0
    return defineEngine({
      name: `mock-${platform}`,
      version: '1.0.0',
      spiVersion: 1,
      platform,
      actions: ['tap', 'doubleTap', 'secondaryTap', 'hover', 'fill', 'clear', 'press', 'swipe', 'scrollTo', 'check', 'uncheck', 'selectOption', 'focus'],
      pointerActions: ['tap', 'swipe'],
      async init() {},
      async startAttempt() {},
      async settleAttempt() {},
      async endAttempt() {},
      session: {
        async open() {},
        async back() {},
      },
      async observe(): Promise<EngineSnapshot> {
        return {
          location: opts.location ? opts.location() : (platform === 'web' ? 'https://app.example.test/home' : undefined),
          viewport: { width: 390, height: 844 },
          ...(opts.pixelFallbackOnly ? { pixels: { data: pngBytes, mediaType: 'image/png', width: 1, height: 1, scale: 1 } } : {}),
          root: {
            ref: { id: 'root', revision: '1' },
            role: 'region',
            rect: { x: 0, y: 0, width: 390, height: 844 },
            children: opts.hiddenSecure
              ? [{
                ref: { id: 'hidden-wrap', revision: '1' },
                role: 'group',
                states: { hidden: true },
                children: [{ ref: { id: 'pw-hidden', revision: '1' }, role: 'textbox', states: { secure: true, hidden: true } }],
              }]
              : opts.secure
                ? [{ ref: { id: 'pw', revision: '1' }, role: 'textbox', states: { secure: true }, rect: { x: 20, y: 100, width: 200, height: 40 } }]
                : opts.withOverlap
                  ? [
                    { ref: { id: 'b1', revision: '1' }, role: 'button', name: 'Continue', rect: { x: 20, y: 100, width: 120, height: 40 } },
                    { ref: { id: 'b2', revision: '1' }, role: 'button', name: 'Back', rect: { x: 80, y: 105, width: 120, height: 40 } },
                  ]
                  : [{ ref: { id: 'b1', revision: '1' }, role: 'button', name: 'Continue', rect: { x: 20, y: 100, width: 120, height: 40 } }],
          },
        }
      },
      async perform() {},
      async performAt() {},
      keyboard: {
        async type() {},
        async press() {},
      },
      ...(opts.pixelFallbackOnly ? {} : {
        artifacts: {
          async screenshot() {
            shotCount++
            const rel = `obs-${platform}-${shotCount}.png`
            await writeFile(join(artifactsDir, rel), pngBytes)
            return rel
          },
        },
      }),
    })
  }

  // Web engine without allowedOrigins MUST throw (fail closed).
  assert.throws(() => observeEngine(makeMockEngine('web'), { enabled: true }), /allowed origin/)

  // Disabled returns original reference.
  const rawMobile = makeMockEngine('ios', { withOverlap: true })
  assert.equal(observeEngine(rawMobile, { enabled: false }), rawMobile)

  // Mobile (iOS & Android) engines
  for (const platform of ['ios', 'android']) {
    const engine = observeEngine(makeMockEngine(platform, { withOverlap: platform === 'ios' }), { enabled: true })
    const runId = `run-${platform}`
    const attemptId = `att-${platform}`
    await engine.init!({
      runId, targetName: platform, projectRoot: project, app: {}, env: {}, headed: false,
      workerSlot: 0, signal: new AbortController().signal, log() {},
    })
    await engine.startAttempt!({
      attemptId, artifactsDir, resolveSecret: async () => '', signal: new AbortController().signal,
      appLog() {}, navigation() {}, environment() {},
    })
    const ctx = opContext(runId, attemptId)
    await engine.perform!({ id: 'b1', revision: '1' }, { kind: 'tap' }, ctx)
    await engine.perform!({ id: 'root', revision: '1' }, { kind: 'swipe', direction: 'up' }, ctx)
    await engine.perform!({ id: 'b1', revision: '1' }, { kind: 'fill', value: 'hello', sensitive: false }, ctx)
    await engine.keyboard!.type('world', { replace: false }, ctx)
    await engine.keyboard!.press('Enter', ctx)
    await engine.endAttempt!({ signal: new AbortController().signal, timeoutMs: 1000 })

    const obs = await collectObservations(project, attemptId, bundleDir, runId)
    assert.deepEqual(obs.map(o => o.action), ['Tap', 'Swipe', 'Fill', 'Type', 'Press'])
    assert(obs.every(o => o.screenshot === pngHash))
    assert.deepEqual(obs[0].viewport, { width: 390, height: 844 })
    const findings = await collectObservationFindings(project, attemptId, runId)
    if (platform === 'ios') {
      assert(findings.length >= 1)
      assert.equal(findings[0].severity, 'blocker')
    } else {
      assert.deepEqual(findings, [])
    }
  }

  // Desktop (macOS, Windows) and Electron engines
  for (const platform of ['macos', 'windows', 'electron']) {
    const engine = observeEngine(makeMockEngine(platform))
    const runId = `run-${platform}`
    const attemptId = `att-${platform}`
    await engine.init!({
      runId, targetName: platform, projectRoot: project, app: {}, env: {}, headed: false,
      workerSlot: 0, signal: new AbortController().signal, log() {},
    })
    await engine.startAttempt!({
      attemptId, artifactsDir, resolveSecret: async () => '', signal: new AbortController().signal,
      appLog() {}, navigation() {}, environment() {},
    })
    const ctx = opContext(runId, attemptId)
    await engine.perform!({ id: 'b1', revision: '1' }, { kind: 'tap' }, ctx)
    await engine.perform!({ id: 'b1', revision: '1' }, { kind: 'secondaryTap' }, ctx)
    await engine.perform!({ id: 'b1', revision: '1' }, { kind: 'hover' }, ctx)
    await engine.perform!({ id: 'root', revision: '1' }, { kind: 'scrollTo', edge: 'bottom' }, ctx)
    await engine.endAttempt!({ signal: new AbortController().signal, timeoutMs: 1000 })

    const obs = await collectObservations(project, attemptId, bundleDir, runId)
    assert.deepEqual(obs.map(o => o.action), ['Click', 'Secondary tap', 'Hover', 'Scroll'])
  }

  // Hosted web engine that redirects to an untrusted origin after an allowed open MUST fail closed (no PNG or findings).
  let currentLoc = 'https://app.example.test/home'
  const hostedWeb = observeEngine(makeMockEngine('web', { withOverlap: true, location: () => currentLoc }), {
    enabled: true,
    allowedOrigins: ['https://app.example.test'],
  })
  await hostedWeb.init!({
    runId: 'run-web', targetName: 'web', projectRoot: project, app: {}, env: {}, headed: false,
    workerSlot: 0, signal: new AbortController().signal, log() {},
  })
  await hostedWeb.startAttempt!({
    attemptId: 'att-web', artifactsDir, resolveSecret: async () => '', signal: new AbortController().signal,
    appLog() {}, navigation() {}, environment() {},
  })
  const ctxWeb = opContext('run-web', 'att-web')
  await hostedWeb.session!.open!('https://app.example.test/home', ctxWeb)
  currentLoc = 'https://redirected.untrusted.test/login'
  await hostedWeb.session!.open!('https://app.example.test/sso', ctxWeb)
  await hostedWeb.endAttempt!({ signal: new AbortController().signal, timeoutMs: 1000 })

  const webObs = await collectObservations(project, 'att-web', bundleDir, 'run-web')
  assert.deepEqual(webObs, [
    { action: 'Open', screenshot: pngHash, viewport: { width: 390, height: 844 } },
    { action: 'Open', error: 'Origin not approved or page changed' },
  ])

  // Raw pixel fallback MUST fail closed on BOTH visible secure fields AND hidden secure fields.
  for (const [tag, opts] of [
    ['sec', { secure: true, pixelFallbackOnly: true }],
    ['hidden-sec', { hiddenSecure: true, pixelFallbackOnly: true }],
  ] as const) {
    const secureEngine = observeEngine(makeMockEngine('ios', opts))
    await secureEngine.init!({
      runId: `run-${tag}`, targetName: 'ios', projectRoot: project, app: {}, env: {}, headed: false,
      workerSlot: 0, signal: new AbortController().signal, log() {},
    })
    await secureEngine.startAttempt!({
      attemptId: `att-${tag}`, artifactsDir, resolveSecret: async () => '', signal: new AbortController().signal,
      appLog() {}, navigation() {}, environment() {},
    })
    await secureEngine.perform!({ id: 'pw', revision: '1' }, { kind: 'tap' }, opContext(`run-${tag}`, `att-${tag}`))
    await secureEngine.endAttempt!({ signal: new AbortController().signal, timeoutMs: 1000 })
    assert.deepEqual(await collectObservations(project, `att-${tag}`, bundleDir, `run-${tag}`), [
      { action: 'Tap', error: 'Screenshot unavailable' },
    ])
  }
})

test('checkpoint redacts broken image query params, detects vertical overflow, works with Screen.tree(), and preserves viewport', async t => {
  const probeDir = join(process.cwd(), '.e2e-flow', 'probes')
  await mkdir(probeDir, { recursive: true })
  const beforeFiles = new Set(await readdir(probeDir).catch(() => []))
  const createdProbes: string[] = []
  t.after(async () => {
    for (const file of createdProbes) await rm(join(probeDir, file), { force: true })
  })

  // 1. Web checkpoint with broken image containing signed query string + horizontal & vertical overflow + duplicate titles at distinct boxes
  await checkpoint(
    {
      app: { screenshot: async () => 'shot.png' },
      browser: {
        evaluate: async () => ({
          brand: { colors: ['#ff00ff'], fonts: ['400 16px/24px Comic Sans MS'], logos: ['/wrong.svg'] },
          motion: [],
          viewport: { width: 1280, height: 720 },
          truncated: false,
          brokenImages: [
            { path: 'https://cdn.example.test/img/hero.png?token=TOPSECRET#frag', x: 10, y: 10, width: 100, height: 80 },
            { path: 'https://cdn.example.test/img/hero.png?token=OTHER', x: 200, y: 10, width: 100, height: 80 },
          ],
          overflows: [
            { tag: 'button', axis: 'vertical', scrollWidth: 100, clientWidth: 100, scrollHeight: 80, clientHeight: 32, x: 20, y: 120, width: 100, height: 32 },
          ],
          layout: [
            { role: 'button', rect: { x: 10, y: 200, width: 100, height: 40 } },
            { role: 'button', rect: { x: 50, y: 205, width: 100, height: 40 } },
          ],
        }) as never,
      },
    },
    'Web Checkout',
    {
      screenId: 'checkout',
      brandProfile: { colors: ['#112233'], fonts: ['Inter'], logos: ['/acme.svg'] },
    },
  )
  const afterWeb = (await readdir(probeDir)).filter(f => !beforeFiles.has(f))
  assert.equal(afterWeb.length, 1)
  createdProbes.push(afterWeb[0])
  const webProbeText = await readFile(join(probeDir, afterWeb[0]), 'utf8')
  assert.doesNotMatch(webProbeText, /TOPSECRET|OTHER|#frag|cdn\.example\.test/)
  const webProbe = JSON.parse(webProbeText)
  const brokenFindings = (webProbe.findings as Finding[]).filter(f => f.rule === 'broken-image')
  assert.equal(brokenFindings.length, 2)
  assert.equal(brokenFindings[0].title, 'Broken image /img/hero.png')
  const overflowFindings = (webProbe.findings as Finding[]).filter(f => f.rule === 'text-overflow')
  assert.equal(overflowFindings.length, 1)
  assert.match(overflowFindings[0].detail, /vertically/)

  // 2. Native checkpoint using Screen.tree() persists accessibilitySummary with zero raw PII text
  await checkpoint(
    {
      app: { screenshot: async () => 'native-tree.png' },
      screen: {
        tree: async () => '#1 region\n  #2 button "SECRET-SAVE"\n  #3 textbox "SECRET-EMAIL"\n  #4 text "SECRET-TOTAL"',
      },
    },
    'Native Tree Screen',
    { screenId: 'native-tree', viewport: { width: 390, height: 844 } },
  )
  const afterTree = (await readdir(probeDir)).filter(f => !beforeFiles.has(f) && !createdProbes.includes(f))
  assert.equal(afterTree.length, 1)
  createdProbes.push(afterTree[0])
  const treeProbeText = await readFile(join(probeDir, afterTree[0]), 'utf8')
  assert.doesNotMatch(treeProbeText, /SECRET-/)
  const treeProbe = JSON.parse(treeProbeText)
  assert.equal(treeProbe.probeMode, 'native')
  assert.deepEqual(treeProbe.viewport, { width: 390, height: 844 })
  assert.deepEqual(treeProbe.accessibilitySummary, {
    nodeCount: 4,
    interactiveCount: 2,
    roles: ['region', 'button', 'textbox', 'text'],
  })

  // 3. Record report with web probe (two broken images at distinct boxes) and verify both boxes survive dedup + viewport is preserved
  const artifactsRoot = await mkdtemp(join(tmpdir(), 'flow-dedup-report-'))
  t.after(() => rm(artifactsRoot, { recursive: true, force: true }))
  await writeFile(join(artifactsRoot, 'web-cp.png'), pngBytes)
  const webId = afterWeb[0].replace(/\.json$/, '')
  const webReport = {
    run: {
      id: 'run-web-1',
      startedAt: '2026-01-01T00:00:00Z',
      durationMs: 120,
      status: 'passed',
      serialGroups: [],
      targets: [],
      results: [{
        id: 'web-checkout',
        testId: 'checkout.e2e.ts::Checkout',
        targetId: 'chromium',
        platform: 'web',
        selected: true,
        status: 'passed',
        titlePath: ['Checkout'],
        file: 'checkout.e2e.ts',
        attempts: [{
          id: 'att-1',
          status: 'passed',
          durationMs: 120,
          artifacts: [{ id: 'a1', kind: 'screenshot', path: 'web-cp.png', producer: { kind: 'step', stepId: 's2' } }],
          steps: [
            { index: 0, id: 's1', kind: 'step', api: 'test.step', label: `flow:${webId}`, status: 'passed', durationMs: 50, artifacts: [] },
            { index: 1, id: 's2', parent: 0, kind: 'app', api: 'app.screenshot', label: 'flow-checkpoint', status: 'passed', durationMs: 20, artifacts: ['a1'] },
          ],
        }],
      }],
    },
  } as unknown as Report

  const { dir, run } = await record(webReport, artifactsRoot, { project: 'acme-web' }, process.cwd())
  t.after(() => rm(dir, { recursive: true, force: true }))
  const cp = run.flows[0].attempts[0].steps[0].checkpoints[0]
  assert.deepEqual(cp.viewport, { width: 1280, height: 720 })
  assert.equal((cp.findings ?? []).filter(f => f.rule === 'broken-image').length, 2)

  // 4. Reporter preserves native accessibilitySummary and never overwrites a flow's reported device with run-level target option
  const treeId = afterTree[0].replace(/\.json$/, '')
  const mixedReport = {
    run: {
      id: 'run-mixed-1',
      startedAt: '2026-01-01T00:00:00Z',
      durationMs: 120,
      status: 'passed',
      serialGroups: [],
      targets: [],
      results: [
        {
          id: 'ios-flow',
          testId: 'checkout.e2e.ts::iOS',
          targetId: 'ios-1',
          platform: 'ios',
          selected: true,
          status: 'passed',
          titlePath: ['Checkout iOS'],
          file: 'checkout.e2e.ts',
          attempts: [{
            id: 'att-ios',
            status: 'passed',
            durationMs: 60,
            environment: { device: 'iPhone 16 Pro', os: 'iOS 18.2' },
            artifacts: [{ id: 'a1', kind: 'screenshot', path: 'web-cp.png', producer: { kind: 'step', stepId: 's2' } }],
            steps: [
              { index: 0, id: 's1', kind: 'step', api: 'test.step', label: `flow:${treeId}`, status: 'passed', durationMs: 30, artifacts: [] },
              { index: 1, id: 's2', parent: 0, kind: 'app', api: 'app.screenshot', label: 'flow-checkpoint', status: 'passed', durationMs: 10, artifacts: ['a1'] },
            ],
          }],
        },
        {
          id: 'ios-ipad',
          testId: 'checkout.e2e.ts::iPad',
          targetId: 'ios-2',
          platform: 'ios',
          selected: true,
          status: 'passed',
          titlePath: ['Checkout iPad'],
          file: 'checkout.e2e.ts',
          attempts: [{
            id: 'att-ipad',
            status: 'passed',
            durationMs: 60,
            environment: { device: 'iPad Pro', os: 'iPadOS 18.2' },
            artifacts: [],
            steps: [],
          }],
        },
      ],
    },
  } as unknown as Report
  const mixedRes = await record(mixedReport, artifactsRoot, {
    project: 'acme-mobile',
    target: { platform: 'ios', device: 'Fallback Simulator' },
  }, process.cwd())
  t.after(() => rm(mixedRes.dir, { recursive: true, force: true }))
  assert.equal(mixedRes.run.flows[0].target?.device, 'iPhone 16 Pro')
  assert.equal(mixedRes.run.flows[1].target?.device, 'iPad Pro')
  assert.deepEqual(mixedRes.run.flows[0].attempts[0].steps[0].checkpoints[0].accessibilitySummary, {
    nodeCount: 4,
    interactiveCount: 2,
    roles: ['region', 'button', 'textbox', 'text'],
  })
})

