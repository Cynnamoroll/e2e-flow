import { randomUUID } from 'node:crypto'
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises'
import { isAbsolute, resolve, sep } from 'node:path'
import type { Reporter, Report } from 'e2e'
import { attemptObservationsSchema, checkpointSchema, nativeApiSchema, runSchema, type Run, type Attempt, type Step } from '../shared/schema.ts'
import { boardWarning, digest, root, settings, upload, reason } from './upload.ts'

type Result = Report['run']['results'][number]
type RecordAttempt = Result['attempts'][number]
type Artifact = RecordAttempt['artifacts'][number]
type Options = Pick<Run, 'project' | 'browser' | 'viewport'> & { sync?: boolean; observations?: boolean }

export async function record(report: Report, artifactsRoot: string, options: Options, projectRoot = process.cwd()) {
  const source = report.run
  const id = randomUUID()
  const dir = `${root}/${id}`
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const run: Run = {
    version: 1, id, startedAt: source.startedAt, durationMs: source.durationMs ?? 0,
    status: source.status === 'error' ? 'failed' : source.status,
    project: options.project, browser: options.browser, viewport: options.viewport, flows: [],
  }
  const stored = new Map<string, string>()
  async function picture(base: string, path?: string, reference = false) {
    if (!path || isAbsolute(path) || path.split(/[\\/]/).includes('..')) return
    try {
      const rootPath = await realpath(base)
      const expected = resolve(rootPath, path)
      const file = await realpath(expected)
      if (!file.startsWith(rootPath + sep) || (reference && file !== expected)) return
      if (stored.has(file)) return stored.get(file)
      const bytes = await readFile(file)
      if (bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') return
      const hash = digest(bytes)
      await writeFile(`${dir}/${hash}.png`, bytes, { mode: 0o600 })
      stored.set(file, hash)
      return hash
    } catch {
      if (!reference) console.warn('e2e-flow: screenshot unavailable')
      return
    }
  }
  async function convert(result: Result, item: Pick<RecordAttempt, 'steps' | 'status' | 'durationMs' | 'failure' | 'error'>, assets: readonly Artifact[]) {
    const attempt: Attempt = {
      status: item.status, durationMs: item.durationMs, steps: [],
      error: item.error?.message.slice(0, 4096),
      screenshot: await picture(artifactsRoot, assets.find(a => a.kind === 'screenshot' && a.id === item.failure?.screenshot)?.path),
    }
    for (const entry of item.steps) {
      const step: Step = {
        name: (entry.label || entry.api || entry.kind).slice(0, 1024), status: entry.status,
        durationMs: entry.durationMs, error: entry.error?.message.slice(0, 4096), checkpoints: [],
      }
      if (entry.index !== undefined) {
        step.native = {
          index: entry.index, parent: entry.parent, kind: entry.kind,
          api: nativeApiSchema.safeParse(entry.api).data,
        }
      }
      const marker = entry.kind === 'step' && /^flow:([a-f0-9-]{36})$/.exec(entry.label)
      const ids = marker ? item.steps.filter(s => s.parent === entry.index &&
        s.api === 'app.screenshot' && s.label === 'flow-checkpoint').flatMap(s => s.artifacts) : entry.artifacts
      const images = assets.filter(a => ids.includes(a.id) && a.kind === 'screenshot')
      const matcher = entry.kind === 'assertion' && /^expect\.(?:not\.)?toHaveScreenshot$/.test(entry.api)
      // The runner can attach a diff or expected image first and numbers repeated filenames.
      const image = matcher ? images.find(a => a.path && (/-actual(?:-\d+)?\.png$/.test(a.path) ||
        (a.path.includes('snapshots/') && entry.error?.message.split('\n').some(line =>
          line.startsWith('actual: ') && line.endsWith(`/${a.path}`))))) : images[0]
      step.screenshot = await picture(artifactsRoot, image?.path)
      if (step.screenshot) step.screenshotSource = 'actual'
      // A positive matcher keeps its passing reference beside the test, not in the attempt.
      if (!step.screenshot && entry.kind === 'assertion' && entry.api === 'expect.toHaveScreenshot' && entry.status === 'passed') {
        const stem = / vs ([^/\\]+)\.png$/.exec(entry.label)?.[1]
        if (stem && /^[\w.-]+$/.test(result.targetId)) {
          step.screenshot = await picture(projectRoot,
            `${result.file}-snapshots/${stem}-${result.targetId}-${process.platform}.png`, true)
          if (step.screenshot) step.screenshotSource = 'project-reference'
        }
      }
      if (marker) {
        step.name = 'Checkpoint'
        try {
          const data = JSON.parse(await readFile(resolve(projectRoot, `.e2e-flow/probes/${marker[1]}.json`), 'utf8'))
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
        if (options.observations === true && source.id && item.id) {
          try {
            const { collectObservations } = await import('./observations.ts')
            const observations = await collectObservations(projectRoot, item.id, dir, source.id)
            if (observations.length) attempt.observations = attemptObservationsSchema.parse(observations)
          } catch {
            console.warn('e2e-flow: optional observations unavailable')
          }
        }
        attempts.push(attempt)
      }
    }
    run.flows.push({
      id: result.id, name: (result.titlePath.join(' → ') || result.file).slice(0, 1024),
      status: result.status, attempts,
    })
  }
  await writeFile(`${dir}/run.json`, JSON.stringify(runSchema.parse(run)), { mode: 0o600 })
  return { dir, run }
}

export function flowReporter(options: Options): Reporter {
  return {
    name: 'e2e-flow',
    async onRunFinished({ report, artifactsRoot, projectRoot }, signal) {
      let bundle
      try { bundle = await record(report, artifactsRoot, options, projectRoot) }
      catch {
        console.error('e2e-flow: recording failed; retain original report and artifacts')
        return
      }
      console.error(`e2e-flow: saved ${bundle.dir}`)
      if (options.sync === false) return
      try {
        const { boardPending } = await upload(bundle.dir, await settings(), signal)
        if (boardPending) console.warn(`e2e-flow: ${boardWarning(bundle.run.id)}`)
        else console.error(`e2e-flow: uploaded ${bundle.run.id}`)
      } catch (error) {
        console.error(`e2e-flow: sync failed (${reason(error)}); retry: node --import tsx extension/retry.ts ${bundle.run.id}`)
      }
    },
  }
}
