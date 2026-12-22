import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { stageReview } from './review.ts'
import { digest } from './upload.ts'

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
const hash = digest(png)
const startedAt = '2026-12-01T00:00:00.000Z'
const id = '0198f5de-f520-7001-8000-000000000001'
const source = { file: 'tests/save.ts', line: 4, column: 6 }

function native() {
  const attempt = {
    id, index: 0, status: 'passed', startedAt, durationMs: 1, cleanup: 'complete', secondaryErrors: [],
    steps: [
      { id: 'group', index: 0, label: `flow:${id}`, kind: 'step', api: 'test.step', source,
        startedAt, durationMs: 1, status: 'passed', events: [], artifacts: [] },
      { id: 'shot', index: 1, parent: 0, label: 'flow-checkpoint', kind: 'app', api: 'app.screenshot', source,
        startedAt, durationMs: 1, status: 'passed', events: [], artifacts: ['image'] },
    ],
    artifacts: [{ id: 'image', kind: 'screenshot', mediaType: 'image/png', redaction: 'complete',
      producer: { kind: 'step', stepId: 'shot' }, path: 'shot.png', size: png.length, sha256: hash }],
  }
  const result = { id: digest('save'), selected: true, testId: 'save', titlePath: ['Save'], kind: 'test',
    declarationIndex: 0, file: source.file, source, targetId: 'chrome', platform: 'web', status: 'passed', attempts: [attempt] }
  return { schemaVersion: 'report-1', run: {
    id, specVersion: '0.1', runner: { name: 'e2e', version: '0.26.1' }, status: 'passed', exitCode: 0,
    startedAt, finishedAt: startedAt, project: { id: '@org/shop', configDigest: digest('config') },
    environment: { ci: false, trustNoticeShown: false, os: 'linux', arch: 'x64', runtime: 'node' },
    targets: [], results: [result], serialGroups: [], errors: [],
    summary: { discovered: 1, selected: 1, executed: 1, passed: 1, failed: 0, interrupted: 0, flaky: 0, skipped: 0 },
    limits: { maxAgentContextBytes: 1024, maxLedgerBytes: 1024, maxObservationBytes: 1024,
      maxEventsPerStep: 1, maxModelTokensPerCall: 1 },
    usage: { discoveredResults: 1, maxAgentContextBytes: 0, maxLedgerBytes: 0, maxObservationBytes: 0, artifactBytes: png.length,
      downloads: 0, events: 0, modelTokens: 0, maxModelCallsInStep: 0, maxActionStepsInStep: 0 },
  } }
}

test('review uses only adjacent verified images, not probes, inferred scope or the suite config', async t => {
  const base = await mkdtemp(join(tmpdir(), 'flow-review-'))
  t.after(() => rm(base, { recursive: true, force: true }))
  const input = join(base, 'custom output')
  const file = join(input, 'report.json')
  const image = join(input, 'results/shot.png')
  await mkdir(join(input, 'results'), { recursive: true })
  await mkdir(join(base, '.e2e-flow/probes'), { recursive: true })
  await writeFile(join(base, '.e2e-flow/probes', `${id}.json`), '{"name":"unrelated"}')
  await writeFile(join(base, 'e2e.config.ts'), 'throw new Error("do not run")')
  const text = JSON.stringify(native())
  await writeFile(file, text)
  await writeFile(image, png)
  const store = join(base, 'store')
  const run = await stageReview(file, false, store)
  assert.equal(run.project, '@org/shop')
  assert.equal(run.browser, undefined)
  assert.equal(run.viewport, undefined)
  const steps = run.flows[0].attempts[0].steps
  assert.equal(steps[0].checkpoints[0].error, 'Probe data unavailable')
  assert.equal(steps[1].native?.parent, 0)
  assert.equal(steps[1].screenshot, hash)
  assert.deepEqual(await readFile(join(store, `assets/${hash}.png`)), png)
  assert.equal(await readFile(file, 'utf8'), text)
  assert.deepEqual(await readFile(image), png)
  assert.deepEqual((await readdir(input)).sort(), ['report.json', 'results'])
  await rm(image)
  await symlink(join(store, `assets/${hash}.png`), image)
  const sparse = await stageReview(file, false, join(base, 'sparse'))
  assert.equal(sparse.flows[0].attempts[0].steps[1].screenshot, undefined)
  assert.equal(sparse.status, 'passed')
})

test('review explains missing, partial, incompatible and non-web inputs', async t => {
  const base = await mkdtemp(join(tmpdir(), 'flow-review-'))
  t.after(() => rm(base, { recursive: true, force: true }))
  const file = join(base, 'report.json')
  const open = () => stageReview(file, false, join(base, 'store'))
  await assert.rejects(open(), /Report not found/)
  const doc = native()
  await writeFile(file, JSON.stringify({ ...doc, run: { ...doc.run, finishedAt: undefined } }))
  await assert.rejects(open(), /completed e2e 0.26.1/)
  doc.run.runner.version = '0.26.0'
  await writeFile(file, JSON.stringify(doc))
  await assert.rejects(open(), /completed e2e 0.26.1/)
  doc.run.runner.version = '0.26.1'
  doc.run.results[0].platform = 'mobile'
  await writeFile(file, JSON.stringify(doc))
  const mobileRun = await stageReview(file, false, join(base, 'store-mobile'))
  assert.equal(mobileRun.flows.length, 1)
  assert.equal(mobileRun.flows[0].target?.platform, 'mobile')
  doc.run.results[0].selected = false
  await writeFile(file, JSON.stringify(doc))
  await assert.rejects(open(), /No selected tests/)
})

test('both local shorthand forms ignore upload settings and print a copyable command for the exact saved bundle', async t => {
  const cwd = await mkdtemp(join(tmpdir(), "flow review's "))
  t.after(() => rm(cwd, { recursive: true, force: true }))
  await symlink(resolve('node_modules'), join(cwd, 'node_modules'), 'dir')
  await writeFile(join(cwd, 'shot.png'), png)
  const { stderr } = await promisify(execFile)(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', `
    import { flowReporter } from ${JSON.stringify(new URL('./reporter.ts', import.meta.url).href)}
    for (const reporter of [flowReporter(), flowReporter({ observations: true })]) {
      await reporter.onRunFinished({ report: ${JSON.stringify(native())}, projectRoot: process.cwd(),
        artifactsRoot: process.cwd() }, AbortSignal.timeout(5000))
    }
  `], { cwd, env: { NODE_ENV: 'test', E2E_FLOW_PROJECT: 'wrong', E2E_FLOW_URL: 'https://example.invalid' } })
  assert.doesNotMatch(stderr, /sync failed|uploaded|recording failed/)
  const root = join(cwd, '.e2e-flow/bundles')
  const names = await readdir(root)
  assert.equal(names.length, 2)
  for (const name of names) {
    const dir = join(root, name)
    assert(stderr.includes(`npm run review -- --bundle '${dir.replaceAll("'", "'\\''")}'`))
    assert.deepEqual((await readdir(dir)).sort(), [`${hash}.png`, 'run.json'])
    const reviewed = await stageReview(dir, true, join(cwd, `store-${name}`))
    assert.equal(reviewed.id, name)
    assert.equal(reviewed.project, '@org/shop')
    assert.equal(reviewed.flows[0].attempts[0].steps[1].screenshot, hash)
    await writeFile(join(dir, `${hash}.png`), Buffer.alloc(png.length))
    const broken = await stageReview(dir, true, join(cwd, `broken-${name}`))
    assert.equal(broken.flows[0].attempts[0].steps[1].screenshot, undefined)
  }
})
