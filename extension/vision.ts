import { createHash } from 'node:crypto'
import { realpath } from 'node:fs/promises'
import { basename, resolve, sep } from 'node:path'
import { computeVerdict } from '../shared/analyze.ts'
import { findingSchema, hashSchema, type BrandProfile, type Finding, type Run, type Target } from '../shared/schema.ts'
import { png, relativeFile } from './evidence.ts'

export type VisionProvider = 'openai-compatible' | 'anthropic' | 'gemini'

export interface VisionReferenceContext {
  hash: string
  flowId?: string
  flowName?: string
  captureKind?: 'checkpoint' | 'step' | 'attempt' | 'observation'
  captureName?: string
  occurrenceIndex?: number
  contextLabel: string
  target?: Target
  signal?: AbortSignal
}

export interface VisionConfig {
  enabled?: boolean
  provider?: VisionProvider | (string & {})
  apiKey?: string
  model?: string
  baseUrl?: string
  timeoutMs?: number
  maxScreenshots?: number
  brandProfile?: BrandProfile
  referenceDir?: string
  resolveReferenceBytes?: (context: VisionReferenceContext) => Promise<Uint8Array | undefined>
  signal?: AbortSignal
  fetch?: typeof globalThis.fetch
}

export interface VisionScreenshotInput {
  screenshot: string
  bytes: Uint8Array
  referenceBytes?: Uint8Array
  target?: Target
  viewport?: { width: number; height: number }
  brandProfile?: BrandProfile
  deterministicFindings?: readonly Finding[]
  contextLabel?: string
}

export interface VisionAnalysisResult {
  findings: Finding[]
  warning?: string
}

const DEFAULT_MAX_SCREENSHOTS = 12
const DEFAULT_TIMEOUT_MS = 30_000

const DEFAULT_MODELS: Record<VisionProvider, string> = {
  'openai-compatible': 'gpt-4o-mini',
  anthropic: 'claude-sonnet-4-20250514',
  gemini: 'gemini-2.5-flash',
}

const DEFAULT_BASE_URLS: Record<VisionProvider, string> = {
  'openai-compatible': 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com',
  gemini: 'https://generativelanguage.googleapis.com',
}

const SYSTEM_PROMPT = [
  'You are an automated visual QA inspector analyzing UI screenshots for real visual defects.',
  'Inspect the rendered pixels carefully for:',
  '1. Overlapping elements (category: "overlap"): occluded controls, colliding text, unreadable stacked labels.',
  '2. Brand drift (category: "brand-drift"): off-brand colors, wrong typography, wrong/broken logo, theme or dark-mode drift.',
  '3. Failing or broken UI (category: "failing-ui"): broken images, blank/crash/error states, truncated or clipped text, illegible contrast, misaligned controls.',
  '4. Layout defects (category: "layout") and accessibility issues (category: "accessibility").',
  'Severity guidelines: "blocker" prevents core usage or makes controls unusable; "issue" is a clear visible defect; "polish" is minor visual imperfection.',
  'Do not repeat issues that are already covered by the provided deterministic findings unless you have stronger pixel evidence.',
  'Return ONLY a JSON object with shape: {"findings":[{"id":"...","category":"overlap|brand-drift|failing-ui|layout|accessibility","severity":"blocker|issue|polish","title":"...","detail":"...","box":{"x":0,"y":0,"width":0.1,"height":0.1,"unit":"norm"},"rule":"...","confidence":0.9}]}.',
  'Return {"findings":[]} if there are no visual defects.',
].join('\n')

function parseProvider(value?: string): VisionProvider | undefined {
  if (value === undefined || value === '') return 'openai-compatible'
  if (value === 'anthropic' || value === 'gemini' || value === 'openai-compatible') return value
  return undefined
}

function buildUserPrompt(input: VisionScreenshotInput, brandProfile?: BrandProfile) {
  const parts: string[] = ['Inspect the attached captured UI screenshot for visual defects.']
  if (input.referenceBytes) {
    parts.push('A second image is attached as the reference/baseline screenshot for visual comparison.')
  }
  if (input.contextLabel) parts.push(`Context: ${input.contextLabel}`)
  if (input.target) parts.push(`Target: ${JSON.stringify(input.target)}`)
  if (input.viewport) parts.push(`Viewport: ${input.viewport.width}x${input.viewport.height}`)
  const profile = input.brandProfile ?? brandProfile
  if (profile) parts.push(`Brand profile: ${JSON.stringify(profile)}`)
  if (input.deterministicFindings?.length) {
    const summary = input.deterministicFindings.map(f => ({
      category: f.category, severity: f.severity, title: f.title, rule: f.rule,
    }))
    parts.push(`Deterministic findings already detected: ${JSON.stringify(summary)}`)
  }
  return parts.join('\n')
}

