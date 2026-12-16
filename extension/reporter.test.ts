import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { link, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { Report } from 'e2e'
import { importReport } from './import.ts'
import { record } from './reporter.ts'
import { digest } from './upload.ts'

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
const hash = digest(png)
const status = 'failed'
const shot = { kind: 'screenshot', mediaType: 'image/png', redaction: 'complete', size: png.length, sha256: hash }
const step = { kind: 'app', api: 'app.screenshot', label: 'Capture', status: 'passed', durationMs: 3 }
function report(artifacts: unknown[], steps: unknown[]) {
  return { run: {
    startedAt: '2026-01-01T00:00:00Z', status, id: 'source-run', serialGroups: [],
    results: [{ id: 'result', selected: true, platform: 'web', status, titlePath: ['Save'],
      file: 'shop.ts', testId: 'shop.ts::Save', targetId: 'chromium', attempts: [{
        id: 'attempt', durationMs: 15, status, artifacts, steps, failure: { screenshot: '0' },
      }] }],
  } } as unknown as Report
}

test('native context distinguishes actors and phases without retaining actor names or test.fail reasons', async t => {
  const actor = 'synthetic-reviewer'
  const reason = 'synthetic-mark-reason'
  const error = { code: 'UNEXPECTED_PASS', message: `Unexpected pass: ${reason}` }
  const rows = [{}, { actor }, { phase: 'beforeEach' }, { actor, phase: 'afterEach' },
    { actor: 'launch-123' }, { actor: 'launch-named', error }]
  const source = report([], rows.map((fields, index) => ({
    ...step, index, kind: 'assertion', api: 'expect.toHaveText', ...fields,
  })))
  const original = source.run.results[0].attempts[0]
  const base = { ...original, failure: undefined }
  Object.assign(source.run.results[0], { attempts: [
    base,
    { ...base, id: 'expected', status: 'passed', expectedFailure: { reason }, steps: [
      { ...base.steps[0], status: 'failed', error: { code: 'MISMATCH', message: 'Expected text' } },
    ] },
    { ...base, id: 'unexpected', expectedFailure: { reason }, error },
  ] })
  const { dir, run } = await record(source, '.', { project: 'alpha' })
  t.after(() => rm(dir, { recursive: true }))
  const text = await readFile(join(dir, 'run.json'), 'utf8')
  assert(!text.includes(actor) && !text.includes(reason) && !text.includes('launch-'))
  const [unmarked, expected, unexpected] = run.flows[0].attempts
  assert(!('expectedFailure' in unmarked))
  assert.deepEqual(unmarked.steps.map(item => item.native?.contextHash), [
    digest('[null,null]'), digest('["synthetic-reviewer",null]'), digest('[null,"beforeEach"]'),
    digest('["synthetic-reviewer","afterEach"]'), undefined, digest('["launch-named",null]'),
  ])
  assert.equal(expected.expectedFailure, true)
  assert.equal(expected.status, 'passed')
  assert.equal(expected.steps[0].error, 'Expected text')
  assert.equal(unexpected.expectedFailure, true)
  assert.equal(unexpected.status, 'failed')
  assert.match(unexpected.error ?? '', /passed unexpectedly/)
})

test('distinct native paths and references share a verified blob, without trusting another file or producer', async t => {
  const base = await mkdtemp(join(tmpdir(), 'flow-native-'))
  t.after(() => rm(base, { recursive: true }))
  await writeFile(join(base, 'first.png'), png)
  await writeFile(join(base, 'second.png'), png)
  const changed = Buffer.from(png)
  changed[changed.length - 1] ^= 1
  await writeFile(join(base, 'changed.png'), changed)
  await writeFile(join(base, 'linked.png'), png)
  await link(join(base, 'linked.png'), join(base, 'hard.png'))
  await symlink('first.png', join(base, 'soft.png'))
  await writeFile(join(base, 'large.png'), Buffer.concat([png, Buffer.alloc(4_000_001 - png.length)]))
  const assets = [
    {}, { path: 'second.png' }, { path: 'changed.png' }, { sha256: digest('other') }, { size: 1 },
    { redaction: 'incomplete' }, { mediaType: 'video/webm' }, { path: 'missing.png' },
    { path: 'soft.png' }, { path: 'hard.png' }, { path: '../first.png' }, { path: join(base, 'first.png') },
    { producer: { kind: 'step', stepId: 'foreign' } }, { path: 'large.png', size: 4_000_001 },
    { kind: 'video' }, { id: 'duplicate' }, { id: 'duplicate' },
  ].map((override, index) => ({
    ...shot, path: 'first.png', id: String(index), producer: { kind: 'step', stepId: `step-${index}` }, ...override,
  }))
  const rows = assets.map(({ id }, index) => ({
    ...step, index, id: `step-${index}`, artifacts: [id],
    source: { file: ['shop.ts', 'unknown', '../other', 'C:\\shop.ts', '/root/shop.ts'][index] ?? 'unknown', line: 1, column: 1 },
  }))
  const { dir, run } = await record(report(assets, rows), base, {
    project: 'alpha', branch: 'main', commit: 'abc123', job: 'unsafe\njob',
  })
  t.after(() => rm(dir, { recursive: true }))
  assert.equal(run.sourceRunId, 'source-run')
  assert.equal(run.branch, 'main')
  assert.equal(run.commit, 'abc123')
  assert.equal(run.job, undefined)
  const flow = run.flows[0]
  assert.deepEqual([flow.id, flow.testId, flow.targetId], ['result', 'shop.ts::Save', 'chromium'])
  const attempt = flow.attempts[0]
  assert.equal(attempt.sourceAttemptId, 'attempt')
  assert.equal(attempt.status, 'failed')
  assert.equal(attempt.screenshot, hash)
  assert.equal(attempt.steps.length, rows.length)
  assert.equal(attempt.steps[0].native?.id, 'step-0')
  assert.equal(attempt.steps[0].native?.site, digest('["shop.ts",1,1]'))
  assert(attempt.steps.slice(1).every(item => item.native?.site === undefined))
  assert.deepEqual(attempt.steps.filter(item => item.screenshot).map(item => item.native?.index), [0, 1])
  assert.deepEqual((await readdir(dir)).sort(), [`${hash}.png`, 'run.json'])
  assert.deepEqual(await readFile(join(dir, `${hash}.png`)), png)
})

test('saved conversion ignores a newer project reference and keeps checkpoint evidence on its own helper', async t => {
  const base = await mkdtemp(join(tmpdir(), 'flow-checkpoint-'))
  t.after(() => rm(base, { recursive: true }))
  await writeFile(join(base, 'native.png'), png)
  await mkdir(join(base, 'shop.ts-snapshots'))
  await writeFile(join(base, `shop.ts-snapshots/screen-chromium-${process.platform}.png`), png)
  const marker = { ...step, kind: 'step', api: 'test.step', label: `flow:${randomUUID()}`, artifacts: [] }
  const source = report([{ ...shot, id: '0', path: 'native.png', producer: { kind: 'step', stepId: 'capture' } }], [
    { ...marker, index: 0 },
    { ...marker, index: 1, parent: 0, label: `flow:${randomUUID()}` },
    { ...step, index: 2, parent: 1, label: 'flow-checkpoint', id: 'capture', artifacts: ['0'] },
    { ...step, index: 3, kind: 'assertion', api: 'expect.toHaveScreenshot', label: 'test vs screen.png', artifacts: [] },
  ])
  const { dir, run } = await record(source, base, { project: 'alpha' }, base, true)
  t.after(() => rm(dir, { recursive: true }))
  const steps = run.flows[0].attempts[0].steps
  assert.deepEqual(steps.map(item => item.screenshot), [undefined, hash, hash, undefined])
  assert.equal(steps[1].checkpoints[0].error, 'Probe data unavailable')
  assert.equal(steps[1].checkpoints[0].screenshot, hash)
})

test('invalid JSON and partial reports fail before conversion without echoing report content', async t => {
  const base = await mkdtemp(join(tmpdir(), 'flow-import-'))
  t.after(() => rm(base, { recursive: true }))
  const path = join(base, 'report.json')
  await writeFile(path, 'synthetic-private-content')
  await assert.rejects(importReport(path, { project: 'alpha' }), { message: 'Invalid report JSON' })
  await writeFile(path, JSON.stringify(report([], [])))
  await assert.rejects(importReport(path, { project: 'alpha' }), /Expected an e2e 0.26.1 report-1 document/)
})
