import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { gunzipSync } from 'node:zlib'
import type { Run } from '../../shared/schema.ts'
import type { TestRequest, TestResult } from '../../server/team/repairs/contracts.ts'
import { sandbox } from '../../server/team/repairs/sandbox.ts'
import { screenshotHashes, verify } from '../../server/team/repairs/verify.ts'
import { execute, settings, Unconfirmed } from './controller.ts'
import { jobs, service } from './service.ts'

const config = settings.parse({
  project: 'alpha', port: 18497, files: ['src/receipt.json'], token: randomUUID(), jobsPerDay: 2,
  vercel: { token: randomUUID(), teamId: 'team_test', projectId: 'prj_test' },
  policy: {
    recipe: 'receipt-v1', image: `flow-receipt@sha256:${'1'.repeat(64)}`, seconds: 120,
    browser: 'chromium', viewport: { width: 900, height: 600 },
    tests: ['Receipt%20total', 'Checkout%20summary'].map(title => ({
      testId: `receipt.e2e.ts::${title}`, targetId: 'chromium',
    })),
  },
})

function proof(variant: string) {
  const root = process.env.FLOW_PILOT_ROOT
  if (!root) throw new Error('Run the four receipt pilots and set FLOW_PILOT_ROOT first.')
  const directory = join(root, variant)
  const json = (path: string) => JSON.parse(readFileSync(join(directory, path), 'utf8'))
  const request: TestRequest = { ...json('request.json'), policy: config.policy }
  const bundle = `.e2e-flow/bundles/${json('result.json').run}`
  const run: Run = json(`${bundle}/run.json`)
  const assets: Record<string, string> = {}
  for (const hash of screenshotHashes(run)) assets[hash] = readFileSync(join(directory, bundle, `${hash}.png`)).toString('base64')
  const result: TestResult = { id: request.id, base: request.base, tree: request.source.tree, policy: config.policy, run, assets }
  return { request, result, exit: json('result.json').exit }
}

const original = proof('control').result.run
const baseline = proof('reference').result.run
const clean = proof('clean')
const check = (candidate: typeof clean, reference: Run | null = baseline) =>
  verify({ ...candidate, original, step: 6, baseline: reference })

test('actual reporter evidence: failing control, passing assertions with visual drift, and clean fix', () => {
  assert.match(original.flows[0].attempts[0].error!, /observed: text "\$42.00"/)
  assert.equal(original.flows[0].attempts.length, 2)
  assert.equal(original.flows[1].status, 'passed')
  assert.deepEqual(check(proof('drift')), { functional: 'passed', failures: 0, visual: 'changed' })
  assert.deepEqual(check(clean), { functional: 'passed', failures: 0, visual: 'passed' })
  assert.equal(check(clean, null).visual, 'incomplete')
  const changed = structuredClone(clean)
  changed.result.run.flows[0].attempts[0].steps[3].checkpoints[0].motion![0].durationMs += 1
  assert.equal(check(changed).visual, 'changed')
  const brand = structuredClone(clean)
  brand.result.run.flows[0].attempts[0].steps[3].checkpoints[0].brand!.colors.pop()
  assert.equal(check(brand).visual, 'changed')
})

test('wrong project, revision, source, policy, stale evidence, missing flows or corrupted assets are rejected', () => {
  const mutations: ((data: typeof clean) => void)[] = [
    c => { c.result.id = randomUUID() }, c => { c.result.base = '0'.repeat(40) },
    c => { c.result.tree = '1'.repeat(64) }, c => { c.request.source.files[0].text += ' ' },
    c => { c.result.run.project = 'other' }, c => { c.result.run.job = randomUUID() },
    c => { c.result.run.commit = 'f'.repeat(40) }, c => { c.result.run.startedAt = original.startedAt },
    c => { c.result.run.sourceRunId = baseline.sourceRunId }, c => { c.result.run.flows.pop() },
    c => { c.result.run.flows[0].targetId = 'other' }, c => { c.result.run.viewport!.width++ },
    c => { c.result.policy = { ...config.policy, recipe: 'unknown' } },
    c => { delete c.result.assets[Object.keys(c.result.assets)[0]] },
    c => { c.result.assets[Object.keys(c.result.assets)[0]] += 'AA' },
    c => { c.result.assets['0'.repeat(64)] = '' },
  ]
  for (const mutate of mutations) {
    const data = structuredClone(clean)
    mutate(data)
    assert.throws(() => check(data))
  }
})

