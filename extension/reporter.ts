import { randomUUID } from 'node:crypto'
import { mkdir, readFile, realpath, rename, unlink, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { Reporter, Report } from 'e2e'
import { analyzeBrandDrift, computeVerdict } from '../shared/analyze.ts'
import {
  accessibilitySummarySchema, attemptObservationsSchema, checkpointSchema, findingSchema, nativeApiSchema, runSchema, targetSchema,
  type Attempt, type BrandProfile, type Finding, type Run, type Step, type Target,
} from '../shared/schema.ts'
import { sameComparisonScope } from '../shared/scope.ts'
import { runScope, scopeKey } from '../shared/team-history.ts'
import { boardWarning, digest, root, settings, upload, reason } from './upload.ts'
import { bundleImages, evidenceFile, png, relativeFile } from './evidence.ts'
import { analyzeRunWithVision, type VisionConfig, type VisionReferenceContext } from './vision.ts'

type Result = Report['run']['results'][number]
type RecordAttempt = Result['attempts'][number]
type Artifact = RecordAttempt['artifacts'][number]
type NativeStep = RecordAttempt['steps'][number]

export type ReporterOptions = Pick<Run, 'project' | 'browser' | 'viewport' | 'branch' | 'commit' | 'job' | 'target'> & {
  sync?: boolean
  observations?: boolean
  brandProfile?: BrandProfile
  vision?: VisionConfig
}
type LocalOptions = {
  project?: never
  sync?: false
  observations?: boolean
  target?: Target
  brandProfile?: BrandProfile
  vision?: VisionConfig
}

const MAX_VISION_BUDGET_MS = 40_000
const DEFAULT_VISION_BUDGET_MS = 20_000

function context(value?: string) {
  return value && value.length <= 1024 && !/[\x00-\x1f\x7f]/.test(value) ? value : undefined
}

function errorMessage(error: RecordAttempt['error']) {
  // The runner includes the private test.fail reason in UNEXPECTED_PASS messages.
  return error?.code === 'UNEXPECTED_PASS' ? 'Test marked test.fail passed unexpectedly' : error?.message.slice(0, 4096)
}

function boxKey(box?: Finding['box']) {
  return box ? `${box.x},${box.y},${box.width},${box.height},${box.unit ?? ''}` : ''
}

function mergeFindings(existing: readonly Finding[] | undefined, incoming: readonly Finding[]): Finding[] | undefined {
  const merged: Finding[] = existing ? [...existing] : []
  const seen = new Set(merged.map(f => `${f.category}|${f.title}|${f.screenshot ?? ''}|${boxKey(f.box)}`))
  for (const item of incoming) {
    const key = `${item.category}|${item.title}|${item.screenshot ?? ''}|${boxKey(item.box)}`
    if (seen.has(key)) continue
    seen.add(key)
    merged.push(item)
  }
  return merged.length ? merged : undefined
}

function normalizeViewport(raw: unknown): { width: number; height: number } | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const { width, height } = raw as { width?: unknown; height?: unknown }
  if (typeof width !== 'number' || typeof height !== 'number') return undefined
  if (!Number.isFinite(width) || !Number.isFinite(height)) return undefined
  const w = Math.round(width)
  const h = Math.round(height)
  return w > 0 && h > 0 ? { width: w, height: h } : undefined
}

function targetKey(target: Target) {
  return JSON.stringify([
    target.platform,
    target.engine ?? null,
    target.device ?? null,
    target.os ?? null,
    target.app ?? null,
  ])
}