function extractJsonText(raw: string): string {
  const trimmed = raw.trim()
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed)
  return fenced ? fenced[1].trim() : trimmed
}

function parseFindings(rawText: string, screenshot: string): VisionAnalysisResult {
  const shot = hashSchema.safeParse(screenshot).success ? screenshot : undefined
  let parsed: unknown
  try {
    parsed = JSON.parse(extractJsonText(rawText))
  } catch {
    return { findings: [], warning: 'Vision AI response was not valid JSON' }
  }

  const list = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray((parsed as { findings?: unknown }).findings)
      ? (parsed as { findings: unknown[] }).findings
      : null

  if (!list) {
    return { findings: [], warning: 'Vision AI response missing findings array' }
  }

  const findings: Finding[] = []
  let rejected = 0
  for (let i = 0; i < list.length; i++) {
    const item = list[i]
    if (!item || typeof item !== 'object') {
      rejected++
      continue
    }
    const candidate = item as Record<string, unknown>
    const normalized: Record<string, unknown> = {
      ...candidate,
      id: typeof candidate.id === 'string' && candidate.id.trim()
        ? candidate.id.trim().slice(0, 1024)
        : `vision-${(shot ?? 'shot').slice(0, 8)}-${i + 1}`,
      source: 'vision-ai',
      ...(shot ? { screenshot: shot } : {}),
    }
    const validated = findingSchema.safeParse(normalized)
    if (validated.success) findings.push(validated.data)
    else rejected++
  }

  if (rejected > 0 && findings.length === 0) {
    return { findings: [], warning: 'Vision AI findings failed schema validation' }
  }
  return rejected > 0
    ? { findings, warning: `Ignored ${rejected} invalid Vision AI finding(s)` }
    : { findings }
}

function extractProviderText(provider: VisionProvider, payload: unknown): string | undefined {
  if (!payload || typeof payload !== 'object') return undefined
  const data = payload as Record<string, unknown>

  if (provider === 'openai-compatible') {
    const choices = data.choices as Array<{ message?: { content?: unknown } }> | undefined
    const content = choices?.[0]?.message?.content
    if (typeof content === 'string') return content
    if (Array.isArray(content)) {
      return content
        .map(part => (part && typeof part === 'object' && typeof (part as { text?: unknown }).text === 'string')
          ? (part as { text: string }).text
          : '')
        .join('\n')
    }
    return undefined
  }

  if (provider === 'anthropic') {
    const blocks = data.content as Array<{ type?: string; text?: string }> | undefined
    if (!Array.isArray(blocks)) return undefined
    const texts = blocks.filter(b => b?.type === 'text' && typeof b.text === 'string').map(b => b.text!)
    return texts.length ? texts.join('\n') : undefined
  }

  const candidates = data.candidates as Array<{ content?: { parts?: Array<{ text?: string }> } }> | undefined
  const parts = candidates?.[0]?.content?.parts
  if (!Array.isArray(parts)) return undefined
  const texts = parts.filter(p => typeof p?.text === 'string').map(p => p.text!)
  return texts.length ? texts.join('\n') : undefined
}

