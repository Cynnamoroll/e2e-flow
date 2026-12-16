import { randomUUID } from 'node:crypto'
import { mkdir, realpath, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import type { Reporter, Report } from 'e2e'
import { attemptObservationsSchema, checkpointSchema, nativeApiSchema, runIdSchema, runSchema, type Run, type Attempt, type Step } from '../shared/schema.ts'
import { boardWarning, digest, root, settings, upload, uploadGuided, reason } from './upload.ts'
import { bundleImages, evidenceFile, relativeFile } from './evidence.ts'
import { createGuidedRunId, parseTeamUrl, validateBrowser, validateViewport, writeBundleBinding, type TeamTarget } from './connection.ts'

type Result = Report['run']['results'][number]
type RecordAttempt = Result['attempts'][number]
type Artifact = RecordAttempt['artifacts'][number]
type NativeStep = RecordAttempt['steps'][number]
export type ReporterOptions = Pick<Run, 'project' | 'browser' | 'viewport' | 'branch' | 'commit' | 'job'> &
  { team?: never; sync?: boolean; observations?: boolean }
export type GuidedTeamOptions = Pick<Run, 'branch' | 'commit' | 'job'> & {
  team: string
  browser: string
  viewport: { width: number; height: number }
  project?: never
  sync?: boolean
  observations?: boolean
}
type LocalOptions = { project?: never; team?: never; sync?: false; observations?: boolean }

function context(value?: string) {
  return value && value.length <= 1024 && !/[\x00-\x1f\x7f]/.test(value) ? value : undefined
}

function errorMessage(error: RecordAttempt['error']) {
  // The runner includes the private test.fail reason in UNEXPECTED_PASS messages.
  return error?.code === 'UNEXPECTED_PASS' ? 'Test marked test.fail passed unexpectedly' : error?.message.slice(0, 4096)
}

export async function record(report: Report, artifactsRoot: string, options: ReporterOptions,
  projectRoot: string | null = process.cwd(), saved = false, outputRoot = root, runId: string = randomUUID()) {
  const source = report.run
  const id = runIdSchema.parse(runId)
  const dir = `${outputRoot}/${id}`
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const run: Run = {
    version: 1, id, startedAt: source.startedAt, durationMs: source.durationMs ?? 0,
    status: source.status === 'error' ? 'failed' : source.status,
    project: options.project, browser: options.browser, viewport: options.viewport, flows: [],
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
      const step: Step = {
        name: (entry.label || entry.api || entry.kind).slice(0, 1024), status: entry.status,
        durationMs: entry.durationMs, error: errorMessage(entry.error), checkpoints: [],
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
          const missing = [
            !data.brand && 'no matching brand elements', !data.motion && 'motion probe missing',
            data.truncated && 'sample truncated', !step.screenshot && 'screenshot unavailable',
          ].filter(Boolean).join('; ')
          const point = checkpointSchema.parse({
            name: data.name, screenId: data.screenId, action: data.action,
            brand: data.brand ?? undefined, motion: data.motion ?? undefined,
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
  for (const result of source.results) {
    if (!result.selected || result.platform !== 'web') continue
    const attempts: Attempt[] = []
    const group = source.serialGroups.find(g => g.id === result.serialGroupId)
    if (group) {
      for (const item of group.attempts) {
        const member = item.members.find(m => m.testId === result.testId)
        if (member) attempts.push(await convert(result, member, item.artifacts))
      }
    } else {
      for (const item of result.attempts) {
        const attempt = await convert(result, item, item.artifacts)
        // A serial group's engine session cannot be attributed to one report member.
        if (options.observations === true && projectRoot && source.id && item.id) {
          try {
            const { collectObservations } = await import('./observations.ts')
            const observations = await collectObservations(projectRoot, item.id, dir, source.id, images)
            if (observations.length) attempt.observations = attemptObservationsSchema.parse(observations)
            else if (saved) console.warn('e2e-flow: no matching optional observations')
          } catch {
            console.warn('e2e-flow: optional observations unavailable')
          }
        }
        attempts.push(attempt)
      }
    }
    run.flows.push({
      id: result.id, name: (result.titlePath.join(' → ') || result.file).slice(0, 1024),
      testId: result.testId, targetId: result.targetId,
      status: result.status, attempts,
    })
  }
  const manifestBytes = Buffer.from(JSON.stringify(runSchema.parse(run)))
  await writeFile(`${dir}/run.json`, manifestBytes, { mode: 0o600 })
  return { dir, run, manifestBytes }
}

export function flowReporter(options: ReporterOptions | GuidedTeamOptions | LocalOptions = {}): Reporter {
  let guidedTarget: TeamTarget | undefined
  let guidedBrowser: string | undefined
  let guidedViewport: { width: number; height: number } | undefined
  let guidedRecordBase: Pick<ReporterOptions, 'observations' | 'branch' | 'commit' | 'job'> | undefined
  if (options.team !== undefined) {
    if ((options as { project?: unknown }).project !== undefined) {
      throw new Error('e2e-flow: do not specify both team and project in flowReporter()')
    }
    guidedTarget = parseTeamUrl(options.team)
    guidedBrowser = validateBrowser(options.browser)
    guidedViewport = validateViewport(options.viewport)
    guidedRecordBase = {
      observations: options.observations,
      branch: options.branch,
      commit: options.commit,
      job: options.job,
    }
  }
  return {
    name: 'e2e-flow',
    async onRunFinished({ report, artifactsRoot, projectRoot }, signal) {
      let bundle
      const guided = guidedTarget !== undefined
      const local = !guided && options.project === undefined
      const recordOptions: ReporterOptions = guidedTarget
        ? {
            project: guidedTarget.project,
            browser: guidedBrowser,
            viewport: guidedViewport,
            ...guidedRecordBase,
          }
        : options.project === undefined
          ? { project: report.run.project.id, observations: options.observations }
          : options
      try {
        bundle = await record(
          report,
          artifactsRoot,
          recordOptions,
          projectRoot,
          false,
          root,
          guided ? createGuidedRunId() : undefined,
        )
      }
      catch {
        console.error('e2e-flow: recording failed; retain original report and artifacts')
        return
      }
      console.error(`e2e-flow: saved ${bundle.dir}`)
      if (guided) {
        try {
          await writeBundleBinding(bundle.dir, bundle.run.id, bundle.manifestBytes, guidedTarget!)
        } catch (error) {
          console.error(`e2e-flow: sync failed (${reason(error)}); bundle retained without binding`)
          return
        }
      }
      if (local || options.sync === false) {
        const path = resolve(bundle.dir)
        if (/[\x00-\x1f\x7f]/.test(path)) {
          console.error('e2e-flow: From the dashboard, run npm run review -- --bundle /absolute/path/to/the/saved/bundle')
        } else {
          console.error(`e2e-flow: From the dashboard, run npm run review -- --bundle '${path.replaceAll("'", "'\\''")}'`)
        }
        return
      }
      const command = import.meta.url.endsWith('.js')
        ? (guided ? 'npx --no-install e2e-flow retry' : 'e2e-flow retry')
        : 'node --import tsx extension/retry.ts'
      try {
        const { boardPending, url, receiptError } = guided
          ? await uploadGuided(bundle.dir, projectRoot ?? process.cwd(), signal, bundle.run.id, guidedTarget)
          : await upload(bundle.dir, await settings(), signal, bundle.run.id)
        if (url) console.error(`e2e-flow: Run: ${url}`)
        if (boardPending) console.warn(`e2e-flow: ${boardWarning(bundle.run.id, command)}`)
        else console.error(`e2e-flow: uploaded ${bundle.run.id}`)
        if (receiptError) console.error(`e2e-flow: receipt storage error (${receiptError})`)
      } catch (error) {
        console.error(`e2e-flow: sync failed (${reason(error)}); retry: ${command} ${bundle.run.id}`)
      }
    },
  }
}