function detectFlowTarget(source: Report['run'], result: Result, explicit?: Target): Target | undefined {
  const reportTargets = Array.isArray(source.targets) ? source.targets : []
  const matchedTarget = reportTargets.find(t => result.targetId && t.id === result.targetId)
  const env = result.attempts?.find(a => a.environment)?.environment
  const explicitMatches = !!explicit && (!result.platform || explicit.platform.toLowerCase() === result.platform.toLowerCase())
  // Never overwrite a result or attempt's own reported platform, engine, device, or OS with run-level options.
  const platform = context(result.platform ?? matchedTarget?.platform ?? (explicitMatches ? explicit?.platform : undefined))
  if (!platform) return undefined

  const candidate: Record<string, string | undefined> = {
    platform,
    engine: context(matchedTarget?.engine?.name ?? (explicitMatches ? explicit?.engine : undefined)),
    device: context(env?.device ?? (explicitMatches ? explicit?.device : undefined)),
    os: context(env?.os ?? (explicitMatches ? explicit?.os : undefined) ?? source.environment?.os),
    app: context(explicitMatches ? explicit?.app : undefined),
  }
  for (const key of Object.keys(candidate)) {
    if (candidate[key] === undefined) delete candidate[key]
  }
  return targetSchema.safeParse(candidate).data
}

function deriveRunTarget(
  source: Report['run'],
  flowTargets: readonly (Target | undefined)[],
  explicit?: Target,
): Target | undefined {
  const present = flowTargets.filter((t): t is Target => !!t)
  if (present.length > 0) {
    // Only set run.target when every recorded flow shares the exact same target.
    if (present.length !== flowTargets.length) return undefined
    const firstKey = targetKey(present[0])
    return present.every(t => targetKey(t) === firstKey) ? present[0] : undefined
  }
  if (explicit) return targetSchema.safeParse(explicit).data
  const reportTargets = Array.isArray(source.targets) ? source.targets : []
  if (reportTargets.length === 1) {
    const t = reportTargets[0]
    const candidate: Record<string, string | undefined> = {
      platform: context(t.platform),
      engine: context(t.engine?.name),
      os: context(source.environment?.os),
    }
    for (const key of Object.keys(candidate)) {
      if (candidate[key] === undefined) delete candidate[key]
    }
    return targetSchema.safeParse(candidate).data
  }
  return undefined
}

async function writeManifestAtomic(dir: string, run: Run) {
  const payload = JSON.stringify(runSchema.parse(run))
  const temp = `${dir}/.run-${randomUUID()}.tmp`
  try {
    await writeFile(temp, payload, { mode: 0o600, flag: 'wx' })
    await rename(temp, `${dir}/run.json`)
  } catch (error) {
    await unlink(temp).catch(() => {})
    throw error
  }
}