export async function analyzeScreenshotWithVision(
  input: VisionScreenshotInput,
  config?: VisionConfig,
): Promise<VisionAnalysisResult> {
  if (config?.enabled !== true) return { findings: [] }
  if (config.signal?.aborted) return { findings: [], warning: 'Vision AI analysis aborted before request' }

  const rawProvider = config.provider ?? process.env.E2E_FLOW_VISION_PROVIDER
  const provider = parseProvider(rawProvider)
  if (!provider) {
    return { findings: [], warning: `Unsupported Vision AI provider: ${String(rawProvider)}` }
  }

  const apiKey = config.apiKey ?? process.env.E2E_FLOW_VISION_API_KEY
  if (!apiKey) {
    return { findings: [], warning: 'Vision AI API key is not configured' }
  }

  const model = config.model ?? process.env.E2E_FLOW_VISION_MODEL ?? DEFAULT_MODELS[provider]
  const baseUrl = (config.baseUrl ?? process.env.E2E_FLOW_VISION_BASE_URL ?? DEFAULT_BASE_URLS[provider]).replace(/\/+$/, '')
  const fetchFn = config.fetch ?? globalThis.fetch
  const timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const signal = config.signal
    ? AbortSignal.any([config.signal, AbortSignal.timeout(timeoutMs)])
    : AbortSignal.timeout(timeoutMs)
  const userPrompt = buildUserPrompt(input, config.brandProfile)
  const imageBase64 = Buffer.from(input.bytes).toString('base64')
  const refBase64 = input.referenceBytes ? Buffer.from(input.referenceBytes).toString('base64') : undefined

  let url: string
  let headers: Record<string, string>
  let body: Record<string, unknown>

  if (provider === 'openai-compatible') {
    url = `${baseUrl}/chat/completions`
    headers = {
      authorization: `Bearer ${apiKey}`,
      'content-type': 'application/json',
    }
    const content: unknown[] = [
      { type: 'text', text: userPrompt },
      { type: 'image_url', image_url: { url: `data:image/png;base64,${imageBase64}` } },
    ]
    if (refBase64) {
      content.push({ type: 'image_url', image_url: { url: `data:image/png;base64,${refBase64}` } })
    }
    body = {
      model,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content },
      ],
    }
  } else if (provider === 'anthropic') {
    url = `${baseUrl}/v1/messages`
    headers = {
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
      'content-type': 'application/json',
    }
    const content: unknown[] = [
      { type: 'text', text: userPrompt },
      { type: 'image', source: { type: 'base64', media_type: 'image/png', data: imageBase64 } },
    ]
    if (refBase64) {
      content.push({ type: 'image', source: { type: 'base64', media_type: 'image/png', data: refBase64 } })
    }
    body = {
      model,
      max_tokens: 2048,
      system: SYSTEM_PROMPT,
      messages: [{ role: 'user', content }],
    }
  } else {
    url = `${baseUrl}/v1beta/models/${encodeURIComponent(model)}:generateContent`
    headers = {
      'x-goog-api-key': apiKey,
      'content-type': 'application/json',
    }
    const parts: unknown[] = [
      { text: userPrompt },
      { inlineData: { mimeType: 'image/png', data: imageBase64 } },
    ]
    if (refBase64) {
      parts.push({ inlineData: { mimeType: 'image/png', data: refBase64 } })
    }
    body = {
      systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
      contents: [{ role: 'user', parts }],
      generationConfig: { responseMimeType: 'application/json' },
    }
  }

  try {
    const response = await fetchFn(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      redirect: 'error',
      signal,
    })
    if (!response.ok) {
      await response.body?.cancel().catch(() => {})
      return { findings: [], warning: `Vision AI request failed with HTTP ${response.status}` }
    }
    const payload = await response.json()
    const text = extractProviderText(provider, payload)
    if (!text) {
      return { findings: [], warning: 'Vision AI returned an empty response' }
    }
    return parseFindings(text, input.screenshot)
  } catch (error) {
    const message = error instanceof Error ? error.message : 'network error'
    return { findings: [], warning: `Vision AI request error: ${message}` }
  }
}

interface ScreenshotTarget {
  hash: string
  flowId: string
  flowName: string
  captureKind: 'checkpoint' | 'step' | 'attempt' | 'observation'
  captureName: string
  occurrenceIndex: number
  contextLabel: string
  target?: Target
  viewport?: { width: number; height: number }
  deterministicFindings: Finding[]
  attach: (findings: Finding[]) => void
}

function appendFindings(holder: { findings?: Finding[] }, next: Finding[]) {
  if (!next.length) return
  const cloned = next.map(item => ({ ...item, ...(item.box ? { box: { ...item.box } } : {}) }))
  holder.findings = holder.findings ? [...holder.findings, ...cloned] : cloned
}

function sha256Hex(bytes: Uint8Array) {
  return createHash('sha256').update(bytes).digest('hex')
}

async function loadBoundedReferenceImage(referenceDir: string, relPath: string): Promise<Uint8Array | undefined> {
  if (!relativeFile(relPath)) return undefined
  try {
    const root = await realpath(referenceDir)
    const candidate = resolve(root, relPath)
    if (!candidate.startsWith(root + sep)) return undefined
    const real = await realpath(candidate)
    if (real !== candidate || !real.startsWith(root + sep)) return undefined
    return await png(real)
  } catch {
    return undefined
  }
}