test('changed operation, skipped, retry, expected failure, or missing actual observations block publication', () => {
  const mutations: ((run: Run) => void)[] = [
    r => { r.flows[1].attempts[0].steps.splice(1, 1) },
    r => { r.flows[0].attempts[0].steps[6].native!.site = 'd'.repeat(64) },
    r => { r.flows[1].attempts[0].steps[1].status = 'skipped' },
    r => { r.flows[1].attempts.push(r.flows[1].attempts[0]) },
    r => { r.flows[1].attempts[0].expectedFailure = true },
    r => { r.flows[1].attempts[0].steps[3].screenshotSource = 'project-reference' },
    r => { delete r.flows[1].attempts[0].steps[3].checkpoints[0].brand },
    r => { r.flows[1].attempts[0].steps[3].checkpoints[0].error = 'Probe data unavailable' },
    r => { r.flows[1].status = 'failed' },
  ]
  for (const mutate of mutations) {
    const candidate = structuredClone(clean)
    mutate(candidate.result.run)
    const result = check(candidate)
    assert.ok(result.functional !== 'passed' || result.visual !== 'passed')
  }
  assert.equal(verify({ ...clean, original, step: 0, baseline }).functional, 'incomplete')
})

// Exercise the actual Sandbox SDK wire format, not a replacement SDK or a live VM.
function controlled(pilot: typeof clean, fault = '') {
  const calls: string[] = []
  const { request, result, exit } = pilot
  const now = Date.now()
  const session = {
    id: 'sbx_synthetic', status: 'running', region: 'iad1', memory: 4096, vcpus: 2, timeout: 120_000,
    cwd: '/opt/flow', requestedAt: now, createdAt: now, updatedAt: now,
  }
  const sandbox = {
    ...session, name: `flow-${request.id}`, persistent: fault === 'persistent', currentSessionId: session.id,
    architecture: 'amd64', image: config.policy.image, networkPolicy: { mode: 'deny-all' },
  }
  let staged: Buffer
  const transport: typeof fetch = async (input, options) => {
    const url = new URL(String(input))
    const path = url.pathname.replace(`/v2/sandboxes/sessions/${session.id}`, '')
    calls.push(path)
    assert.equal(options?.redirect, 'error')
    assert.equal(url.searchParams.get('teamId'), 'team_test')
    assert.equal(new Headers(options?.headers).get('authorization'), `Bearer ${config.vercel.token}`)
    if (path === '/v3/sandboxes') {
      assert.deepEqual(JSON.parse(String(options?.body)), {
        projectId: config.vercel.projectId, ports: [], timeout: 120_000, resources: { vcpus: 2 },
        image: config.policy.image, architecture: 'amd64', name: sandbox.name, persistent: false,
        networkPolicy: { mode: 'deny-all' }, region: 'iad1',
      })
      if (fault === 'lost') throw new Error('Lost create response')
      return Response.json({ sandbox, session, routes: [] })
    }
    if (path === '/fs/write') {
      const bytes = gunzipSync(options!.body as Buffer)
      const size = parseInt(bytes.toString('ascii', 124, 135), 8)
      staged = bytes.subarray(512, 512 + size)
      const { id, base, project, source } = request
      assert.deepEqual(JSON.parse(staged.toString()), { id, base, project, source })
      return Response.json({})
    }
    if (path === '/cmd') {
      const cmd = JSON.parse(String(options?.body))
      assert.deepEqual(cmd, {
        command: 'node', args: ['check.mjs'], cwd: '/opt/flow', sudo: false, env: {}, timeout: 120_000, wait: true, logs: true,
      })
      const command = { id: 'cmd', name: 'node', args: cmd.args, cwd: cmd.cwd, sessionId: session.id, startedAt: now }
      const rows = [null, fault === 'exit' ? 1 - exit : exit].map(exitCode => JSON.stringify({ command: { ...command, exitCode } }))
      return new Response(rows.join('\n') + '\n', { headers: { 'content-type': 'application/x-ndjson' } })
    }
    if (path === '/fs/read') {
      const file = JSON.parse(String(options?.body)).path
      const folder = `/opt/flow/.e2e-flow/bundles/${result.run.id}`
      let bytes: Buffer
      if (file === '/opt/flow/request.json') bytes = fault === 'stage' ? Buffer.from('{}') : staged
      else if (file === '/opt/flow/result.json') bytes = Buffer.from(JSON.stringify({ exit, run: result.run.id }))
      else if (file === `${folder}/run.json`) bytes = Buffer.from(JSON.stringify(result.run))
      else {
        assert.ok(file.startsWith(`${folder}/`))
        bytes = Buffer.from(result.assets[file.slice(folder.length + 1, -4)], 'base64')
      }
      return new Response(new Uint8Array(bytes), { headers: { 'content-type': 'application/octet-stream' } })
    }
    assert.equal(path, '/stop')
    return Response.json({ session: { ...session, status: 'stopped' } })
  }
  return { transport, calls }
}

