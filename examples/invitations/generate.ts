import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { copyFile, mkdir, mkdtemp, readFile, readdir, symlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { digest, hashes, root } from '../../extension/upload.ts'
import { runSchema, type Run } from '../../shared/schema.ts'
import { buildGraph } from '../../src/graph.ts'

const repo = resolve(import.meta.dirname, '../..')
const scratch = await mkdtemp(join(tmpdir(), 'invitations-'))
const modules = join(repo, 'node_modules')
const output = join(scratch, 'candidate')
const assets = join(output, 'public/demo-assets')
console.log(`Isolated capture: ${scratch}`)
await symlink(modules, join(scratch, 'node_modules'), 'junction')
await writeFile(join(scratch, 'package.json'), '{"private":true,"type":"module"}')
for (const file of [
  'examples/invitations/e2e.config.ts', 'examples/invitations/viewer.e2e.ts',
  'extension/checkpoint.ts', 'extension/reporter.ts', 'extension/upload.ts', 'extension/evidence.ts',
  'shared/schema.ts', 'shared/upload-signature.ts',
]) {
  await mkdir(dirname(join(scratch, file)), { recursive: true })
  await copyFile(join(repo, file), join(scratch, file))
}

const workspace = await readFile(join(import.meta.dirname, 'workspace.html'))
const font = await readFile(join(modules, '@fontsource-variable/inter/files/inter-latin-wght-normal.woff2'))
const server = createServer((req, res) => {
  if (req.url === '/inter.woff2') return res.writeHead(200, { 'Content-Type': 'font/woff2' }).end(font)
  if (req.url !== '/baseline' && req.url !== '/regression') return res.writeHead(404).end()
  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; font-src 'self'",
  }).end(workspace)
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
try {
  const address = server.address()
  assert(address && typeof address !== 'string')
  const origin = `http://127.0.0.1:${address.port}`
  for (const variant of ['baseline', 'regression']) {
    const child = spawn(process.execPath, [
      join(modules, 'e2e/dist/cli/bin.js'), 'run', '--config', 'examples/invitations/e2e.config.ts',
    ], {
      cwd: scratch, stdio: 'inherit',
      env: {
        PATH: process.env.PATH, HOME: scratch, TMPDIR: scratch, LANG: 'C.UTF-8',
        E2E_TELEMETRY_DISABLED: '1', E2E_UPDATE_CHECK_DISABLED: '1',
        PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH ?? join(process.env.HOME!, '.cache/ms-playwright'),
        PLAYWRIGHT_DOWNLOAD_HOST: `${origin}/offline`,
        INVITATION_APP: `${origin}/${variant}`,
      },
    })
    const [code] = await once(child, 'close')
    assert.equal(code, variant === 'baseline' ? 0 : 1)
  }
} finally {
  server.close()
}

const bundles = join(scratch, root)
const runs: Run[] = []
for (const id of await readdir(bundles)) {
  const bytes = await readFile(join(bundles, id, 'run.json'))
  assert(!/https?:\/\/|\/(?:home|Users|tmp)\/|@|Bearer\s|PRIVATE KEY/i.test(bytes.toString()))
  const run = runSchema.parse(JSON.parse(bytes.toString()))
  assert.equal(run.id, id)
  assert.equal(run.project, 'Team Workspace')
  assert.equal(run.browser, 'chromium')
  assert.deepEqual(run.viewport, { width: 900, height: 600 })
  assert.deepEqual(run.flows.map(f => f.name), ['Viewer invitation', 'Decline invitation'])
  const failed = run.status === 'failed'
  assert.deepEqual(run.flows.map(f => f.attempts.map(a => a.status)),
    [failed ? ['failed', 'failed'] : ['passed'], ['passed']])
  for (const [i, flow] of run.flows.entries()) {
    for (const attempt of flow.attempts) {
      const points = attempt.steps.flatMap(s => s.checkpoints)
      assert.deepEqual(points.map(p => p.screenId), ['members', 'invite', 'invitation', i ? 'declined' : 'access'])
      assert(points.every(p => !!p.screenshot && !p.error))
      if (i === 0) {
        assert.equal(points[3].motion?.[0].durationMs, failed ? 540 : 220)
        if (failed) {
          assert.match(attempt.error!, /expected: text "View only"\nobserved: text "Can edit"/)
          assert.equal(attempt.screenshot, points[3].screenshot)
        }
      }
    }
  }
  runs.push(run)
}
assert.equal(runs.length, 2)
runs.sort((a, b) => a.status.localeCompare(b.status))
const [failed, passed] = runs
assert.deepEqual(runs.map(r => r.status), ['failed', 'passed'])
const graph = buildGraph(failed, runs, passed.id)
assert.equal(graph.nodes.length, 5)
assert.equal(graph.edges.length, 4)
const access = graph.nodes.find(n => n.id === 'access')!.visits[0]
assert(access.failure)
assert.deepEqual(access.changes, ['Visual', 'Motion', 'Brand'])
assert(graph.nodes.filter(n => n.id !== 'access').every(n => n.visits.every(v => !v.changes.length)))

await mkdir(join(output, 'fixture'), { recursive: true })
await mkdir(assets, { recursive: true })
for (const run of runs) {
  for (const hash of hashes(run)) {
    const bytes = await readFile(join(bundles, run.id, `${hash}.png`))
    assert.equal(digest(bytes), hash)
    await writeFile(join(assets, `${hash}.png`), bytes)
  }
  console.log(run.status, run.id, digest(JSON.stringify(run)))
}
const history = JSON.stringify({ runs, baselineId: passed.id })
await writeFile(join(output, 'fixture/invitations.json'), history)
console.log(`Candidate for manual review: ${output}\nSHA-256 ${digest(history)}\n${access.href}`)