async function resolveProfileReference(
  referenceDir: string | undefined,
  brandProfile: BrandProfile | undefined,
  contextLabel: string,
): Promise<Uint8Array | undefined> {
  if (!referenceDir || !brandProfile?.referenceImages?.length) return undefined
  const lower = contextLabel.toLowerCase()
  const ranked = [...brandProfile.referenceImages].sort((a, b) => {
    const stemA = basename(a).replace(/\.[^.]+$/, '').toLowerCase()
    const stemB = basename(b).replace(/\.[^.]+$/, '').toLowerCase()
    const matchA = stemA && lower.includes(stemA) ? 0 : 1
    const matchB = stemB && lower.includes(stemB) ? 0 : 1
    return matchA - matchB
  })
  for (const rel of ranked) {
    const bytes = await loadBoundedReferenceImage(referenceDir, rel)
    if (bytes) return bytes
  }
  return undefined
}

async function raceWithSignal<T>(work: Promise<T>, signal?: AbortSignal): Promise<{ aborted: boolean; value?: T }> {
  if (!signal) return { aborted: false, value: await work }
  if (signal.aborted) return { aborted: true }
  let onAbort: (() => void) | undefined
  try {
    const abortPromise = new Promise<{ aborted: true }>(resolveAbort => {
      onAbort = () => resolveAbort({ aborted: true })
      signal.addEventListener('abort', onAbort, { once: true })
    })
    return await Promise.race([
      work.then(value => ({ aborted: false as const, value })),
      abortPromise,
    ])
  } finally {
    if (onAbort) signal.removeEventListener('abort', onAbort)
  }
}