test('pinned SDK stages the exact tree, collects native results and stops on failure or success', async () => {
  for (const proofSet of [proof('control'), clean]) {
    const provider = controlled(proofSet)
    const result = await execute(config, proofSet.request, AbortSignal.timeout(5000), provider.transport)
    assert.deepEqual(result, proofSet.result)
    assert.equal(provider.calls.at(-1), '/stop')
    assert.equal(provider.calls.filter(path => path === '/cmd').length, 1)
  }
})

test('changed VM policy, staged bytes and wrong process outcome are rejected; lost create is never replayed', async () => {
  for (const fault of ['persistent', 'stage', 'exit', 'lost']) {
    const provider = controlled(clean, fault)
    await assert.rejects(execute(config, clean.request, AbortSignal.timeout(5000), provider.transport),
      fault === 'lost' ? Unconfirmed : Error)
    assert.equal(provider.calls.filter(path => path === '/v3/sandboxes').length, 1)
    if (fault !== 'lost') assert.equal(provider.calls.at(-1), '/stop')
    if (fault !== 'exit') assert.ok(!provider.calls.includes('/cmd'))
  }
})

test('loopback adapter authenticates; duplicate, cancelled, conflicting, cross-project and over-budget jobs do not execute', async t => {
  const db = new DatabaseSync(':memory:')
  const provider = controlled(clean)
  const done = Promise.withResolvers<void>()
  const server = service(config, db, (cfg, request, signal) =>
    execute(cfg, request, signal, provider.transport).finally(done.resolve))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.close(); db.close() })
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const url = `http://127.0.0.1:${address.port}`
  const signal = AbortSignal.timeout(5000)
  const adapter = sandbox({ url, token: config.token })
  const { request } = clean
  await assert.rejects(sandbox({ url, token: randomUUID() }).start(request, signal))
  await assert.rejects(adapter.start({ ...request, project: 'other' }, signal))
  assert.equal((await adapter.start(request, signal)).state, 'pending')
  await done.promise
  const job = await adapter.status(request.id, signal)
  assert.equal(job.state, 'complete')
  assert.deepEqual(job, { state: 'complete', result: clean.result })
  assert.deepEqual(await adapter.start(request, signal), job)
  await assert.rejects(adapter.start({ ...request, base: 'f'.repeat(40) }, signal))
  const tombstone = randomUUID()
  await adapter.cancel(tombstone, signal)
  assert.equal((await adapter.start({ ...request, id: tombstone }, signal)).state, 'cancelled')
  const restarted = jobs({ ...config, jobsPerDay: 1 }, db)
  assert.deepEqual(restarted.status(request.id), job)
  assert.equal(restarted.submit({ ...request, id: randomUUID() }).state, 'failed')
  assert.equal(provider.calls.filter(path => path === '/v3/sandboxes').length, 1)
})

test('cancellation during a command stops the VM, reserves one job, and cannot be replayed', async t => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  const { calls, transport } = controlled(clean)
  const running = Promise.withResolvers<void>()
  const done = Promise.withResolvers<void>()
  const run: typeof execute = (cfg, request, signal) => execute(cfg, request, signal, async (url, opts) => {
    if (!String(url).includes('/cmd?')) return transport(url, opts)
    running.resolve()
    await once(signal, 'abort')
    signal.throwIfAborted()
    throw new Error()
  }).finally(done.resolve)
  const controller = jobs(config, db, run)
  const { request } = clean
  assert.equal(controller.submit(request).state, 'pending')
  await running.promise
  assert.equal(controller.submit(request).state, 'pending')
  assert.equal(controller.submit({ ...request, id: randomUUID() }).state, 'failed')
  assert.equal(jobs(config, db, run).status(request.id).state, 'missing')
  controller.cancel(request.id)
  await done.promise
  await new Promise<void>(resolve => setImmediate(resolve))
  assert.equal(controller.status(request.id).state, 'cancelled')
  assert.equal(controller.submit(request).state, 'cancelled')
  assert.equal(calls.at(-1), '/stop')
  assert.equal(calls.filter(path => path === '/v3/sandboxes').length, 1)
})
