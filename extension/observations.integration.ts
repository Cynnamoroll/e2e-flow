import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import type { Report } from 'e2e'
import { collectObservations } from './observations.ts'
import { digest } from './upload.ts'

const server = createServer((req, res) => {
  const field = '<input type="password" value="synthetic" autocomplete="off">'
  res.setHeader('Content-Type', 'text/html')
  res.end(`<!doctype html><title>Example</title><main>
    ${req.url === '/password' ? field : ''}
    ${req.url === '/frame' ? '<iframe srcdoc="external"></iframe>' : ''}
    ${req.url === '/dialog' ? '<script>addEventListener("click", () => alert("unhandled"))</script>' : ''}
    <button onclick="document.querySelector('h1').textContent='Saved'">Save</button>
    <h1>Draft</h1></main>`)
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const address = server.address()
assert(address && typeof address !== 'string')
const app = `http://127.0.0.1:${address.port}`
await mkdir('.e2e-flow', { recursive: true })
const root = await mkdtemp(resolve('.e2e-flow/adapter-'))
const bundle = join(root, 'bundle')
try {
  await mkdir(bundle)
  await writeFile(join(root, 'ordinary.e2e.ts'), `
    import { test } from '@e2e-dev/web'
    import { expect } from 'e2e'
    test('Save', async ({ app, screen }) => {
      await app.open()
      await screen.getByRole('button', { name: 'Save' }).click()
      await expect(screen.getByRole('heading')).toHaveText('Saved')
    })
    test('Secure input', async ({ app }) => {
      await app.open('/password')
      await app.screenshot('native')
    })
  `)
  await writeFile(join(root, 'limits.e2e.ts'), `
    import { test } from '@e2e-dev/web'
    test('Dialog failure', async ({ app, screen }) => {
      await app.open('/dialog')
      await screen.getByRole('button').click()
    })
    test('Frame and back', async ({ app }) => {
      await app.open()
      await app.open('/frame')
      await app.back()
    })
    test('Limit', async ({ app, screen }) => {
      await app.open()
      for (let i = 0; i < 24; i++) await screen.getByRole('button').click()
    })
  `)
  const config = join(root, 'e2e.config.ts')
  await writeFile(config, `
    import { defineConfig } from 'e2e'
    import { web } from '@e2e-dev/web'
    import { observeWeb } from '../../extension/observations.ts'
    const mode = process.env.OBS_MODE
    const url = ${JSON.stringify(app)}
    const engine = observeWeb(web({ viewport: { width: 480, height: 300 } }), mode === 'off'
      ? undefined : { enabled: true, allowedOrigins: [mode === 'deny' ? 'https://example.invalid' : url] })
    export default defineConfig({
      projectId: 'observations', tests: mode === 'limits' ? 'limits.e2e.ts' : 'ordinary.e2e.ts', workers: 1,
      targets: [{ name: 'chromium', engine, app: { url } }],
    })
  `)
  async function run(mode: string) {
    await promisify(execFile)(resolve('node_modules/.bin/e2e'), ['run', '--config', config], {
      env: { PATH: process.env.PATH, HOME: process.env.HOME, PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH,
        NODE_ENV: 'test', CI: '1', E2E_TELEMETRY_DISABLED: '1', OBS_MODE: mode },
    }).catch(error => {
      if (mode !== 'limits' || error.code !== 1) throw error
    })
    const { run }: Report = JSON.parse(await readFile(join(root, '.e2e/report.json'), 'utf8'))
    if (mode === 'limits') assert.deepEqual(run.results.map(r => r.status), ['failed', 'passed', 'passed'])
    else {
      assert.equal(run.status, 'passed')
      assert.equal(run.results.length, 2)
    }
    return run
  }
  const off = await run('off')
  const first = off.results[0].attempts[0]
  assert.deepEqual(first.steps.map(step => step.api), ['app.open', 'locator.click', 'expect.toHaveText'])
  assert.deepEqual(await collectObservations(root, first.id, bundle, off.id), [])
  await assert.rejects(readdir(join(root, '.e2e-flow/observations')), { code: 'ENOENT' })
  console.log('Default off: ordinary web tests passed, no observation spool')

  const on = await run('on')
  const [save, secure] = on.results.map(result => result.attempts[0])
  assert.deepEqual(save.steps.map(step => step.api), first.steps.map(step => step.api))
  const rows = await collectObservations(root, save.id, bundle, on.id)
  assert.deepEqual(rows.map(row => row.action), ['Open', 'Click'])
  for (const row of rows) {
    assert(row.screenshot)
    const bytes = await readFile(join(bundle, `${row.screenshot}.png`))
    assert.equal(digest(bytes), row.screenshot)
    assert.equal(bytes.readUInt32BE(16), 480)
    assert.equal(bytes.readUInt32BE(20), 300)
  }
  assert.notEqual(rows[0].screenshot, rows[1].screenshot)
  assert.deepEqual(await collectObservations(root, save.id, bundle, off.id), [])
  assert.deepEqual(await collectObservations(root, first.id, bundle, on.id), [])
  const native = secure.artifacts.find(asset => asset.kind === 'screenshot')
  assert(native?.sha256)
  assert.deepEqual(await collectObservations(root, secure.id, bundle, on.id), [{ action: 'Open', screenshot: native.sha256 }])
  console.log('Enabled: Open and Click are distinct; exact run and attempt isolation; secure image matches native screenshot')

  const denied = await run('deny')
  const refused = await collectObservations(root, denied.results[0].attempts[0].id, bundle, denied.id)
  assert.deepEqual(refused.map(row => row.action), ['Open', 'Click'])
  assert(refused.every(row => !row.screenshot && row.error === 'Origin not approved or page changed'))
  console.log('Origin denied: native tests passed, no observed images')

  const limits = await run('limits')
  const [dialog, frame, limit] = limits.results.map(result => result.attempts[0])
  assert.match(dialog.error?.message ?? '', /unhandled alert/)
  const framed = await collectObservations(root, frame.id, bundle, limits.id)
  assert.deepEqual(framed.map(row => row.action), ['Open', 'Open', 'Back'])
  assert(framed[0].screenshot && !framed[1].screenshot && framed[1].error && framed[2].screenshot)
  const capped = await collectObservations(root, limit.id, bundle, limits.id)
  assert.equal(capped.length, 24)
  assert(capped.slice(0, 23).every(row => row.screenshot))
  assert.deepEqual(capped[23], { action: 'Capture limit', error: 'Additional observations omitted' })
  console.log('Preserved native dialog failure; excluded unapproved frame; captured Back; marked capture limit')
} finally {
  server.close()
  await rm(root, { recursive: true, force: true })
}
