import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Page, Response } from 'playwright'
import { startBrowserTest } from './browser'

function privateResponse(response: Response | null) {
  assert(response)
  assert.equal(response.status(), 200)
  const cache = response.headers()['cache-control'] ?? ''
  assert.match(cache, /\bprivate\b/i)
  assert.match(cache, /\bno-store\b/i)
  assert.doesNotMatch(cache, /\b(public|s-maxage)\b/i)
}

function receipt(page: Page, n: number) {
  return page.getByText(`Receipt ${n}`, { exact: true }).filter({ visible: true }).first()
}

test('private run history follows new uploads without interrupting inspection', async t => {
  const { browser, origin, close } = await startBrowserTest('reviewer')
  t.after(close)
  const page = await browser.newPage({ colorScheme: 'light' })
  page.setDefaultTimeout(5000)
  const errors: string[] = []
  const history = `${origin}/api/runs`
  let reads = 0
  let documents = 0
  page.on('pageerror', error => errors.push(error.message))
  page.on('request', request => {
    if (request.url() === history) reads++
    if (request.isNavigationRequest()) documents++
  })
  const run = page.getByLabel('Choose run')
  const latest = page.getByRole('link', { name: /new(?:er)? run|latest run/i })
  const poll = () => page.clock.fastForward(10_000)
  async function upload(n: number) {
    const passed = { status: 'passed', durationMs: 20 }
    const name = `Receipt ${n}`
    const response = await fetch(history, {
      method: 'POST', redirect: 'error',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.E2E_FLOW_UPLOAD_TOKEN}` },
      body: JSON.stringify({
        version: 1, id: `live-${n}`, project: 'Shop', startedAt: new Date(Date.UTC(2026, 0, n)).toISOString(), ...passed,
        browser: 'chromium', viewport: { width: 900, height: 600 },
        flows: [{ id: 'checkout', name: 'Checkout', status: 'passed', attempts: [{
          ...passed, steps: [{ ...passed, name, checkpoints: [{ name, screenId: 'receipt' }] }],
        }] }],
      }),
    })
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), { runId: `live-${n}`, created: true })
  }
  async function selected(n: number) {
    await receipt(page, n).waitFor()
    assert.equal(await run.inputValue(), `live-${n}`)
  }
  // Headless Chromium keeps background tabs visible. Send both visibility signals together.
  async function visibility(state: DocumentVisibilityState) {
    await page.evaluate(value => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value })
      Object.defineProperty(document, 'hidden', { configurable: true, value: value === 'hidden' })
      document.dispatchEvent(new Event('visibilitychange'))
    }, state)
  }

  await page.clock.install()
  privateResponse(await page.goto(`${origin}/#runs`))
  await page.getByText(/No runs yet/).waitFor()
  await page.waitForFunction(() => document.title.startsWith('Runs'))
  await upload(1)
  const [response] = await Promise.all([page.waitForResponse(history), poll()])
  privateResponse(response)
  await selected(1)
  await upload(2)
  await poll()
  await selected(2)
  assert.equal(await latest.count(), 0)

  const information = page.getByText('Run information', { exact: true })
  await information.click()
  await page.getByRole('button', { name: 'Approve as baseline' }).waitFor()
  await information.click()
  await page.getByRole('link', { name: /Receipt 2/ }).click()
  await page.getByRole('link', { name: 'Brand' }).click()
  const inspection = page.url()
  const [section, query] = new URL(inspection).hash.split('?')
  const params = new URLSearchParams(query)
  assert.equal(section, '#runs')
  assert.equal(params.get('run'), 'live-2')
  assert.equal(params.get('step'), '0')
  assert.equal(params.get('view'), 'Brand')
  await upload(3)
  await poll()
  await latest.waitFor()
  assert.equal(page.url(), inspection)
  await selected(2)
  assert.equal(await page.getByRole('link', { name: 'Brand' }).getAttribute('aria-current'), 'page')
  await latest.click()
  await selected(3)
  await latest.waitFor({ state: 'hidden' })

  await page.getByRole('link', { name: 'Map', exact: true }).click()
  const canvas = page.getByRole('region', { name: 'Screen graph' })
  const drawer = page.getByRole('complementary', { name: 'Screen details' })
  await canvas.waitFor()
  assert.equal(await drawer.count(), 0)
  await visibility('hidden')
  const before = reads
  await upload(4)
  await page.clock.fastForward(20_000)
  await selected(3)
  assert.equal(reads, before, 'no background polling while hidden')
  await visibility('visible')
  await selected(4)
  await upload(5)
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await selected(5)

  await page.setViewportSize({ width: 390, height: 844 })
  await page.locator('.map-view[data-phone-location]').waitFor()
  await canvas.locator('.map-node').filter({ hasText: 'Receipt 5' }).click()
  await drawer.getByRole('link', { name: 'Back to map' }).waitFor()
  await drawer.getByRole('link', { name: 'Step details' }).waitFor()
  const screen = page.url()
  const visit = new URLSearchParams(new URL(screen).hash.split('?')[1])
  assert.equal(visit.get('run'), 'live-5')
  assert.equal(visit.get('node'), 'receipt')
  assert.equal(visit.get('visit'), '0')
  await upload(6)
  await poll()
  await latest.waitFor()
  assert.equal(page.url(), screen)
  assert.equal(await run.inputValue(), 'live-5')
  assert(await drawer.getByRole('heading', { name: 'Checkout' }).isVisible())
  assert(await drawer.getByText(/Receipt 5 · Step 1 · Attempt 1/).isVisible())
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  assert.deepEqual(await page.evaluate(() =>
    getComputedStyle(document.documentElement).colorScheme.split(' ').sort()), ['dark', 'only'])
  await latest.click()
  await drawer.waitFor({ state: 'hidden' })
  await canvas.waitFor()
  await selected(6)
  await page.getByRole('link', { name: 'Runs', exact: true }).click()
  await information.click()
  await page.getByRole('button', { name: 'Approve as baseline' }).click()
  const approval = page.getByRole('dialog')
  await approval.getByText('live-6', { exact: true }).waitFor()
  await upload(7)
  await poll()
  await run.locator('option[value="live-7"]').waitFor({ state: 'attached' })
  assert(await approval.getByText('live-6', { exact: true }).isVisible())
  await approval.getByRole('button', { name: 'Cancel' }).click()
  async function selectedPhoneStep(n: number) {
    const step = page.locator(`a[aria-current=step][href="#runs?run=live-${n}&step=0"]`)
    await step.waitFor()
    assert.equal((await step.innerText()).split('\n')[0], `Receipt ${n}`)
    assert.equal(await run.inputValue(), `live-${n}`)
    assert(await step.evaluate(el => {
      const { left, top, width, height } = el.getBoundingClientRect()
      return el.contains(document.elementFromPoint(left + width / 2, top + height / 2))
    }))
  }
  await selectedPhoneStep(6)
  await latest.click()
  await selectedPhoneStep(7)
  assert.equal(documents, 1, 'the original tab never reloaded')
  assert.deepEqual(errors, [])

  const initial = await browser.newPage({ javaScriptEnabled: false })
  privateResponse(await initial.goto(origin))
  assert(await receipt(initial, 7).isVisible())
  assert.equal(await initial.getByLabel('Choose run').inputValue(), 'live-7')
  assert.equal(await initial.getByLabel('Choose run').getByRole('option').count(), 7)
})