export async function analyzeRunWithVision(
  run: Run,
  resolveAssetBytes: (hash: string) => Promise<Uint8Array | undefined>,
  config?: VisionConfig,
): Promise<{ run: Run; warnings: string[] }> {
  if (config?.enabled !== true) return { run, warnings: [] }

  const maxScreenshots = Math.max(0, config.maxScreenshots ?? DEFAULT_MAX_SCREENSHOTS)
  const captures: ScreenshotTarget[] = []

  // Collect every eligible capture with its own flow/capture identity so no distinct capture loses findings or reference lookup.
  for (const flow of run.flows) {
    const target = flow.target ?? run.target
    for (const attempt of flow.attempts) {
      const cpCounts = new Map<string, number>()
      const stepCounts = new Map<string, number>()
      const checkpointParentIndices = new Set<number>()
      for (const step of attempt.steps) {
        if (step.checkpoints.length > 0 && step.native?.index !== undefined) {
          checkpointParentIndices.add(step.native.index)
        }
      }
      for (const step of attempt.steps) {
        const isProjectRef = step.screenshotSource === 'project-reference'
        const isFlattenedCheckpointHelper = step.checkpoints.length === 0 && (
          step.name === 'flow-checkpoint' ||
          (step.native?.api === 'app.screenshot' && step.native.parent !== undefined && checkpointParentIndices.has(step.native.parent))
        )
        let checkpointOwnedStepShot = false
        for (const checkpoint of step.checkpoints) {
          const occ = cpCounts.get(checkpoint.name) ?? 0
          cpCounts.set(checkpoint.name, occ + 1)
          if (checkpoint.screenshot) {
            if (checkpoint.screenshot === step.screenshot) checkpointOwnedStepShot = true
            captures.push({
              hash: checkpoint.screenshot,
              flowId: flow.id,
              flowName: flow.name,
              captureKind: 'checkpoint',
              captureName: checkpoint.name,
              occurrenceIndex: occ,
              contextLabel: `${flow.name} / ${checkpoint.name}`,
              target,
              viewport: checkpoint.viewport ?? step.viewport ?? run.viewport,
              deterministicFindings: checkpoint.findings ? [...checkpoint.findings] : [],
              attach: findings => appendFindings(checkpoint, findings),
            })
          }
        }
        const stepOcc = stepCounts.get(step.name) ?? 0
        stepCounts.set(step.name, stepOcc + 1)
        if (!isProjectRef && !isFlattenedCheckpointHelper && step.screenshot && !checkpointOwnedStepShot) {
          captures.push({
            hash: step.screenshot,
            flowId: flow.id,
            flowName: flow.name,
            captureKind: 'step',
            captureName: step.name,
            occurrenceIndex: stepOcc,
            contextLabel: `${flow.name} / ${step.name}`,
            target,
            viewport: step.viewport ?? run.viewport,
            deterministicFindings: step.findings ? [...step.findings] : [],
            attach: findings => appendFindings(step, findings),
          })
        }
      }
      if (attempt.screenshot) {
        captures.push({
          hash: attempt.screenshot,
          flowId: flow.id,
          flowName: flow.name,
          captureKind: 'attempt',
          captureName: 'Attempt result',
          occurrenceIndex: 0,
          contextLabel: `${flow.name} / attempt`,
          target,
          viewport: run.viewport,
          deterministicFindings: attempt.findings ? [...attempt.findings] : [],
          attach: findings => appendFindings(attempt, findings),
        })
      }
      const obsCounts = new Map<string, number>()
      for (const obs of attempt.observations ?? []) {
        const obsOcc = obsCounts.get(obs.action) ?? 0
        obsCounts.set(obs.action, obsOcc + 1)
        if (!obs.screenshot) continue
        captures.push({
          hash: obs.screenshot,
          flowId: flow.id,
          flowName: flow.name,
          captureKind: 'observation',
          captureName: obs.action,
          occurrenceIndex: obsOcc,
          contextLabel: `${flow.name} / ${obs.action}`,
          target,
          viewport: obs.viewport ?? run.viewport,
          deterministicFindings: attempt.findings ? [...attempt.findings] : [],
          attach: findings => appendFindings(attempt, findings),
        })
      }
    }
  }

  const requestCache = new Map<string, VisionAnalysisResult>()
  const warnings: string[] = []
  let analyzed = 0

  for (const entry of captures) {
    if (config.signal?.aborted) {
      warnings.push('Vision AI analysis stopped at deadline; partial findings retained')
      break
    }
    const assetResult = await raceWithSignal(
      resolveAssetBytes(entry.hash).catch(() => undefined),
      config.signal,
    )
    if (assetResult.aborted) {
      warnings.push('Vision AI analysis stopped at deadline; partial findings retained')
      break
    }
    const bytes = assetResult.value
    if (!bytes) continue

    const refWork = config.resolveReferenceBytes
      ? config.resolveReferenceBytes({
        hash: entry.hash,
        flowId: entry.flowId,
        flowName: entry.flowName,
        captureKind: entry.captureKind,
        captureName: entry.captureName,
        occurrenceIndex: entry.occurrenceIndex,
        contextLabel: entry.contextLabel,
        target: entry.target,
        signal: config.signal,
      }).catch(() => undefined)
      : resolveProfileReference(config.referenceDir, config.brandProfile, entry.contextLabel)
    const refResult = await raceWithSignal(refWork, config.signal)
    if (refResult.aborted) {
      warnings.push('Vision AI analysis stopped at deadline; partial findings retained')
      break
    }
    let referenceBytes = refResult.value
    if (!referenceBytes && config.resolveReferenceBytes && config.referenceDir && config.brandProfile?.referenceImages?.length) {
      const profileFallback = await raceWithSignal(
        resolveProfileReference(config.referenceDir, config.brandProfile, entry.contextLabel),
        config.signal,
      )
      if (profileFallback.aborted) {
        warnings.push('Vision AI analysis stopped at deadline; partial findings retained')
        break
      }
      referenceBytes = profileFallback.value
    }

    const visionInput: VisionScreenshotInput = {
      screenshot: entry.hash,
      bytes,
      referenceBytes,
      target: entry.target,
      viewport: entry.viewport,
      brandProfile: config.brandProfile,
      deterministicFindings: entry.deterministicFindings,
      contextLabel: entry.contextLabel,
    }
    const userPrompt = buildUserPrompt(visionInput, config.brandProfile)
    const promptHash = sha256Hex(Buffer.from(userPrompt, 'utf8'))
    const refHash = referenceBytes ? sha256Hex(referenceBytes) : null
    const requestKey = JSON.stringify([entry.hash, refHash, promptHash])
    const cached = requestCache.get(requestKey)
    if (cached) {
      if (cached.findings.length) entry.attach(cached.findings)
      continue
    }

    if (analyzed >= maxScreenshots) continue
    analyzed++
    const result = await analyzeScreenshotWithVision(visionInput, config)
    requestCache.set(requestKey, result)
    if (result.warning) warnings.push(result.warning)
    if (result.findings.length) entry.attach(result.findings)
  }

  run.verdict = computeVerdict(run)
  return { run, warnings }
}
