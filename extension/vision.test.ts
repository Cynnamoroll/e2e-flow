import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { Report } from 'e2e'
import { runSchema, type Run } from '../shared/schema.ts'
import { findApprovedReferenceScreenshot, record } from './reporter.ts'
import { digest } from './upload.ts'
import { analyzeRunWithVision, analyzeScreenshotWithVision, type VisionConfig } from './vision.ts'

const pngBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
const pngHash = digest(pngBytes)
const pngHash2 = digest(Buffer.concat([pngBytes, Buffer.from('2')]))

function mockResponse(body: unknown, status = 200) {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

test('vision analyzer is strictly opt-in and never calls fetch when disabled, even with env vars set', async () => {
  const prevKey = process.env.E2E_FLOW_VISION_API_KEY
  const prevProvider = process.env.E2E_FLOW_VISION_PROVIDER
  process.env.E2E_FLOW_VISION_API_KEY = 'secret-test-key'
  process.env.E2E_FLOW_VISION_PROVIDER = 'openai-compatible'
  try {
    let called = false
    const mockFetch: typeof globalThis.fetch = async () => {
      called = true
      return mockResponse({})
    }

    const r1 = await analyzeScreenshotWithVision({ screenshot: pngHash, bytes: pngBytes }, { fetch: mockFetch })
    const r2 = await analyzeScreenshotWithVision({ screenshot: pngHash, bytes: pngBytes }, { enabled: false, fetch: mockFetch })
    assert.deepEqual(r1, { findings: [] })
    assert.deepEqual(r2, { findings: [] })
    assert.equal(called, false)
  } finally {
    if (prevKey === undefined) delete process.env.E2E_FLOW_VISION_API_KEY
    else process.env.E2E_FLOW_VISION_API_KEY = prevKey
    if (prevProvider === undefined) delete process.env.E2E_FLOW_VISION_PROVIDER
    else process.env.E2E_FLOW_VISION_PROVIDER = prevProvider
  }
})

test('vision analyzer supports openai-compatible, anthropic, and gemini providers with redirect:error and rejects invalid providers', async () => {
  const sampleFinding = {
    category: 'failing-ui',
    severity: 'blocker',
    title: 'Checkout button clipped off screen',
    detail: 'Primary CTA button is cut off at the bottom right edge.',
    box: { x: 0.7, y: 0.85, width: 0.3, height: 0.1, unit: 'norm' },
    rule: 'visual-clipping',
    confidence: 0.92,
  }

  // Invalid provider MUST fail closed without calling fetch.
  let badCalled = false
  const invalidProvider = await analyzeScreenshotWithVision(
    { screenshot: pngHash, bytes: pngBytes },
    {
      enabled: true,
      provider: 'bogus-provider',
      apiKey: 'sk-test',
      fetch: async () => { badCalled = true; return mockResponse({}) },
    },
  )
  assert.equal(badCalled, false)
  assert.deepEqual(invalidProvider.findings, [])
  assert.match(invalidProvider.warning ?? '', /Unsupported Vision AI provider/)

  // 1. OpenAI-compatible (verifies redirect: 'error' + 2 images when referenceBytes present)
  let seenUrl = ''
  let seenRedirect: RequestRedirect | undefined
  let seenHeaders: Record<string, string> = {}
  let seenBody: Record<string, unknown> = {}
  const openaiResult = await analyzeScreenshotWithVision(
    {
      screenshot: pngHash,
      bytes: pngBytes,
      referenceBytes: pngBytes,
      target: { platform: 'web', engine: '@e2e-dev/web' },
      brandProfile: { name: 'Acme', theme: 'dark', colors: ['#112233'] },
    },
    {
      enabled: true,
      provider: 'openai-compatible',
      apiKey: 'sk-test-openai',
      model: 'gpt-4o-mini',
      baseUrl: 'https://mock.openai.test/v1',
      fetch: async (url, init) => {
        seenUrl = String(url)
        seenRedirect = init?.redirect
        seenHeaders = init?.headers as Record<string, string>
        seenBody = JSON.parse(String(init?.body))
        return mockResponse({
          choices: [{ message: { content: JSON.stringify({ findings: [sampleFinding] }) } }],
        })
      },
    },
  )
  assert.equal(seenUrl, 'https://mock.openai.test/v1/chat/completions')
  assert.equal(seenRedirect, 'error')
  assert.equal(seenHeaders.authorization, 'Bearer sk-test-openai')
  assert.equal(seenBody.model, 'gpt-4o-mini')
  const openaiImages = ((seenBody.messages as Array<{ content: unknown[] }>)[1].content).filter(
    part => (part as { type?: string }).type === 'image_url',
  )
  assert.equal(openaiImages.length, 2)
  assert.equal(openaiResult.warning, undefined)
  assert.equal(openaiResult.findings.length, 1)
  assert.equal(openaiResult.findings[0].source, 'vision-ai')
  assert.equal(openaiResult.findings[0].screenshot, pngHash)

  // 2. Anthropic (with fenced JSON + reference image)
  const anthropicResult = await analyzeScreenshotWithVision(
    { screenshot: pngHash, bytes: pngBytes, referenceBytes: pngBytes, target: { platform: 'ios', device: 'iPhone 16' } },
    {
      enabled: true,
      provider: 'anthropic',
      apiKey: 'sk-ant-test',
      model: 'claude-sonnet-4-20250514',
      baseUrl: 'https://mock.anthropic.test',
      fetch: async (url, init) => {
        seenUrl = String(url)
        seenRedirect = init?.redirect
        seenHeaders = init?.headers as Record<string, string>
        seenBody = JSON.parse(String(init?.body))
        return mockResponse({
          content: [{ type: 'text', text: '```json\n' + JSON.stringify({ findings: [{ ...sampleFinding, category: 'brand-drift', severity: 'issue' }] }) + '\n```' }],
        })
      },
    },
  )
  assert.equal(seenUrl, 'https://mock.anthropic.test/v1/messages')
  assert.equal(seenRedirect, 'error')
  assert.equal(seenHeaders['x-api-key'], 'sk-ant-test')
  const anthropicImages = ((seenBody.messages as Array<{ content: unknown[] }>)[0].content).filter(
    part => (part as { type?: string }).type === 'image',
  )
  assert.equal(anthropicImages.length, 2)
  assert.equal(anthropicResult.findings.length, 1)
  assert.equal(anthropicResult.findings[0].category, 'brand-drift')

  // 3. Gemini (with reference image)
  const geminiResult = await analyzeScreenshotWithVision(
    { screenshot: pngHash, bytes: pngBytes, referenceBytes: pngBytes, target: { platform: 'android', device: 'Pixel 9' } },
    {
      enabled: true,
      provider: 'gemini',
      apiKey: 'gm-test-key',
      model: 'gemini-2.5-flash',
      baseUrl: 'https://mock.gemini.test',
      fetch: async (url, init) => {
        seenUrl = String(url)
        seenRedirect = init?.redirect
        seenHeaders = init?.headers as Record<string, string>
        seenBody = JSON.parse(String(init?.body))
        return mockResponse({
          candidates: [{
            content: {
              parts: [{ text: JSON.stringify({ findings: [{ ...sampleFinding, category: 'overlap', severity: 'polish' }] }) }],
            },
          }],
        })
      },
    },
  )
  assert.equal(seenUrl, 'https://mock.gemini.test/v1beta/models/gemini-2.5-flash:generateContent')
  assert.equal(seenRedirect, 'error')
  assert.equal(seenHeaders['x-goog-api-key'], 'gm-test-key')
  const geminiImages = ((seenBody.contents as Array<{ parts: unknown[] }>)[0].parts).filter(
    part => 'inlineData' in (part as Record<string, unknown>),
  )
  assert.equal(geminiImages.length, 2)
  assert.equal(geminiResult.findings.length, 1)
  assert.equal(geminiResult.findings[0].severity, 'polish')
})

test('vision analyzer degrades gracefully on invalid JSON, HTTP errors, network errors, and missing API key', async () => {
  const baseConfig: VisionConfig = {
    enabled: true,
    provider: 'openai-compatible',
    apiKey: 'sk-test',
  }

  const invalidJson = await analyzeScreenshotWithVision(
    { screenshot: pngHash, bytes: pngBytes },
    { ...baseConfig, fetch: async () => mockResponse({ choices: [{ message: { content: 'not json at all' } }] }) },
  )
  assert.deepEqual(invalidJson.findings, [])
  assert.match(invalidJson.warning ?? '', /not valid JSON/)

  const invalidSchema = await analyzeScreenshotWithVision(
    { screenshot: pngHash, bytes: pngBytes },
    {
      ...baseConfig,
      fetch: async () => mockResponse({
        choices: [{ message: { content: JSON.stringify({ findings: [{ category: 'bogus', severity: 'invalid' }] }) } }],
      }),
    },
  )
  assert.deepEqual(invalidSchema.findings, [])
  assert.match(invalidSchema.warning ?? '', /schema validation/)

  const httpErr = await analyzeScreenshotWithVision(
    { screenshot: pngHash, bytes: pngBytes },
    { ...baseConfig, fetch: async () => mockResponse({ error: 'server error' }, 500) },
  )
  assert.deepEqual(httpErr.findings, [])
  assert.match(httpErr.warning ?? '', /HTTP 500/)

  const netErr = await analyzeScreenshotWithVision(
    { screenshot: pngHash, bytes: pngBytes },
    { ...baseConfig, fetch: async () => { throw new Error('ECONNREFUSED') } },
  )
  assert.deepEqual(netErr.findings, [])
  assert.match(netErr.warning ?? '', /ECONNREFUSED/)

  const prevKey = process.env.E2E_FLOW_VISION_API_KEY
  delete process.env.E2E_FLOW_VISION_API_KEY
  try {
    let called = false
    const missingKey = await analyzeScreenshotWithVision(
      { screenshot: pngHash, bytes: pngBytes },
      { enabled: true, provider: 'openai-compatible', fetch: async () => { called = true; return mockResponse({}) } },
    )
    assert.equal(called, false)
    assert.deepEqual(missingKey.findings, [])
    assert.match(missingKey.warning ?? '', /API key/)
  } finally {
    if (prevKey !== undefined) process.env.E2E_FLOW_VISION_API_KEY = prevKey
  }
})

test('analyzeRunWithVision loads referenceImages, skips project-reference steps, caps screenshots, and recomputes verdict', async t => {
  const refDir = await mkdtemp(join(tmpdir(), 'flow-vision-ref-'))
  t.after(() => rm(refDir, { recursive: true, force: true }))
  await writeFile(join(refDir, 'welcome.png'), pngBytes)

  const refOnlyHash = digest(Buffer.concat([pngBytes, Buffer.from('ref')]))
  const run: Run = runSchema.parse({
    version: 1,
    id: 'vision-run',
    startedAt: '2026-01-01T00:00:00Z',
    durationMs: 100,
    status: 'passed',
    project: 'acme',
    target: { platform: 'ios', device: 'iPhone 16' },
    flows: [{
      id: 'f1',
      name: 'Onboarding',
      status: 'passed',
      attempts: [{
        status: 'passed',
        durationMs: 100,
        steps: [
          {
            name: 'Reference matcher',
            status: 'passed',
            durationMs: 10,
            screenshot: refOnlyHash,
            screenshotSource: 'project-reference',
            checkpoints: [],
          },
          {
            name: 'Welcome',
            status: 'passed',
            durationMs: 50,
            screenshot: pngHash,
            checkpoints: [{ name: 'Welcome', screenshot: pngHash }],
          },
          {
            name: 'Profile',
            status: 'passed',
            durationMs: 50,
            screenshot: pngHash2,
            checkpoints: [{ name: 'Profile', screenshot: pngHash2 }],
          },
        ],
      }],
    }],
  })

  let fetchCalls = 0
  let imageCountInRequest = 0
  const { run: updated, warnings } = await analyzeRunWithVision(
    run,
    async hash => hash === pngHash || hash === pngHash2 || hash === refOnlyHash ? pngBytes : undefined,
    {
      enabled: true,
      provider: 'openai-compatible',
      apiKey: 'sk-test',
      maxScreenshots: 1,
      referenceDir: refDir,
      brandProfile: { referenceImages: ['welcome.png'] },
      fetch: async (_url, init) => {
        fetchCalls++
        const parsed = JSON.parse(String(init?.body)) as { messages: Array<{ content: unknown[] }> }
        imageCountInRequest = parsed.messages[1].content.filter(p => (p as { type?: string }).type === 'image_url').length
        return mockResponse({
          choices: [{
            message: {
              content: JSON.stringify({
                findings: [{
                  category: 'failing-ui',
                  severity: 'issue',
                  title: 'Broken hero icon',
                  detail: 'Icon renders as blank box',
                }],
              }),
            },
          }],
        })
      },
    },
  )

  assert.equal(fetchCalls, 1)
  assert.equal(imageCountInRequest, 2)
  assert.deepEqual(warnings, [])
  // project-reference step must never be analyzed or receive findings
  assert.equal(updated.flows[0].attempts[0].steps[0].findings, undefined)
  assert.equal(updated.flows[0].attempts[0].steps[1].checkpoints[0].findings?.length, 1)
  assert.equal(updated.flows[0].attempts[0].steps[1].checkpoints[0].findings?.[0].source, 'vision-ai')
  assert.equal(updated.flows[0].attempts[0].steps[2].checkpoints[0].findings, undefined)
  assert.equal(updated.verdict, 'ready-with-issues')
  assert.doesNotThrow(() => runSchema.parse(updated))
})

test('reporter persists deterministic run.json before running Vision AI and honors abort signal deadline', async t => {
  const dirBase = await mkdtemp(join(tmpdir(), 'flow-vision-order-'))
  t.after(() => rm(dirBase, { recursive: true, force: true }))
  await writeFile(join(dirBase, 'shot.png'), pngBytes)
  const outRoot = join(dirBase, 'bundles')

  const report = {
    run: {
      id: 'run-order',
      startedAt: '2026-01-01T00:00:00Z',
      durationMs: 20,
      status: 'passed',
      serialGroups: [],
      targets: [],
      results: [{
        id: 'f1',
        testId: 'a.ts::A',
        targetId: 'ios',
        platform: 'ios',
        selected: true,
        status: 'passed',
        titlePath: ['A'],
        file: 'a.ts',
        attempts: [{
          id: 'att-1',
          status: 'passed',
          durationMs: 20,
          artifacts: [{ id: 'a1', kind: 'screenshot', path: 'shot.png', producer: { kind: 'step', stepId: 's1' } }],
          steps: [{ index: 0, id: 's1', kind: 'app', api: 'app.screenshot', label: 'Shot', status: 'passed', durationMs: 10, artifacts: ['a1'] }],
        }],
      }],
    },
  } as unknown as Report

  let manifestExistedBeforeVision = false
  let bundleDir = ''
  const { dir, run } = await record(report, dirBase, {
    project: 'acme',
    vision: {
      enabled: true,
      provider: 'openai-compatible',
      apiKey: 'sk-test',
      fetch: async () => {
        // Verify deterministic run.json is ALREADY on disk before vision completes.
        const [id] = await (await import('node:fs/promises')).readdir(outRoot)
        bundleDir = join(outRoot, id)
        const raw = await readFile(join(bundleDir, 'run.json'), 'utf8')
        const parsed = runSchema.parse(JSON.parse(raw))
        manifestExistedBeforeVision = parsed.verdict === 'ready'
        return mockResponse({
          choices: [{
            message: {
              content: JSON.stringify({
                findings: [{ category: 'failing-ui', severity: 'blocker', title: 'Crash banner', detail: 'Red crash dialog visible' }],
              }),
            },
          }],
        })
      },
    },
  }, dirBase, false, outRoot)

  assert.equal(manifestExistedBeforeVision, true)
  assert.equal(run.verdict, 'failed')
  const finalManifest = runSchema.parse(JSON.parse(await readFile(join(dir, 'run.json'), 'utf8')))
  assert.equal(finalManifest.verdict, 'failed')
})

test('analyzeRunWithVision deduplicates per target so identical iOS and Android screenshots both receive findings, and aborts slow reference resolvers at deadline', async () => {
  const mixedRun: Run = runSchema.parse({
    version: 1,
    id: 'vision-mixed',
    startedAt: '2026-01-01T00:00:00Z',
    durationMs: 100,
    status: 'passed',
    project: 'acme',
    flows: [
      {
        id: 'ios-flow',
        name: 'Checkout',
        target: { platform: 'ios', device: 'iPhone 16' },
        status: 'passed',
        attempts: [{
          status: 'passed',
          durationMs: 50,
          steps: [{ name: 'Pay', status: 'passed', durationMs: 50, screenshot: pngHash, checkpoints: [{ name: 'Pay', screenshot: pngHash }] }],
        }],
      },
      {
        id: 'android-flow',
        name: 'Checkout',
        target: { platform: 'android', device: 'Pixel 9' },
        status: 'passed',
        attempts: [{
          status: 'passed',
          durationMs: 50,
          steps: [{ name: 'Pay', status: 'passed', durationMs: 50, screenshot: pngHash, checkpoints: [{ name: 'Pay', screenshot: pngHash }] }],
        }],
      },
    ],
  })

  const seenTargets: string[] = []
  const { run: analyzed } = await analyzeRunWithVision(
    mixedRun,
    async () => pngBytes,
    {
      enabled: true,
      provider: 'openai-compatible',
      apiKey: 'sk-test',
      fetch: async (_url, init) => {
        const parsed = JSON.parse(String(init?.body)) as { messages: Array<{ content: Array<{ text?: string }> }> }
        const prompt = parsed.messages[1].content[0].text ?? ''
        if (prompt.includes('"platform":"ios"')) seenTargets.push('ios')
        if (prompt.includes('"platform":"android"')) seenTargets.push('android')
        return mockResponse({
          choices: [{
            message: {
              content: JSON.stringify({
                findings: [{ category: 'failing-ui', severity: 'blocker', title: 'Blank screen', detail: 'Empty viewport' }],
              }),
            },
          }],
        })
      },
    },
  )
  assert.deepEqual(seenTargets, ['ios', 'android'])
  assert.equal(analyzed.flows[0].attempts[0].steps[0].checkpoints[0].findings?.length, 1)
  assert.equal(analyzed.flows[1].attempts[0].steps[0].checkpoints[0].findings?.length, 1)

  // Slow reference resolver MUST abort promptly when signal fires.
  const controller = new AbortController()
  let resolverSawSignal = false
  const start = Date.now()
  setTimeout(() => controller.abort(), 30)
  const { warnings } = await analyzeRunWithVision(
    structuredClone(mixedRun),
    async () => pngBytes,
    {
      enabled: true,
      provider: 'openai-compatible',
      apiKey: 'sk-test',
      signal: controller.signal,
      resolveReferenceBytes: async ({ signal }) => {
        resolverSawSignal = !!signal
        await new Promise(() => {})
        return undefined
      },
      fetch: async () => { throw new Error('fetch should not run after abort') },
    },
  )
  assert.equal(resolverSawSignal, true)
  assert(Date.now() - start < 1000, 'slow reference resolver must abort promptly')
  assert(warnings.some(w => /deadline/.test(w)))
})

test('reporter automatically resolves approved local baseline reference PNG for Vision AI', async t => {
  const base = await mkdtemp(join(tmpdir(), 'flow-vision-baseline-'))
  t.after(() => rm(base, { recursive: true, force: true }))
  const storeDir = join(base, '.e2e-flow', 'store')
  const { mkdir } = await import('node:fs/promises')
  await mkdir(join(storeDir, 'runs'), { recursive: true })
  await mkdir(join(storeDir, 'assets'), { recursive: true })
  const refPng = Buffer.concat([pngBytes, Buffer.from('ref-pixel')])
  const refHash = digest(refPng)
  const approvedRun: Run = runSchema.parse({
    version: 1,
    id: 'ios-approved',
    startedAt: '2026-01-01T00:00:00Z',
    durationMs: 20,
    status: 'passed',
    project: 'acme',
    viewport: { width: 390, height: 844 },
    target: { platform: 'ios', device: 'iPhone 16' },
    flows: [{
      id: 'f1', name: 'Checkout', target: { platform: 'ios', device: 'iPhone 16' }, status: 'passed',
      attempts: [{ status: 'passed', durationMs: 20, steps: [{ name: 'Pay', status: 'passed', durationMs: 10, screenshot: refHash, checkpoints: [] }] }],
    }],
  })
  await writeFile(join(storeDir, 'runs', 'ios-approved.json'), JSON.stringify(approvedRun))
  await writeFile(join(storeDir, 'assets', `${refHash}.png`), refPng)
  await writeFile(join(storeDir, 'baseline.json'), JSON.stringify({ runId: 'ios-approved' }))

  await writeFile(join(base, 'shot.png'), pngBytes)
  const report = {
    run: {
      id: 'run-new',
      startedAt: '2026-01-02T00:00:00Z',
      durationMs: 20,
      status: 'passed',
      serialGroups: [],
      targets: [],
      results: [{
        id: 'f1', testId: 'a.ts::Checkout', targetId: 'ios', platform: 'ios', selected: true, status: 'passed',
        titlePath: ['Checkout'], file: 'a.ts',
        attempts: [{
          id: 'att-1', status: 'passed', durationMs: 20,
          environment: { device: 'iPhone 16' },
          artifacts: [{ id: 'a1', kind: 'screenshot', path: 'shot.png', producer: { kind: 'step', stepId: 's1' } }],
          steps: [{ index: 0, id: 's1', kind: 'app', api: 'app.screenshot', label: 'Pay', status: 'passed', durationMs: 10, artifacts: ['a1'] }],
        }],
      }],
    },
  } as unknown as Report

  let imageCount = 0
  const { dir } = await record(report, base, {
    project: 'acme',
    viewport: { width: 390, height: 844 },
    vision: {
      enabled: true,
      provider: 'openai-compatible',
      apiKey: 'sk-test',
      fetch: async (_url, init) => {
        const parsed = JSON.parse(String(init?.body)) as { messages: Array<{ content: unknown[] }> }
        imageCount = parsed.messages[1].content.filter(p => (p as { type?: string }).type === 'image_url').length
        return mockResponse({ choices: [{ message: { content: JSON.stringify({ findings: [] }) } }] })
      },
    },
  }, base, false, join(base, 'bundles'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  assert.equal(imageCount, 2)
})

test('analyzeRunWithVision preserves distinct capture contexts across 3 flows (iPhone, Pixel, iPhone) with identical PNGs', async () => {
  const threeFlowRun: Run = runSchema.parse({
    version: 1,
    id: 'vision-3-flows',
    startedAt: '2026-01-01T00:00:00Z',
    durationMs: 150,
    status: 'passed',
    project: 'acme',
    flows: [
      {
        id: 'flow-a',
        name: 'Home',
        target: { platform: 'ios', device: 'iPhone 16' },
        status: 'passed',
        attempts: [{ status: 'passed', durationMs: 50, steps: [{ name: 'View', status: 'passed', durationMs: 50, screenshot: pngHash, checkpoints: [{ name: 'View', screenshot: pngHash }] }] }],
      },
      {
        id: 'flow-b',
        name: 'Home',
        target: { platform: 'android', device: 'Pixel 9' },
        status: 'passed',
        attempts: [{ status: 'passed', durationMs: 50, steps: [{ name: 'View', status: 'passed', durationMs: 50, screenshot: pngHash, checkpoints: [{ name: 'View', screenshot: pngHash }] }] }],
      },
      {
        id: 'flow-c',
        name: 'Settings',
        target: { platform: 'ios', device: 'iPhone 16' },
        status: 'passed',
        attempts: [{ status: 'passed', durationMs: 50, steps: [{ name: 'View', status: 'passed', durationMs: 50, screenshot: pngHash, checkpoints: [{ name: 'View', screenshot: pngHash }] }] }],
      },
    ],
  })

  const resolvedFlowIds: string[] = []
  let fetchCalls = 0
  const { run: analyzed } = await analyzeRunWithVision(
    threeFlowRun,
    async () => pngBytes,
    {
      enabled: true,
      provider: 'openai-compatible',
      apiKey: 'sk-test',
      resolveReferenceBytes: async ctx => {
        if (ctx.flowId) resolvedFlowIds.push(ctx.flowId)
        return undefined
      },
      fetch: async () => {
        fetchCalls++
        return mockResponse({
          choices: [{
            message: {
              content: JSON.stringify({
                findings: [{ category: 'failing-ui', severity: 'blocker', title: 'Blank canvas', detail: 'Nothing rendered' }],
              }),
            },
          }],
        })
      },
    },
  )

  // All 3 distinct flows resolved their own reference AND all 3 received the blocker finding (1, 1, 1).
  assert.deepEqual(resolvedFlowIds, ['flow-a', 'flow-b', 'flow-c'])
  // Each flow has a distinct prompt (different contextLabel or target), so all 3 issue distinct API calls.
  assert.equal(fetchCalls, 3)
  assert.deepEqual(
    analyzed.flows.map(f => f.attempts[0].steps[0].checkpoints[0].findings?.length ?? 0),
    [1, 1, 1],
  )
})

test('analyzeRunWithVision includes exact prompt in cache key so differing deterministic findings never share a cached response', async () => {
  const runWithDifferentPrompts: Run = runSchema.parse({
    version: 1,
    id: 'vision-prompt-cache',
    startedAt: '2026-01-01T00:00:00Z',
    durationMs: 100,
    status: 'passed',
    project: 'acme',
    target: { platform: 'ios', device: 'iPhone 16' },
    flows: [{
      id: 'flow-same',
      name: 'Checkout',
      target: { platform: 'ios', device: 'iPhone 16' },
      status: 'passed',
      attempts: [{
        status: 'passed',
        durationMs: 100,
        steps: [
          {
            name: 'Pay',
            status: 'passed',
            durationMs: 50,
            screenshot: pngHash,
            checkpoints: [{
              name: 'Pay',
              screenshot: pngHash,
              findings: [{
                id: 'det-1',
                source: 'deterministic',
                category: 'overlap',
                severity: 'blocker',
                title: 'button #1 overlaps link #2',
                detail: 'Deterministic overlap already reported on first capture',
                screenshot: pngHash,
              }],
            }],
          },
          {
            name: 'Pay',
            status: 'passed',
            durationMs: 50,
            screenshot: pngHash,
            checkpoints: [{
              name: 'Pay',
              screenshot: pngHash,
            }],
          },
        ],
      }],
    }],
  })

  let fetchCalls = 0
  const { run: analyzed } = await analyzeRunWithVision(
    runWithDifferentPrompts,
    async () => pngBytes,
    {
      enabled: true,
      provider: 'openai-compatible',
      apiKey: 'sk-test',
      fetch: async (_url, init) => {
        fetchCalls++
        const body = JSON.parse(String(init?.body)) as { messages: Array<{ content: Array<{ type: string; text?: string }> }> }
        const promptText = body.messages[1].content.find(c => c.type === 'text')?.text ?? ''
        // Follow system prompt: skip repeating overlap when deterministic finding is already present, flag it when absent.
        const findings = promptText.includes('Deterministic findings already detected')
          ? []
          : [{ category: 'overlap', severity: 'blocker', title: 'Overlapping controls', detail: 'Detected by vision' }]
        return mockResponse({ choices: [{ message: { content: JSON.stringify({ findings }) } }] })
      },
    },
  )

  assert.equal(fetchCalls, 2)
  assert.equal(analyzed.flows[0].attempts[0].steps[0].checkpoints[0].findings?.length, 1)
  assert.equal(analyzed.flows[0].attempts[0].steps[1].checkpoints[0].findings?.length, 1)
  assert.equal(analyzed.flows[0].attempts[0].steps[1].checkpoints[0].findings?.[0].source, 'vision-ai')
})

test('analyzeRunWithVision skips flattened flow-checkpoint helper steps so replacing Login with Pay never borrows Login reference', async () => {
  const loginShot = '5'.repeat(64)
  const payShot = pngHash
  const approvedWithLogin: Run = runSchema.parse({
    version: 1,
    id: 'approved-login',
    startedAt: '2026-01-01T00:00:00Z',
    durationMs: 50,
    status: 'passed',
    project: 'acme',
    target: { platform: 'ios', device: 'iPhone 16' },
    flows: [{
      id: 'checkout',
      name: 'Checkout',
      target: { platform: 'ios', device: 'iPhone 16' },
      status: 'passed',
      attempts: [{
        status: 'passed',
        durationMs: 50,
        steps: [
          {
            name: 'Login',
            status: 'passed',
            durationMs: 40,
            screenshot: loginShot,
            native: { index: 0, kind: 'step', api: 'test.step' },
            checkpoints: [{ name: 'Login', screenshot: loginShot }],
          },
          {
            name: 'flow-checkpoint',
            status: 'passed',
            durationMs: 10,
            screenshot: loginShot,
            native: { index: 1, parent: 0, kind: 'app', api: 'app.screenshot' },
            checkpoints: [],
          },
        ],
      }],
    }],
  })

  const currentWithPay: Run = runSchema.parse({
    version: 1,
    id: 'current-pay',
    startedAt: '2026-01-02T00:00:00Z',
    durationMs: 50,
    status: 'passed',
    project: 'acme',
    target: { platform: 'ios', device: 'iPhone 16' },
    flows: [{
      id: 'checkout',
      name: 'Checkout',
      target: { platform: 'ios', device: 'iPhone 16' },
      status: 'passed',
      attempts: [{
        status: 'passed',
        durationMs: 50,
        steps: [
          {
            name: 'Pay',
            status: 'passed',
            durationMs: 40,
            screenshot: payShot,
            native: { index: 0, kind: 'step', api: 'test.step' },
            checkpoints: [{ name: 'Pay', screenshot: payShot }],
          },
          {
            name: 'flow-checkpoint',
            status: 'passed',
            durationMs: 10,
            screenshot: payShot,
            native: { index: 1, parent: 0, kind: 'app', api: 'app.screenshot' },
            checkpoints: [],
          },
        ],
      }],
    }],
  })

  const resolvedQueries: Array<{ kind?: string; name?: string }> = []
  let fetchCalls = 0
  const { run: analyzed } = await analyzeRunWithVision(
    currentWithPay,
    async () => pngBytes,
    {
      enabled: true,
      provider: 'openai-compatible',
      apiKey: 'sk-test',
      resolveReferenceBytes: async ctx => {
        resolvedQueries.push({ kind: ctx.captureKind, name: ctx.captureName })
        const refHash = findApprovedReferenceScreenshot(approvedWithLogin, ctx)
        return refHash ? pngBytes : undefined
      },
      fetch: async (_url, init) => {
        fetchCalls++
        const body = JSON.parse(String(init?.body)) as { messages: Array<{ content: unknown[] }> }
        const imageCount = body.messages[1].content.filter(p => (p as { type?: string }).type === 'image_url').length
        // Only return a blocker if an unrelated reference image was mistakenly attached.
        const findings = imageCount > 1
          ? [{ category: 'failing-ui', severity: 'blocker', title: 'Unexpected mismatch', detail: 'Wrong reference attached' }]
          : []
        return mockResponse({ choices: [{ message: { content: JSON.stringify({ findings }) } }] })
      },
    },
  )

  assert.deepEqual(resolvedQueries, [{ kind: 'checkpoint', name: 'Pay' }])
  assert.equal(fetchCalls, 1)
  assert.equal(analyzed.flows[0].attempts[0].steps[0].checkpoints[0].findings, undefined)
  assert.equal(analyzed.flows[0].attempts[0].steps[1].findings, undefined)
  assert.equal(analyzed.verdict, 'ready')
  // Direct lookup for flow-checkpoint helper step also fails closed.
  assert.equal(findApprovedReferenceScreenshot(approvedWithLogin, {
    flowId: 'checkout',
    captureKind: 'step',
    captureName: 'flow-checkpoint',
    occurrenceIndex: 0,
  }), undefined)
})

test('findApprovedReferenceScreenshot matches strictly by flow ID, checkpoint name, and observation action/occurrence', () => {
  const shotCp = '1'.repeat(64)
  const shotAttempt = '2'.repeat(64)
  const shotTap1 = '3'.repeat(64)
  const shotTap2 = '4'.repeat(64)
  const approved: Run = runSchema.parse({
    version: 1,
    id: 'approved-1',
    startedAt: '2026-01-01T00:00:00Z',
    durationMs: 100,
    status: 'passed',
    project: 'acme',
    target: { platform: 'ios', device: 'iPhone 16' },
    flows: [{
      id: 'checkout',
      name: 'Checkout',
      target: { platform: 'ios', device: 'iPhone 16' },
      status: 'passed',
      attempts: [{
        status: 'passed',
        durationMs: 100,
        screenshot: shotAttempt,
        observations: [
          { action: 'Tap', screenshot: shotTap1 },
          { action: 'Swipe', screenshot: shotCp },
          { action: 'Tap', screenshot: shotTap2 },
        ],
        steps: [{
          name: 'Pay',
          status: 'passed',
          durationMs: 50,
          screenshot: shotCp,
          checkpoints: [{ name: 'Pay', screenshot: shotCp }],
        }],
      }],
    }],
  })

  // Unmatched flow ID returns undefined (never falls back to another flow with same checkpoint name).
  assert.equal(findApprovedReferenceScreenshot(approved, { flowId: 'other-flow', captureKind: 'checkpoint', captureName: 'Pay' }), undefined)
  // Unmatched checkpoint name returns undefined (never falls back to attempt.screenshot).
  assert.equal(findApprovedReferenceScreenshot(approved, { flowId: 'checkout', captureKind: 'checkpoint', captureName: 'Receipt' }), undefined)
  // Exact checkpoint matches cleanly.
  assert.equal(findApprovedReferenceScreenshot(approved, { flowId: 'checkout', captureKind: 'checkpoint', captureName: 'Pay', occurrenceIndex: 0 }), shotCp)
  // Action-only Tap observations match by action + occurrence index.
  assert.equal(findApprovedReferenceScreenshot(approved, { flowId: 'checkout', captureKind: 'observation', captureName: 'Tap', occurrenceIndex: 0 }), shotTap1)
  assert.equal(findApprovedReferenceScreenshot(approved, { flowId: 'checkout', captureKind: 'observation', captureName: 'Tap', occurrenceIndex: 1 }), shotTap2)
  assert.equal(findApprovedReferenceScreenshot(approved, { flowId: 'checkout', captureKind: 'observation', captureName: 'Tap', occurrenceIndex: 2 }), undefined)
})

