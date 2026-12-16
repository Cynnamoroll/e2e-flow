import assert from 'node:assert/strict'
import { test } from 'node:test'
import { startBrowserTest } from './browser'
import type { BoardData, Card, FactoryAction } from '../shared/board.ts'

test('Factory consent, card links and background Board refresh preserve active edits', async t => {
  const { browser, origin, close } = await startBrowserTest('alex,sam')
  t.after(close)
  const page = await browser.newPage({ colorScheme: 'light' })
  page.setDefaultTimeout(5000)
  await page.clock.install()
  await page.goto(`${origin}/#board`)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const optIn = page.getByRole('checkbox', { name: 'Sync with Factory' })
  const cards = async () => (await (await fetch(`${origin}/api/board`)).json() as BoardData).cards
  const mutate = async (body: FactoryAction): Promise<Card> => {
    const response = await fetch(`${origin}/api/board`, {
      method: 'POST', headers: { origin, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })
    assert.equal(response.status, 200)
    return (await response.json()).card
  }
  const poll = () => page.clock.fastForward(15_100)
  await button('New card').click()
  assert.equal(await optIn.isChecked(), false)
  await page.getByLabel('Title').fill('Review cart')
  await page.getByLabel('Issue or run link').fill('https://example.com/review')
  await button('Create card').click()
  await button('Edit Review cart').waitFor()
  const external = page.getByRole('link', { name: 'Open link' })
  assert.equal(await external.getAttribute('href'), 'https://example.com/review')
  assert.equal(await external.getAttribute('target'), '_blank')
  assert.equal(await external.getAttribute('rel'), 'noreferrer')
  assert.equal((await cards())[0].factory, undefined)
  await button('New card').click()
  await button('Cancel').click()
  assert.equal(new URL(page.url()).hash, '#board')
  assert.equal((await cards()).length, 1)
  await button('Edit Review cart').click()
  await optIn.check()
  await page.getByLabel('Assignee').selectOption('alex')
  await button('Save').click()
  await page.getByText('Factory · Pending sync').waitFor()
  const [{ id, revision }] = await cards()
  const workstreamId = 'demo-orchestrator'
  const claimed = await mutate({ action: 'claim', id, revision, workstreamId })
  await button('New card').click()
  await page.getByLabel('Title').fill('Follow-up')
  await optIn.check()
  await poll()
  await page.getByText('Factory · Claimed · pending verification').waitFor()
  assert.equal(await page.getByLabel('Title').inputValue(), 'Follow-up')
  assert(await optIn.isChecked())
  await button('Create card').click()
  await button('Edit Follow-up').waitFor()
  assert.equal((await cards()).find(card => card.title === 'Follow-up')?.factory?.state, 'pending')

  const review = page.getByRole('link', { name: /Review cart/ })
  await review.click()
  await page.waitForURL(`${origin}/#board?card=${id}`)
  await button('Edit Review cart').waitFor()
  assert.equal(await review.getAttribute('aria-current'), 'true')
  await button('Edit Review cart').click()
  const status = page.getByRole('combobox', { name: 'Status' })
  await status.selectOption('Blocked')
  const synced = await mutate({
    action: 'ack', id, revision: claimed.revision, workstreamId,
    taskId: 'TASK-41', title: 'Review cart', status: 'In review', assignee: 'sam',
  })
  await poll()
  await page.getByText(/Your draft was kept/).waitFor()
  assert.equal(await status.inputValue(), 'Blocked')
  assert.equal(await page.getByLabel('Assignee').inputValue(), 'alex')
  assert(await button('Save').isDisabled())
  await button('Cancel').click()
  const linked = page.getByRole('region', { name: 'In review' }).locator('article')
  for (const value of ['Factory · Synced', 'TASK-41', workstreamId, '@sam']) {
    await linked.getByText(value, { exact: true }).waitFor()
  }
  await page.context().setOffline(true)
  await poll()
  await page.getByText(/Board offline/).waitFor()
  assert(await linked.isVisible())
  await page.context().setOffline(false)
  await mutate({ action: 'conflict', id, revision: synced.revision, workstreamId })
  await poll()
  await linked.getByText(/Conflict/).waitFor()
  assert.equal(await page.getByText(/Board offline/).count(), 0)

  await page.setViewportSize({ width: 360, height: 800 })
  const hash = `#board?filter=mine&card=${id}`
  await page.goto(origin + '/' + hash)
  await page.reload()
  await page.locator('article[aria-current="true"]:focus').waitFor()
  assert.equal(new URL(page.url()).hash, hash)
  assert(await linked.evaluate(el => el.getBoundingClientRect().top < innerHeight))
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  assert(await linked.getByRole('button', { name: 'Edit Review cart' }).evaluate(el => el.getBoundingClientRect().height >= 44))
  assert.deepEqual(await page.evaluate(() =>
    getComputedStyle(document.documentElement).colorScheme.split(' ').sort()), ['dark', 'only'])
  await page.goto(`${origin}/#board?card=%22%5D%20article`)
  await page.getByText('Linked card not found on this board.').waitFor()
  assert.equal(await page.locator('article[aria-current]').count(), 0)
})
