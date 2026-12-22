import { access, mkdir, mkdtemp, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { computeVerdict } from '../shared/analyze.ts'
import { runSchema, type Run } from '../shared/schema.ts'
import { startLocal } from '../server/start.mjs'
import { evidenceFile, png } from './evidence.ts'
import { parseReport } from './import.ts'
import { record } from './reporter.ts'
import { digest, hashes } from './upload.ts'

const usage = `From the installed dashboard, run:
  npm run review -- /absolute/path/to/.e2e/report.json
  npm run review -- --bundle /absolute/path/to/.e2e-flow/bundles/RUN_ID`

class ReviewError extends Error {}

async function readInput(file: string, label: string) {
  try {
    if (await realpath(file) === file) {
      const bytes = await evidenceFile(file, 64 * 1024 * 1024)
      if (bytes) return bytes.toString('utf8')
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new ReviewError(`${label} not found. Check the path and the original output directory.`)
    }
  }
  throw new ReviewError(`Use a readable ${label} file up to 64 MiB, without symbolic or hard links.`)
}

async function stageBundle(dir: string, store: string) {
  const text = await readInput(join(dir, 'run.json'), 'Bundle manifest')
  let run: Run
  try { run = runSchema.parse(JSON.parse(text)) }
  catch { throw new ReviewError('Invalid bundle. Use the directory containing the original e2e-flow run.json.') }
  const assets = join(store, 'assets')
  await mkdir(assets, { mode: 0o700 })
  const missing = new Set<string>()
  for (const hash of hashes(run)) {
    const name = `${hash}.png`
    const bytes = await png(join(dir, name)).catch(() => undefined)
    if (!bytes || digest(bytes) !== hash) missing.add(hash)
    else await writeFile(join(assets, name), bytes, { flag: 'wx', mode: 0o600 })
  }
  if (missing.size) {
    console.warn('Some bundle screenshots were missing or failed integrity checks. Showing the remaining evidence.')
    for (const flow of run.flows) for (const attempt of flow.attempts) {
      if (attempt.screenshot && missing.has(attempt.screenshot)) delete attempt.screenshot
      for (const item of attempt.observations ?? []) {
        if (item.screenshot && missing.has(item.screenshot)) {
          delete item.screenshot
          item.error = 'Screenshot unavailable'
        }
      }
      for (const step of attempt.steps) {
        if (step.screenshot && missing.has(step.screenshot)) {
          delete step.screenshot
          delete step.screenshotSource
        }
        for (const point of step.checkpoints) {
          if (point.screenshot && missing.has(point.screenshot)) delete point.screenshot
        }
      }
    }
  }
  return run
}

async function stageReport(file: string, store: string) {
  const text = await readInput(file, 'Report')
  const report = await parseReport(text).catch(() => {
    throw new ReviewError('Expected a completed e2e 0.26.1 report-1 JSON file. Check the version and restore the full report.')
  })
  // A saved report has no trustworthy link to the current checkout's probes or snapshots.
  const { dir, run } = await record(report, join(dirname(file), 'results'), { project: report.run.project.id }, null, true, store)
  await rename(join(dir, 'run.json'), join(store, 'runs', `${run.id}.json`))
  await rename(dir, join(store, 'assets'))
  return run
}

export async function stageReview(path: string, bundle: boolean, store: string) {
  await mkdir(join(store, 'runs'), { recursive: true, mode: 0o700 })
  const run = bundle ? await stageBundle(resolve(path), store) : await stageReport(resolve(path), store)
  if (!run.flows.length) throw new ReviewError('No selected tests in this saved result.')
  if (bundle) {
    await writeFile(join(store, 'runs', `${run.id}.json`), JSON.stringify(runSchema.parse(run)), { mode: 0o600, flag: 'wx' })
  }
  return run
}

async function main(args: string[]) {
  const bundle = args[0] === '--bundle'
  const path = args[bundle ? 1 : 0]
  if (args.length !== (bundle ? 2 : 1) || !path || path.startsWith('-')) throw new ReviewError(usage)
  const cache = join(homedir(), '.cache', 'e2e-flow')
  await mkdir(cache, { recursive: true, mode: 0o700 })
  const scratch = await mkdtemp(join(cache, 'review-'))
  const store = join(scratch, 'store')
  // Next normally merges .env.local into the launch environment. Neither source
  // should select the owner's store, board, upload credentials or CI metadata.
  process.env = {
    NODE_ENV: 'production', HOME: scratch, NEXT_TELEMETRY_DISABLED: '1', __NEXT_PROCESSED_ENV: 'true',
    NEXT_MANUAL_SIG_HANDLE: '1', E2E_FLOW_STORE_DIR: store, E2E_FLOW_BOARD_DIR: join(scratch, 'board'),
  }
  try {
    const run = await stageReview(path, bundle, store)
    if (!hashes(run).size) console.warn('No screenshots available. Review the recorded steps and results instead.')
    await access('.next/BUILD_ID').catch(() => {
      throw new ReviewError('Build the dashboard once with npm run build, then run the review command again.')
    })
    const app = await startLocal({ port: 0 })
    const verdict = run.verdict ?? computeVerdict(run)
    const platform = run.target?.platform
      ? `${run.target.platform}${run.target.device ? ` · ${run.target.device}` : ''}`
      : (run.browser ?? 'web')
    const findingCount = (run.findings?.length ?? 0) + run.flows.reduce((sum, flow) =>
      sum + flow.attempts.reduce((aSum, attempt) =>
        aSum + (attempt.findings?.length ?? 0) + attempt.steps.reduce((sSum, step) =>
          sSum + (step.findings?.length ?? 0) + step.checkpoints.reduce((cSum, cp) =>
            cSum + (cp.findings?.length ?? 0), 0), 0), 0), 0)
    const findingsText = findingCount ? `, ${findingCount} finding${findingCount === 1 ? '' : 's'}` : ''
    console.log(`Saved result from ${run.startedAt} (${run.status}, ${platform}, verdict: ${verdict}${findingsText}). Press Ctrl+C to discard this temporary review.`)
    console.log(`${app.origin}/#map?run=${encodeURIComponent(run.id)}`)
    await new Promise<void>(stop => {
      process.once('SIGINT', stop)
      process.once('SIGTERM', stop)
    })
    await app.close()
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}

if (import.meta.main) {
  main(process.argv.slice(2)).catch(error => {
    console.error(error instanceof ReviewError ? error.message : 'Could not open this review. Check the dashboard build, disk space and file permissions.')
    process.exitCode = 1
  })
}