export async function record(report: Report, artifactsRoot: string, options: ReporterOptions,
  projectRoot: string | null = process.cwd(), saved = false, outputRoot = root, signal?: AbortSignal) {
  const source = report.run
  const id = randomUUID()
  const dir = `${outputRoot}/${id}`
  await mkdir(dir, { recursive: true, mode: 0o700 })

  const selected = source.results.filter(result => result.selected)
  const run: Run = {
    version: 1, id, startedAt: source.startedAt, durationMs: source.durationMs ?? 0,
    status: source.status === 'error' ? 'failed' : source.status,
    project: options.project, browser: options.browser, viewport: options.viewport,
    flows: [],
    sourceRunId: source.id,
    branch: context(options.branch ?? process.env.E2E_FLOW_BRANCH ?? source.vcs?.branch),
    commit: context(options.commit ?? process.env.E2E_FLOW_COMMIT ?? source.vcs?.commit),
    job: context(options.job ?? process.env.E2E_FLOW_JOB),
  }
  const images = bundleImages(dir)
  const indexes = new Map<readonly Artifact[], Map<string, Artifact | undefined>>()
  function index(assets: readonly Artifact[]) {
    let byId = indexes.get(assets)
    if (!byId) {
      byId = new Map()
      for (const asset of assets) {
        byId.set(asset.id, !byId.has(asset.id) && asset.kind === 'screenshot' ? asset : undefined)
      }
      indexes.set(assets, byId)
    }
    return byId
  }
  async function convert(result: Result, item: Pick<RecordAttempt, 'id' | 'steps' | 'status' | 'durationMs' | 'failure' | 'error' | 'expectedFailure'>, assets: readonly Artifact[]) {
    const byId = index(assets)
    const helpers = new Map<number, NativeStep>()
    for (const step of item.steps) {
      if (step.parent !== undefined && step.api === 'app.screenshot' && step.label === 'flow-checkpoint' &&
          !helpers.has(step.parent)) helpers.set(step.parent, step)
    }
    const failure = item.failure?.screenshot
    const attempt: Attempt = {
      status: item.status, durationMs: item.durationMs, steps: [],
      sourceAttemptId: item.id,
      error: errorMessage(item.error),
      screenshot: failure ? await images.screenshot(artifactsRoot, byId.get(failure)) : undefined,
    }
    if (item.expectedFailure) attempt.expectedFailure = true
    if (failure && !byId.get(failure)) console.warn('e2e-flow: failure screenshot unavailable')
    for (const entry of item.steps) {
      const stepViewport = normalizeViewport(entry.viewport)
      const step: Step = {
        name: (entry.label || entry.api || entry.kind).slice(0, 1024), status: entry.status,
        durationMs: entry.durationMs, error: errorMessage(entry.error), checkpoints: [],
        ...(stepViewport ? { viewport: stepViewport } : {}),
      }
      if (entry.index !== undefined) {
        step.native = {
          index: entry.index, parent: entry.parent, kind: entry.kind,
          api: nativeApiSchema.safeParse(entry.api).data,
        }
        if (entry.id) step.native.id = entry.id
        // e2e numbers guest sessions by launch order, not stable actor identity.
        if (entry.actor === undefined || !/^launch-\d+$/.test(entry.actor)) {
          step.native.contextHash = digest(JSON.stringify([entry.actor ?? null, entry.phase ?? null]))
        }
        const location = entry.source
        if (location?.file && location.file !== 'unknown' && relativeFile(location.file) &&
            Number.isSafeInteger(location.line) && location.line > 0 && Number.isSafeInteger(location.column) && location.column > 0) {
          step.native.site = digest(JSON.stringify([location.file, location.line, location.column]))
        }
      }
      const marker = entry.kind === 'step' && /^flow:([a-f0-9-]{36})$/.exec(entry.label)
      const owner = marker ? helpers.get(entry.index) : entry
      const attachments = (owner?.artifacts ?? []).map(id => byId.get(id)).filter((asset): asset is Artifact =>
        !!asset && (asset.producer?.kind !== 'step' || asset.producer.stepId === owner?.id))
      const matcher = entry.kind === 'assertion' && /^expect\.(?:not\.)?toHaveScreenshot$/.test(entry.api)
      // The runner can attach a diff or expected image first and numbers repeated filenames.
      const image = matcher ? attachments.find(a => a.path && (/-actual(?:-\d+)?\.png$/.test(a.path) ||
        (a.path.includes('snapshots/') && entry.error?.message.split('\n').some(line =>
          line.startsWith('actual: ') && line.endsWith(`/${a.path}`))))) : attachments[0]
      step.screenshot = await images.screenshot(artifactsRoot, image)
      if (!image && (entry.api === 'app.screenshot' || (matcher && entry.status === 'failed'))) {
        console.warn('e2e-flow: no actual screenshot attached')
      }
      if (step.screenshot) step.screenshotSource = 'actual'
      // A positive matcher keeps its passing reference beside the test, not in the attempt.
      if (!saved && projectRoot && !step.screenshot && entry.kind === 'assertion' && entry.api === 'expect.toHaveScreenshot' && entry.status === 'passed') {
        const stem = / vs ([^/\\]+)\.png$/.exec(entry.label)?.[1]
        if (stem && /^[\w.-]+$/.test(result.targetId)) {
          step.screenshot = await images.reference(projectRoot,
            `${result.file}-snapshots/${stem}-${result.targetId}-${process.platform}.png`)
          if (step.screenshot) step.screenshotSource = 'project-reference'
        }
      }
      if (marker) {
        step.name = 'Checkpoint'
        try {
          if (!projectRoot) throw new Error('Probe data unavailable')
          const path = resolve(projectRoot, `.e2e-flow/probes/${marker[1]}.json`)
          const probe = await realpath(path) === path && await evidenceFile(path)
          if (!probe) throw new Error('Probe data unavailable')
          const data = JSON.parse(probe.toString())
          const nativeMode = data.probeMode === 'native'
          const probeViewport = normalizeViewport(data.viewport)
          if (probeViewport && !step.viewport) step.viewport = probeViewport
          const missing = [
            !nativeMode && !data.brand && 'no matching brand elements',
            !nativeMode && !data.motion && 'motion probe missing',
            data.truncated && 'sample truncated',
            !step.screenshot && 'screenshot unavailable',
          ].filter(Boolean).join('; ')

          const rawFindings: Finding[] = []
          if (Array.isArray(data.findings)) {
            for (const item of data.findings) {
              const candidate = item && typeof item === 'object' && step.screenshot && !(item as { screenshot?: unknown }).screenshot
                ? { ...item, screenshot: step.screenshot }
                : item
              const parsed = findingSchema.safeParse(candidate)
              if (parsed.success) rawFindings.push(parsed.data)
            }
          }
          if (options.brandProfile && data.brand) {
            rawFindings.push(...analyzeBrandDrift(data.brand, options.brandProfile, step.screenshot))
          }
          const findings = mergeFindings(undefined, rawFindings)

          const point = checkpointSchema.parse({
            name: data.name, screenId: data.screenId, action: data.action,
            brand: data.brand ?? undefined, motion: data.motion ?? undefined,
            accessibilitySummary: accessibilitySummarySchema.safeParse(data.accessibilitySummary).data,
            ...(probeViewport ? { viewport: probeViewport } : {}),
            ...(findings ? { findings } : {}),
            screenshot: step.screenshot, error: missing || undefined,
          })
          step.name = point.name
          step.checkpoints.push(point)
        } catch {
          step.checkpoints.push({ name: step.name, screenshot: step.screenshot, error: 'Probe data unavailable' })
        }
      }
      attempt.steps.push(step)
    }
    return attempt
  }

  const flowTargets: (Target | undefined)[] = []
  for (const result of selected) {
    const attempts: Attempt[] = []
    const group = source.serialGroups.find(g => g.id === result.serialGroupId)
    if (group) {
      for (const item of group.attempts) {
        const member = item.members.find(m => m.testId === result.testId)
        if (member) attempts.push(await convert(result, member, item.artifacts))
      }
    } else {
      for (const item of result.attempts ?? []) {
        const attempt = await convert(result, item, item.artifacts)
        // A serial group's engine session cannot be attributed to one report member.
        if (options.observations === true && projectRoot && source.id && item.id) {
          try {
            const { collectObservationFindings, collectObservations } = await import('./observations.ts')
            const observations = await collectObservations(projectRoot, item.id, dir, source.id, images)
            if (observations.length) attempt.observations = attemptObservationsSchema.parse(observations)
            else if (saved) console.warn('e2e-flow: no matching optional observations')
            const obsFindings = await collectObservationFindings(projectRoot, item.id, source.id)
            if (obsFindings.length) attempt.findings = mergeFindings(attempt.findings, obsFindings)
          } catch {
            console.warn('e2e-flow: optional observations unavailable')
          }
        }
        attempts.push(attempt)
      }
    }
    const flowTarget = detectFlowTarget(source, result, options.target)
    flowTargets.push(flowTarget)
    run.flows.push({
      id: result.id, name: (result.titlePath.join(' → ') || result.file).slice(0, 1024),
      testId: result.testId, targetId: result.targetId,
      ...(flowTarget ? { target: flowTarget } : {}),
      status: result.status, attempts,
    })
  }

  const runTarget = deriveRunTarget(source, flowTargets, options.target)
  if (runTarget) run.target = runTarget
  // Never keep a web browser identity on a run whose recorded flows are all non-web.
  const hasAnyWebFlow = flowTargets.some(t => !t || t.platform.toLowerCase() === 'web')
  if (flowTargets.length > 0 && !hasAnyWebFlow) delete run.browser

  run.verdict = computeVerdict(run)
  // Always persist the deterministic bundle manifest before waiting on optional Vision AI.
  await writeManifestAtomic(dir, run)

  if (options.vision?.enabled === true) {
    const budgetMs = Math.min(options.vision.timeoutMs ?? DEFAULT_VISION_BUDGET_MS, MAX_VISION_BUDGET_MS)
    const signals: AbortSignal[] = [AbortSignal.timeout(budgetMs)]
    if (signal) signals.push(signal)
    if (options.vision.signal) signals.push(options.vision.signal)
    const visionSignal = AbortSignal.any(signals)

    try {
      const defaultRefResolver = options.vision.resolveReferenceBytes
        ?? await createLocalBaselineResolver(run, projectRoot)
      const visionConfig: VisionConfig = {
        ...options.vision,
        brandProfile: options.vision.brandProfile ?? options.brandProfile,
        referenceDir: options.vision.referenceDir ?? projectRoot ?? undefined,
        ...(defaultRefResolver ? { resolveReferenceBytes: defaultRefResolver } : {}),
        signal: visionSignal,
      }
      const { warnings } = await analyzeRunWithVision(
        run,
        hash => readFile(join(dir, `${hash}.png`)).catch(() => undefined),
        visionConfig,
      )
      for (const warning of warnings) console.warn(`e2e-flow: vision: ${warning}`)
    } catch (error) {
      console.warn(`e2e-flow: vision analysis failed: ${error instanceof Error ? error.message : 'unknown error'}`)
    }
    run.verdict = computeVerdict(run)
    await writeManifestAtomic(dir, run)
  }

  return { dir, run }
}

