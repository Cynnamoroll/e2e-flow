import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { appendFileSync, cpSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { runSchema } from '../shared/schema.ts'
import { failureValues } from '../src/failure.ts'
import { buildGraph, scopeGraph, visibleGraph } from '../src/graph.ts'
import { highlights } from './app/examples.ts'

function verify(t, change) {
  const dir = mkdtempSync(join(tmpdir(), 'verify-samples-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  for (const name of ['verify-fixture.mjs', 'fixture', 'public']) {
    cpSync(join(import.meta.dirname, name), join(dir, name), { recursive: true })
  }
  change?.(dir)
  const result = spawnSync(process.execPath, ['verify-fixture.mjs'], { cwd: dir, encoding: 'utf8' })
  assert.equal(result.status, change ? 1 : 0, result.stderr)
  assert.doesNotMatch(result.stderr, /unreviewed-content/)
  return result
}

test('accepts only the reviewed Kestrel history and complete asset inventory', t => {
  const { stdout } = verify(t)
  assert.match(stdout, /2 Kestrel runs, 118 PNGs/)
  const { runs, baselineId } = JSON.parse(readFileSync(join(import.meta.dirname, 'fixture/history.json'), 'utf8'))
  assert.deepEqual(runs.map(run => run.id), ['kestrel-248', 'kestrel-247'])
  assert.equal(baselineId, 'kestrel-247')
  for (const run of runs) {
    runSchema.parse(run)
    assert.equal(run.flows.length, 24)
    const graph = buildGraph(run, runs, baselineId)
    assert.equal(graph.nodes.length, 108)
    assert.equal(new Set(graph.nodes.map(node => node.area)).size, 9)
    assert.ok(graph.edges.length >= 140)
    assert.ok(graph.edges.reduce((count, edge) => count + edge.visits.length, 0) >= graph.edges.length)
    assert.equal(new Set(graph.entries.map(entry => entry.after)).size, 108)
  }
  assert.deepEqual(runs.map(run => run.status), ['failed', 'passed'])
  assert.ok(runs[1].flows.every(flow => flow.status === 'passed'))
  const graph = buildGraph(runs[0], runs, baselineId)
  const scoped = scopeGraph(graph, runs[0], { flow: '', flowId: '' })
  const failed = scoped.failures.map(index => graph.entries[index])
  const screens = failed.map(entry => entry.capture.screenId)
  assert.deepEqual(screens, ['releases/rollback', 'workspace/branding', 'inbox/triage-drawer',
    'issues/detail', 'incidents/active', 'docs/rfc-review'])
  assert.ok(highlights.every(item => screens.includes(item.screen)))
  assert.deepEqual([failed[3], failed[4]].map(entry => failureValues(entry.failure)), [
    { expected: 'Read-only toolbar for viewer', observed: 'Edit and Delete controls enabled' },
    { expected: '2 active SEV-1 incidents', observed: '0 active SEV-1 incidents' },
  ])
  assert.ok(failed.every(entry => entry.before && entry.after && entry.changes.includes('Visual')))
  assert.ok(failed[1].changes.includes('Brand'))
  assert.ok(failed[2].changes.includes('Motion'))
  const changed = visibleGraph(scoped, graph.entries, '', 'Changed')
  const passing = changed.nodes.filter(n => n.visits.every(v => v.status === 'passed'))
  assert.deepEqual(passing.map(n => n.id).sort(), ['incidents/status-page', 'issues/board', 'onboarding/ready', 'releases/detail'])
  assert.deepEqual(new Set(passing.flatMap(n => n.visits[0].changes)), new Set(['Visual', 'Brand', 'Motion']))
})

test('rejects a modified history before parsing', t => {
  const { stderr } = verify(t, dir => writeFileSync(join(dir, 'fixture/history.json'), 'unreviewed-content'))
  assert.match(stderr, /Public history differs/)
})

function imagePath(dir) {
  const { runs } = JSON.parse(readFileSync(join(dir, 'fixture/history.json'), 'utf8'))
  const point = runs[0].flows[0].attempts[0].steps[0].checkpoints[0]
  return join(dir, 'public/demo-assets', `${point.screenshot}.png`)
}

test('rejects altered PNG bytes', t => {
  const { stderr } = verify(t, dir => appendFileSync(imagePath(dir), 'unreviewed-content'))
  assert.match(stderr, /Invalid or altered demo screenshot/)
})

for (const path of ['fixture', 'fixture/history.json', 'public', 'public/demo-assets', 'screenshot']) {
  test(`rejects linked ${path} even when the bytes are approved`, t => {
    const { stderr } = verify(t, dir => {
      const original = path === 'screenshot' ? imagePath(dir) : join(dir, path)
      const target = join(dir, 'original')
      renameSync(original, target)
      symlinkSync(target, original)
    })
    assert.match(stderr, /linked demo fixture files|regular demo directory/)
  })
}

for (const path of ['fixture/other.json', `public/demo-assets/${'0'.repeat(64)}.png`]) {
  test(`rejects unlisted ${path}`, t => {
    const { stderr } = verify(t, dir => writeFileSync(join(dir, path), 'unreviewed-content'))
    assert.match(stderr, /unexpected or linked demo fixture files/)
  })
}

for (const path of ['fixture/history.json', 'screenshot']) {
  test(`rejects a missing ${path}`, t => {
    const { stderr } = verify(t, dir => rmSync(path === 'screenshot' ? imagePath(dir) : join(dir, path)))
    assert.match(stderr, /Missing, unexpected or linked demo fixture files/)
  })
}
