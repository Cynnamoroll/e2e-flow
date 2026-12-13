import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import type { BoardData } from '../shared/board'
import { startBrowserTest } from './browser'

test('Board preserves team edits and links automatic and manual bugs to the failed step', async t => {
  const { browser, origin, close } = await startBrowserTest('alex,sam')
  t.after(close)
  const url = `${origin}/#board`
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
  assert.equal(await second.getByRole('link', { name: 'Open evidence' }).getAttribute('href'), '/#issues')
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

  const cards = async () => (await (await fetch(`${origin}/api/board`)).json() as BoardData).cards
  const failed = { status: 'failed', durationMs: 30 }
  const upload = () => fetch(new URL('/api/runs', url), {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.E2E_FLOW_UPLOAD_TOKEN}` },
    body: JSON.stringify({
      version: 1, id: 'sample', startedAt: '2026-12-13T00:00:00Z', project: 'Demo', ...failed,
      flows: [{ id: 'checkout', name: 'Private checkout', status: 'failed', attempts: [{
        ...failed, steps: [{ name: 'Private payment', error: 'Synthetic failure', checkpoints: [], ...failed }],
      }] }],
    }),
  })
  assert.equal((await upload()).ok, true)
  const afterUpload = await cards()
  assert.equal(afterUpload.length, 2)
  const automatic = afterUpload.find(card => card.url === '/#issues?run=sample&step=0')
  assert(automatic)
  assert.equal(automatic.kind, 'Bug')
  assert.equal(automatic.assignee, '')
  assert.equal(automatic.status, 'To do')
  assert.equal(automatic.factory, undefined)
  assert.equal(automatic.description, '')
  assert.doesNotMatch(automatic.title, /Private|Synthetic failure/)

  await page.reload()
  const autoCard = page.getByRole('region', { name: 'To do' }).getByRole('article')
  await autoCard.getByText('Unassigned').waitFor()
  assert.equal(await autoCard.getByText(/Factory/).count(), 0)
  await autoCard.getByRole('button', { name: `Edit ${automatic.title}` }).click()
  await page.getByLabel('Assignee').selectOption('alex')
  await page.getByRole('combobox', { name: 'Status' }).selectOption('In review')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  const inReview = page.getByRole('region', { name: 'In review' })
  await inReview.getByText('@alex').waitFor()
  const assigned = await cards()
  assert.equal((await upload()).ok, true)
  assert.deepEqual(await cards(), assigned)
  const evidence = inReview.getByRole('link', { name: 'Open evidence' })
  assert.equal(await evidence.getAttribute('target'), null)
  await evidence.click()
  const inspection = origin + automatic.url
  await page.waitForURL(inspection)
  await page.getByText(/Synthetic failure/).first().waitFor()
  const draft = page.getByRole('button', { name: 'Draft bug' })
  await draft.click()
  await page.getByRole('heading', { name: 'Draft bug' }).waitFor()
  assert.equal(await page.getByLabel('Type').inputValue(), 'Bug')
  assert.doesNotMatch(await page.getByLabel('Title').inputValue(), /Private|Synthetic failure/)
  assert.match(await page.getByLabel('Issue or run link').inputValue(), /^\/#runs\?run=sample&step=0/)
  const description = await page.getByLabel('Description').inputValue()
  assert.match(description, /Run sample, step 1/)
  assert.doesNotMatch(description, /Private|Synthetic failure/)
  assert.equal(await page.getByLabel('Sync with Factory').isChecked(), false)
  await page.getByRole('button', { name: 'Cancel' }).click()
  await page.waitForURL(inspection)
  await draft.click()
  await page.getByRole('link', { name: 'Back to Issues' }).click()
  await page.waitForURL(inspection)
  assert.deepEqual(await cards(), assigned)
  await draft.click()
  await page.getByRole('button', { name: 'Create card' }).click()
  await page.getByText(/Saved bug #/).waitFor()
  const submitted = await cards()
  assert.equal(submitted.length, 3)
  assert.deepEqual(submitted.find(card => card.id === automatic.id), assigned.find(card => card.id === automatic.id))
  assert(submitted.some(card => card.kind === 'Bug' && card.url?.startsWith('/#runs?run=sample&step=0')))
})