export function findApprovedReferenceScreenshot(
  baseline: Run,
  query: Pick<VisionReferenceContext, 'flowId' | 'captureKind' | 'captureName' | 'occurrenceIndex' | 'target'>,
): string | undefined {
  if (!query.flowId) return undefined
  // Match strictly by flow ID (and matching flow target when present); never fall back to unrelated flows.
  const matchingFlows = baseline.flows.filter(flow => {
    if (flow.id !== query.flowId) return false
    if (query.target && flow.target) {
      if (flow.target.platform.toLowerCase() !== query.target.platform.toLowerCase()) return false
      if ((flow.target.device ?? '') !== (query.target.device ?? '')) return false
    }
    return true
  })
  if (matchingFlows.length !== 1) return undefined

  const flow = matchingFlows[0]
  const attempt = [...flow.attempts].reverse().find(a => a.status === 'passed')
    ?? (flow.attempts.length === 1 ? flow.attempts[0] : undefined)
  if (!attempt) return undefined

  const occurrence = query.occurrenceIndex ?? 0
  if (query.captureKind === 'checkpoint') {
    if (!query.captureName) return undefined
    const checkpoints = attempt.steps.flatMap(step => step.checkpoints).filter(cp => cp.name === query.captureName)
    return checkpoints[occurrence]?.screenshot
  }
  if (query.captureKind === 'step') {
    if (!query.captureName || query.captureName === 'flow-checkpoint') return undefined
    const steps = attempt.steps.filter(step => step.name === query.captureName)
    const step = steps[occurrence]
    return step && step.screenshot && step.screenshotSource !== 'project-reference' ? step.screenshot : undefined
  }
  if (query.captureKind === 'observation') {
    if (!query.captureName) return undefined
    const matches = (attempt.observations ?? []).filter(obs => obs.action === query.captureName)
    return matches[occurrence]?.screenshot
  }
  if (query.captureKind === 'attempt') {
    return attempt.screenshot
  }
  return undefined
}

