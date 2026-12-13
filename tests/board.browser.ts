import { strict as assert } from 'node:assert'
import { cp, mkdtemp, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { chromium } from 'playwright'
import { createServer } from 'vite'

test('Board UI edits persist across sessions and reject a stale editor', async t => {
  // Isolate both Vite and the SDK's working-directory SQLite database from developer data.
  const root = process.cwd()
  const dir = await mkdtemp(join(tmpdir(), 'flow-board-browser-'))
  t.after(async () => {
    process.chdir(root)
    await rm(dir, { recursive: true, force: true })
  })
  for (const path of ['index.html', 'package.json', 'vite.config.ts', 'src', 'shared', 'api', 'server']) {
    await cp(join(root, path), join(dir, path), { recursive: true })
  }
  await symlink(join(root, 'node_modules'), join(dir, 'node_modules'), 'dir')
  process.chdir(dir)
  process.env.VERCEL = '0'
  process.env.BOARD_MEMBERS = 'alex,sam'
  process.env.E2E_FLOW_UPLOAD_TOKEN = crypto.randomUUID()
  process.env.E2E_FLOW_STORE_DIR = join(dir, '.e2e-flow/store')
  const server = await createServer({
    cacheDir: join(dir, 'cache/node_modules/.vite'),
    server: { port: 0, open: false, fs: { allow: [dir, join(root, 'node_modules')] } },
  })
  t.after(() => server.close())
  await server.listen()
  const url = `${server.resolvedUrls!.local[0]}#board`
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH })
  t.after(() => browser.close())
  const page = await browser.newPage()
  const second = await browser.newPage({ viewport: { width: 390, height: 844 } })
  for (const tab of [page, second]) tab.setDefaultTimeout(8000)
  await page.goto(url)
  await page.getByText('Local only', { exact: false }).waitFor()
  await page.getByRole('button', { name: 'New card' }).click()
  await page.getByLabel('Type').selectOption('Bug')
  await page.getByLabel('Title').fill('Checkout confirmation')
  await page.getByText('Create card').click()
  await page.getByText('Add a bug description or link.').waitFor()
  await page.getByLabel('Description').fill('Confirm was disabled.')
  await page.getByLabel('Issue or run link').fill('/#issues')
  await page.getByLabel('Assignee').selectOption('alex')
  await page.getByText('Create card').click()
  await page.getByText('@alex').waitFor()
  await second.goto(url)
  await second.getByText('Confirm was disabled.').waitFor()
  assert.equal(await second.getByText('Open link').getAttribute('href'), '/#issues')
  assert.ok(await second.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  for (const tab of [page, second]) await tab.getByRole('button', { name: 'Edit Checkout confirmation' }).click()
  await page.getByLabel('Assignee').selectOption('sam')
  await page.getByRole('combobox', { name: 'Status' }).selectOption('In progress')
  await page.getByText('Save', { exact: true }).click()
  await page.getByText('@sam').waitFor()
  await second.getByText('Save', { exact: true }).click()
  await second.getByText('Card changed. Refresh and try again.').waitFor()
  await second.getByRole('button', { name: 'Refresh' }).click()
  await second.getByRole('region', { name: 'In progress' }).getByText('@sam').waitFor()

  const failed = { status: 'failed', durationMs: 30 }
  const upload = await fetch(new URL('/api/runs', url), {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.E2E_FLOW_UPLOAD_TOKEN}` },
    body: JSON.stringify({
      version: 1, id: 'sample', startedAt: '2026-12-13T00:00:00Z', project: 'Demo', ...failed,
      flows: [{ id: 'checkout', name: 'Checkout', status: 'failed', attempts: [{
        ...failed, steps: [{ name: 'Pay', error: 'Synthetic failure', checkpoints: [], ...failed }],
      }] }],
    }),
  })
  assert.equal(upload.ok, true)
  await page.goto(new URL('/#runs?run=sample', url).href)
  await page.reload()
  await page.getByRole('button', { name: 'Create bug' }).click()
  assert.equal(await page.getByLabel('Type').inputValue(), 'Bug')
  assert.match(await page.getByLabel('Issue or run link').inputValue(), /^\/#runs\?run=sample&step=0/)
  assert.match(await page.getByLabel('Description').inputValue(), /Run sample, step 1/)
  await page.getByText('Create card').click()
  await page.getByText(/Saved bug #/).waitFor()
})
