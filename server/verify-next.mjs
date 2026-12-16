import assert from 'node:assert/strict'
import { generateKeyPairSync, randomBytes } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { unzipSync } from 'fflate'
import { digest, upload } from '../extension/upload.ts'
import { startLocal } from './start.mjs'

process.env.NEXT_TELEMETRY_DISABLED = '1'
const pages = JSON.parse(await readFile('.next/server/pages-manifest.json', 'utf8'))
const routes = ['/api/asset', '/api/baseline', '/api/board', '/api/export',
  '/api/p/[project]/[...path]', '/api/runs', '/api/session']
assert.deepEqual(Object.keys(pages).filter(path => path.startsWith('/api/')).sort(), routes)

const root = await mkdtemp(join(tmpdir(), 'next-flow-'))
let server
try {
  process.env.E2E_FLOW_STORE_DIR = join(root, 'store')
  process.env.E2E_FLOW_BOARD_DIR = join(root, 'board')
  process.env.BOARD_MEMBERS = 'fixture'
  process.env.E2E_FLOW_UPLOAD_TOKEN = randomBytes(32).toString('hex')
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  process.env.E2E_FLOW_UPLOAD_PUBLIC_KEY = publicKey.export({ type: 'spki', format: 'der' }).toString('base64')
  const key = join(root, 'temporary.pem')
  await writeFile(key, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 })
  server = await startLocal({ port: 0, dev: false })
  const { origin } = server
  const get = async (path, options = {}) => {
    const response = await fetch(origin + path, { ...options, redirect: 'error', signal: AbortSignal.timeout(15000) })
    if (path.startsWith('/api/')) assert.match(response.headers.get('cache-control') ?? '', /no-store/)
    return response
  }
  const post = (path, data) => get(path, {
    method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(data),
  })
  assert.equal((await get('/')).status, 200)
  assert.equal((await fetch(`${origin}/api/p/alpha`, { redirect: 'error', signal: AbortSignal.timeout(15000) })).status, 404)
  for (const path of ['/api/session', '/api/p/alpha/runs', '/api/p/alpha/board', '/api/p/alpha/asset']) {
    assert.equal((await get(path)).status, 404)
    assert.equal((await post(path, {})).status, 404)
  }
  console.log('PASS: team session and project routes unavailable in legacy mode')
  for (const name of ['forwarded', 'x-forwarded-proto', 'x-forwarded-for', 'x-forwarded-host', 'x-real-ip']) {
    assert.equal((await get('/api/runs', { headers: { [name]: 'localhost' } })).status, 403)
  }
  assert.equal((await get('/', { headers: { forwarded: 'for=localhost' } })).status, 403)
  assert.equal((await get('/api/runs', { headers: { origin: 'https://invalid.test' } })).status, 403)
  assert.deepEqual(await (await get('/api/runs')).json(), { runs: [], baselineId: null })
  assert.equal((await post('/api/runs', {})).status, 401)
  assert.equal((await post('/api/asset', {})).status, 401)
  assert.equal((await get('/api/baseline', { method: 'POST' })).status, 403)
  console.log('PASS: production UI, loopback gate, same-origin checks, upload authorization')

  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
  const hash = digest(png)
  const result = { durationMs: 25, status: 'passed' }
  const run = {
    version: 1, id: 'synthetic-approval', project: 'Synthetic shop', startedAt: '2026-01-01T00:00:00Z', ...result,
    browser: 'chromium', viewport: { width: 900, height: 600 },
    flows: [{ id: 'checkout', name: 'Checkout', status: 'passed', attempts: [{
      ...result, steps: [{ ...result, name: 'Confirm', checkpoints: [{
        name: 'Résumé', screenId: 'receipt', action: 'Confirm', screenshot: hash,
      }] }],
    }] }],
  }
  const bundle = join(root, 'bundle')
  await mkdir(bundle)
  await writeFile(join(bundle, 'run.json'), JSON.stringify(run, null, 2))
  await writeFile(join(bundle, `${hash}.png`), png)
  const runner = {
    E2E_FLOW_URL: origin, E2E_FLOW_TRUSTED_HOST: new URL(origin).host, E2E_FLOW_UPLOAD_PRIVATE_KEY_FILE: key,
  }
  await upload(bundle, runner, AbortSignal.timeout(15000))
  await upload(bundle, runner, AbortSignal.timeout(15000))
  assert.deepEqual(await (await get('/api/runs')).json(), { runs: [run], baselineId: null })
  assert.deepEqual(Buffer.from(await (await get(`/api/asset?hash=${hash}`)).arrayBuffer()), png)
  assert.equal((await post('/api/baseline', { runId: run.id })).status, 200)
  assert.deepEqual(await (await get('/api/runs')).json(), { runs: [run], baselineId: run.id })
  const response = await get('/api/export')
  assert.equal(response.headers.get('content-type'), 'application/zip')
  const zip = unzipSync(new Uint8Array(await response.arrayBuffer()))
  assert.deepEqual(JSON.parse(Buffer.from(zip[`runs/${run.id}.json`]).toString()), run)
  assert.deepEqual(JSON.parse(Buffer.from(zip['baseline.json']).toString()), { runId: run.id })
  assert.deepEqual(Buffer.from(zip[`assets/${hash}.png`]), png)
  console.log('PASS: Ed25519 PNG/JSON, idempotent retry, approval and ZIP contents')

  const board = await (await get('/api/board')).json()
  assert.equal(board.source, 'Local')
  assert.deepEqual(board.cards, [])
  const saved = await post('/api/board', {
    title: 'Synthetic task', description: 'Verify routing', kind: 'Task', status: 'To do', assignee: 'fixture',
  })
  assert.equal(saved.status, 200)
  assert.equal((await (await get('/api/board')).json()).cards[0].title, 'Synthetic task')
  console.log('PASS: isolated local Board GET and JSON POST')
} finally {
  await server?.close()
  await rm(root, { recursive: true, force: true })
}