async function createLocalBaselineResolver(run: Run, projectRoot: string | null) {
  const storeDir = process.env.E2E_FLOW_STORE_DIR
    ? resolve(process.env.E2E_FLOW_STORE_DIR)
    : (projectRoot ? resolve(projectRoot, '.e2e-flow/store') : undefined)
  if (!storeDir) return undefined

  let baselineData: { runId: string; byScope?: Record<string, string> } | null | undefined
  const runCache = new Map<string, Run | null>()

  async function loadBaselineData() {
    if (baselineData !== undefined) return baselineData
    try {
      const raw = await readFile(join(storeDir!, 'baseline.json'), 'utf8')
      const parsed = JSON.parse(raw) as { runId?: unknown; byScope?: unknown }
      if (typeof parsed?.runId === 'string') {
        baselineData = {
          runId: parsed.runId,
          byScope: parsed.byScope && typeof parsed.byScope === 'object' ? parsed.byScope as Record<string, string> : undefined,
        }
      } else {
        baselineData = null
      }
    } catch {
      baselineData = null
    }
    return baselineData
  }

  async function loadStoredRun(id: string): Promise<Run | null> {
    if (runCache.has(id)) return runCache.get(id)!
    try {
      const raw = await readFile(join(storeDir!, 'runs', `${id}.json`), 'utf8')
      const parsed = runSchema.safeParse(JSON.parse(raw)).data ?? null
      runCache.set(id, parsed)
      return parsed
    } catch {
      runCache.set(id, null)
      return null
    }
  }

  return async (query: VisionReferenceContext) => {
    if (query.signal?.aborted) return undefined
    const data = await loadBaselineData()
    if (!data) return undefined
    const isNonWeb = !!query.target?.platform && query.target.platform.toLowerCase() !== 'web'
    const candidateScope = {
      browser: isNonWeb ? null : run.browser,
      viewport: run.viewport,
      target: query.target ?? run.target,
    }
    const key = scopeKey(runScope(candidateScope))
    let baselineRunId = data.byScope?.[key]
    if (!baselineRunId) {
      const legacy = await loadStoredRun(data.runId)
      if (legacy && sameComparisonScope(candidateScope, legacy)) baselineRunId = legacy.id
    }
    if (!baselineRunId) return undefined
    const approved = await loadStoredRun(baselineRunId)
    if (!approved || approved.project !== run.project) return undefined
    const refHash = findApprovedReferenceScreenshot(approved, query)
    if (!refHash || query.signal?.aborted) return undefined
    return await png(join(storeDir, 'assets', `${refHash}.png`)).catch(() => undefined)
  }
}

