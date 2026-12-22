import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { Report } from 'e2e'
import { digest, root, upload } from './upload.ts'
import { record } from './reporter.ts'
import { checkpoint } from './checkpoint.ts'

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
const hash = digest(png)
const timeout = () => AbortSignal.timeout(5000)

test('reporter and retry CLI distinguish pending Board bugs from an upload failure', async t => {
  const cwd = await mkdtemp(join(tmpdir(), 'flow-reporter-'))
  t.after(() => rm(cwd, { recursive: true, force: true }))
  await symlink(resolve('node_modules'), join(cwd, 'node_modules'), 'dir')
  const ids: string[] = []
  const server = createServer(async (req, res) => {
    assert.equal(req.url, '/api/runs')
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const run = JSON.parse(Buffer.concat(chunks).toString())
    assert.equal(run.status, 'failed')
    ids.push(run.id)
    res.end(JSON.stringify({ runId: run.id, boardPending: true, error: 'private message' }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.close() })
  const address = server.address()
  assert(address && typeof address !== 'string')
  const env: NodeJS.ProcessEnv = {
    NODE_ENV: 'test',
    E2E_FLOW_URL: `http://127.0.0.1:${address.port}`,
    E2E_FLOW_UPLOAD_TOKEN: randomBytes(32).toString('hex'),
  }
  const exec = (args: string[]) => promisify(execFile)(process.execPath, ['--import', 'tsx', ...args], { cwd, env })
  const { stderr } = await exec(['--input-type=module', '-e', `
    import { flowReporter } from ${JSON.stringify(new URL('./reporter.ts', import.meta.url).href)}
    const run = { status: 'failed', startedAt: '2026-01-01T00:00:00Z', results: [], serialGroups: [] }
    await flowReporter({project:'fixture'}).onRunFinished({report:{run}}, AbortSignal.timeout(5000))
  `])
  const [id] = ids
  assert(id)
  const warning = `Run uploaded. Board bugs pending; retry: node --import tsx extension/retry.ts ${id}`
  assert(stderr.includes(warning))
  assert.doesNotMatch(stderr, /sync failed|private message/)
  await assert.rejects(exec([resolve('extension/retry.ts'), id]), { code: 1, stderr: `${warning}\n` })
  assert.deepEqual(ids, [id, id])
  assert.equal(JSON.parse(await readFile(join(cwd, root, id, 'run.json'), 'utf8')).id, id)
})

test('invalid map labels fail before capture without echoing the submitted value', async () => {
  const fixtures = {} as Parameters<typeof checkpoint>[0]
  for (const options of [
    { screenId: '/cart?token=test' }, { screenId: 'Uppercase' }, { screenId: 'x'.repeat(65) },
    { action: 'https://invalid.test' }, { action: 'Submit: customer@example.test' }, { action: 'y'.repeat(81) },
  ]) {
    await assert.rejects(checkpoint(fixtures, 'Cart', options), { message: 'Invalid checkpoint name, screenId or action' })
  }
})

test('legacy and explicitly mapped captures remain distinct in the same report', async t => {
  const base = `.e2e-flow/fixture-${randomUUID()}`
  const folder = `${base}/.e2e-flow/probes`
  await mkdir(folder, { recursive: true })
  t.after(() => rm(base, { recursive: true }))
  const steps = []
  for (const metadata of [{}, { screenId: 'cart', action: 'Save changes' }]) {
    const id = randomUUID()
    await writeFile(`${folder}/${id}.json`, JSON.stringify({ name: 'Cart', ...metadata }))
    steps.push({ index: steps.length, kind: 'step', label: `flow:${id}`, status: 'passed', durationMs: 1 })
  }
  const report = { run: {
    startedAt: new Date().toISOString(), status: 'passed', durationMs: 5, serialGroups: [],
    results: [{ selected: true, platform: 'web', id: 'cart', titlePath: ['Cart'], status: 'passed',
      attempts: [{ status: 'passed', durationMs: 5, artifacts: [], steps }] }],
  } } as unknown as Report
  const { dir, run } = await record(report, '.', { project: 'test' }, base)
  t.after(() => rm(dir, { recursive: true }))
  const points = run.flows[0].attempts[0].steps.flatMap(step => step.checkpoints)
  assert.deepEqual(points.map(p => [p.name, p.screenId, p.action]), [
    ['Cart', undefined, undefined], ['Cart', 'cart', 'Save changes'],
  ])
})

test('positive screenshot matcher reads only the project reference, never symlinks or negated matches', async t => {
  const base = `.e2e-flow/fixture-${randomUUID()}`
  const dir = `${base}/a.e2e.ts-snapshots`
  await mkdir(dir, { recursive: true })
  t.after(() => rm(base, { recursive: true }))
  const suffix = `-chromium-${process.platform}.png`
  await writeFile(`${dir}/receipt${suffix}`, png)
  await symlink(`receipt${suffix}`, `${dir}/redirect${suffix}`)
  const step = { kind: 'assertion', api: 'expect.toHaveScreenshot', status: 'passed', durationMs: 2, artifacts: [] }
  const report = { run: {
    startedAt: new Date().toISOString(), status: 'passed', durationMs: 10, serialGroups: [],
    results: [{ selected: true, platform: 'web', id: 'a', titlePath: ['A'], status: 'passed',
      targetId: 'chromium', file: 'a.e2e.ts', attempts: [{
        status: 'passed', durationMs: 10, artifacts: [], steps: [
          { ...step, label: 'screen vs receipt.png' },
          { ...step, label: 'screen vs redirect.png' },
          { ...step, label: 'screen vs receipt.png', api: 'expect.not.toHaveScreenshot' },
          { ...step, label: 'screen vs ../a.e2e.ts-snapshots/receipt.png' },
        ],
      }] }],
  } } as unknown as Report
  const result = await record(report, '.', { project: 'test' }, base)
  t.after(() => rm(result.dir, { recursive: true }))
  assert.deepEqual(result.run.flows[0].attempts[0].steps.map(s => s.screenshot), [hash, undefined, undefined, undefined])
  assert.equal(result.run.flows[0].attempts[0].steps[0].screenshotSource, 'project-reference')
})

test('failed screenshot matchers use only the actual attachment and preserve native parent indices', async t => {
  const base = await mkdtemp(join(tmpdir(), 'matcher-'))
  t.after(() => rm(base, { recursive: true }))
  const artifacts = ['expected', 'diff', 'actual-2'].map(id => ({ id, path: `receipt-${id}.png`, kind: 'screenshot' }))
  for (const image of artifacts) await writeFile(join(base, image.path), png)
  const matcher = {
    kind: 'assertion', api: 'expect.toHaveScreenshot', status: 'failed', durationMs: 1,
    label: 'screen vs receipt.png', parent: 3,
  }
  const report = { run: {
    startedAt: new Date().toISOString(), status: 'failed', serialGroups: [],
    results: [{ selected: true, platform: 'web', id: 'a', titlePath: ['A'], status: 'failed',
      attempts: [{ status: 'failed', durationMs: 5, artifacts, steps: [
        { index: 3, kind: 'step', api: 'test.step', label: 'Ordinary', status: 'failed', durationMs: 4, artifacts: [] },
        { ...matcher, index: 4, artifacts: ['diff', 'expected'] },
        { ...matcher, index: 5, artifacts: ['diff', 'expected', 'actual-2'] },
      ] }],
    }],
  } } as unknown as Report
  const { dir, run } = await record(report, base, { project: 'fixture' })
  t.after(() => rm(dir, { recursive: true }))
  const attempt = run.flows[0].attempts[0]
  assert(!attempt.observations)
  const [, missing, actual] = attempt.steps
  assert.equal(missing.screenshot, undefined)
  assert.equal(actual.screenshot, hash)
  assert.equal(actual.screenshotSource, 'actual')
  assert.deepEqual(actual.native, {
    index: 5, parent: 3, kind: 'assertion', api: 'expect.toHaveScreenshot', contextHash: digest('[null,null]'),
  })
})

test('observations require consent and exact run and attempt IDs, never a serial session', async t => {
  const base = await mkdtemp(join(tmpdir(), 'reporter-'))
  t.after(() => rm(base, { recursive: true }))
  const attempt = { id: 'attempt', status: 'passed', durationMs: 2, artifacts: [], steps: [] }
  const result = { selected: true, platform: 'web', titlePath: ['Save'], id: 'save', status: 'passed' }
  const report = { run: {
    id: 'run', startedAt: new Date().toISOString(), status: 'passed',
    serialGroups: [{ id: 'group', attempts: [{ id: 'attempt', members: [{ ...attempt, testId: 'a' }], artifacts: [] }] }],
    results: [
      { ...result, attempts: [{ ...attempt, id: 'other' }, attempt] },
      { ...result, id: 'serial', serialGroupId: 'group', testId: 'a', attempts: [] },
    ],
  } } as unknown as Report
  const folder = join(base, '.e2e-flow', 'observations', digest('run'), digest('attempt'))
  await mkdir(folder, { recursive: true })
  await writeFile(join(folder, `1-Open-${hash}.png`), png)
  await writeFile(join(folder, '2-Click-denied'), '')
  for (const observations of [undefined, true]) {
    const { dir, run } = await record(report, base, { project: 'fixture', observations }, base)
    t.after(() => rm(dir, { recursive: true }))
    const [ordinary, serial] = run.flows
    assert(!('observations' in serial.attempts[0]))
    assert(!('observations' in ordinary.attempts[0]))
    if (observations) {
      assert.deepEqual(ordinary.attempts[1].observations, [
        { action: 'Open', screenshot: hash }, { action: 'Click', error: 'Origin not approved or page changed' },
      ])
      assert.deepEqual(await readFile(join(dir, `${hash}.png`)), png)
    } else {
      assert(!('observations' in ordinary.attempts[1]))
      await assert.rejects(readFile(join(dir, `${hash}.png`)), { code: 'ENOENT' })
    }
  }
})

test('reported attempts preserve serial members, retries, order and missing evidence', async t => {
  const attempt = {
    status: 'passed', durationMs: 10, artifacts: [],
    steps: [{ index: 1, kind: 'step', label: `flow:${randomUUID()}`, status: 'passed', durationMs: 10, artifacts: [] }],
  }
  const result = { selected: true, platform: 'web', titlePath: ['Pay'], id: 'pay', status: 'flaky' }
  const report = { run: {
    startedAt: new Date().toISOString(), status: 'passed', durationMs: 30,
    serialGroups: [{ id: 'group', attempts: [{ members: [{ ...attempt, testId: 'a' }], artifacts: [] }] }],
    results: [
      { ...result, attempts: [{ ...attempt, status: 'failed', error: { message: 'no receipt' } }, attempt] },
      { ...result, id: 'receipt', serialGroupId: 'group', testId: 'a', status: 'passed', attempts: [] },
      { ...result, selected: false }, { ...result, id: 'ios-pay', platform: 'ios', attempts: [attempt] },
    ],
  } } as unknown as Report
  const { dir, run } = await record(report, '.', { project: 'test' })
  t.after(() => rm(dir, { recursive: true }))
  assert.deepEqual(run.flows.map(flow => flow.id), ['pay', 'receipt', 'ios-pay'])
  assert.equal(run.flows[0].target?.platform, 'web')
  assert.equal(run.flows[2].target?.platform, 'ios')
  assert.equal(run.target, undefined)
  assert.deepEqual(run.flows[0].attempts.map(a => a.status), ['failed', 'passed'])
  assert.equal(run.flows[0].attempts[0].error, 'no receipt')
  assert.equal(run.flows[1].attempts[0].steps[0].checkpoints[0].error, 'Probe data unavailable')
  assert.equal(run.flows[1].attempts[0].screenshot, undefined)
})

test('413 retains bundle; retry CLI uploads deduplicated bytes then JSON and never follows redirects', async t => {
  const id = randomUUID()
  const dir = `${root}/${id}`
  await mkdir(dir, { recursive: true })
  t.after(() => rm(dir, { recursive: true }))
  const data = JSON.stringify({
    version: 1, id, startedAt: new Date().toISOString(), project: 'test', status: 'passed', durationMs: 1,
    flows: [{ id: 'a', name: 'A', status: 'passed', attempts: [
      { status: 'passed', durationMs: 1, screenshot: hash, steps: [
        { name: 'B', status: 'passed', durationMs: 1, screenshot: hash, checkpoints: [] },
      ] },
    ] }],
  })
  await writeFile(`${dir}/run.json`, data)
  await writeFile(`${dir}/${hash}.png`, png)
  const token = randomBytes(32).toString('hex')
  let status = 413
  const paths: string[] = []
  const server = createServer(async (req, res) => {
    assert(req.headers.authorization === `Bearer ${token}`)
    assert.equal(req.headers['x-vercel-protection-bypass'], undefined)
    paths.push(req.url!)
    const bytes = []
    for await (const chunk of req) bytes.push(chunk)
    const manifest = req.url === '/api/runs'
    assert.deepEqual(Buffer.concat(bytes), manifest ? Buffer.from(data) : png)
    res.writeHead(status, { location: '/must-not-follow' })
    res.end(JSON.stringify(manifest ? { runId: id } : { hash }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.close() })
  const addr = server.address()
  assert(addr && typeof addr !== 'string')
  const env = { E2E_FLOW_URL: `http://127.0.0.1:${addr.port}`, E2E_FLOW_UPLOAD_TOKEN: token,
    VERCEL_AUTOMATION_BYPASS_SECRET: randomUUID() }
  await assert.rejects(upload(dir, env, timeout()), /413/)
  assert.equal(await readFile(`${dir}/run.json`, 'utf8'), data)
  status = 307
  await assert.rejects(upload(dir, env, timeout()))
  status = 200
  const { stdout, stderr } = await promisify(execFile)(process.execPath,
    ['--import', 'tsx', 'extension/retry.ts', id], { env: { ...process.env, ...env } })
  assert(!(stdout + stderr).includes(token))
  assert.match(stdout, /Uploaded/)
  assert.deepEqual(paths, [...Array(3).fill(`/api/asset?hash=${hash}`), '/api/runs'])
  await writeFile(`${dir}/${hash}.png`, 'invalid')
  await assert.rejects(upload(dir, env, timeout()), /digest mismatch/)
  await assert.rejects(upload(dir, { ...env, E2E_FLOW_URL: 'https://invalid.test' }, timeout()), /trusted host/)
  await assert.rejects(upload(dir, { ...env, E2E_FLOW_UPLOAD_TOKEN: '' }, timeout()), /token missing/)
  await assert.rejects(upload(dir, { ...env, E2E_FLOW_URL: 'http://invalid.test' }, timeout()), /HTTPS/)
})