export function flowReporter(options: ReporterOptions | LocalOptions = {}): Reporter {
  return {
    name: 'e2e-flow',
    async onRunFinished({ report, artifactsRoot, projectRoot }, signal) {
      let bundle
      const local = options.project === undefined
      try {
        bundle = await record(report, artifactsRoot, local
          ? {
            project: report.run.project.id,
            observations: options.observations,
            target: options.target,
            brandProfile: options.brandProfile,
            vision: options.vision,
          }
          : options, projectRoot, false, root, signal)
      }
      catch {
        console.error('e2e-flow: recording failed; retain original report and artifacts')
        return
      }
      console.error(`e2e-flow: saved ${bundle.dir}`)
      if (local || options.sync === false) {
        const path = resolve(bundle.dir)
        if (/[\x00-\x1f\x7f]/.test(path)) {
          console.error('e2e-flow: From the dashboard, run npm run review -- --bundle /absolute/path/to/the/saved/bundle')
        } else {
          console.error(`e2e-flow: From the dashboard, run npm run review -- --bundle '${path.replaceAll("'", "'\\''")}'`)
        }
        return
      }
      const command = import.meta.url.endsWith('.js') ? 'e2e-flow retry' : 'node --import tsx extension/retry.ts'
      try {
        const { boardPending, url } = await upload(bundle.dir, await settings(), signal, bundle.run.id)
        if (url) console.error(`e2e-flow: Run: ${url}`)
        if (boardPending) console.warn(`e2e-flow: ${boardWarning(bundle.run.id, command)}`)
        else console.error(`e2e-flow: uploaded ${bundle.run.id}`)
      } catch (error) {
        console.error(`e2e-flow: sync failed (${reason(error)}); retry: ${command} ${bundle.run.id}`)
      }
    },
  }
}
