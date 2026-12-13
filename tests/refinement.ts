import assert from 'node:assert/strict'
import type { Locator, Page } from 'playwright'

function params(url: string) {
  return new URLSearchParams(new URL(url).hash.split('?')[1])
}

async function inViewport(control: Locator) {
  await control.waitFor()
  const bounds = await control.evaluate(el => {
    const { top, bottom, left, right } = el.getBoundingClientRect()
    const hit = document.elementFromPoint((left + right) / 2, (top + bottom) / 2)
    const nav = document.querySelector('nav[aria-label="Workspace"]')!
    const bar = nav.getBoundingClientRect()
    const limit = !nav.contains(el) && bar.top > innerHeight / 2 ? bar.top : innerHeight
    return { top, bottom, left, right, limit, width: innerWidth, hit: el.contains(hit) }
  })
  assert(bounds.hit && bounds.left >= 0 && bounds.right <= bounds.width && bounds.top >= 0 && bounds.bottom <= bounds.limit,
    `${control} must be fully visible above navigation: ${JSON.stringify(bounds)}`)
}

export async function reviewFailures(page: Page, run: string, capture: (name: string) => Promise<void>) {
  const button = (name: RegExp) => page.getByRole('button', { name })
  const review = button(/Review 3 failed steps/i)
  await inViewport(review)
  const mobile = page.viewportSize()!.width < 760
  const map = page.getByRole('link', { name: 'Map', exact: true })
  await inViewport(map)
  assert.equal(await map.getAttribute('aria-current'), 'page')
  const bounds = await map.boundingBox()
  assert(bounds && (mobile ? bounds.y > page.viewportSize()!.height / 2 : bounds.y < 80))
  const next = button(/Next failure/i)
  const previous = button(/Previous failure/i)
  const evidence = page.getByRole('region', { name: 'Failure evidence' })
  const picker = evidence.getByLabel('Choose failed step')
  const draft = button(/Draft bug/i)
  await review.focus()
  await page.keyboard.press('Enter')
  await page.waitForURL(url => params(url.href).get('visit') === '33')
  const visited: number[] = []
  for (let i = 0; i < 3; i++) {
    await evidence.getByText(`Failed step ${i + 1} of 3`, { exact: false }).waitFor()
    await inViewport(draft)
    const active = params(page.url())
    assert.equal(active.get('run'), run)
    const index = active.get('visit') ?? active.get('step')
    assert(index)
    const step = Number(index) + 1
    visited.push(step)
    assert.equal(await picker.inputValue(), index)
    const text = await evidence.locator('.me-summary').innerText()
    assert.match(text, new RegExp(`Attempt 1 · Step ${step}\\b`))
    assert.doesNotMatch(text, /expect\.toHave|\.e2e-flow\//)
    if (step === 34) {
      assert.equal(active.get('node'), 'receipt')
      assert.equal(active.get('visit'), '33')
      assert.equal(active.get('review'), '1')
      assert.match(text, /Receipt total/)
      assert.match(text, /\$24\.00[\s\S]*\$42\.00/)
      const diff = button(/Open diff/i)
      await inViewport(diff)
      if (mobile) {
        await inViewport(button(/^Inspect Confirm$/))
        await inViewport(button(/^View Confirm screenshot$/))
        assert.equal(await page.locator('.map-breadcrumb [aria-current=step]').innerText(), 'Confirm')
      }
      await evidence.evaluate(section => Promise.all([...section.querySelectorAll('img')].map(image => image.decode())))
      await capture(`review-${page.viewportSize()!.width}`)
      const location = page.url()
      await diff.click()
      const dialog = page.getByRole('dialog', { name: 'Screenshot viewer' })
      await dialog.locator('.viewer-stage canvas').waitFor()
      assert.equal(await dialog.locator('.viewer-path strong').innerText(), 'Confirm')
      await page.keyboard.press('Escape')
      await dialog.waitFor({ state: 'hidden' })
      assert.equal(page.url(), location)
      assert(await diff.evaluate(el => el === document.activeElement))
      await checkDraft(page, run, 33, 'Visual')
    } else {
      assert(!active.has('node') && !active.has('visit'), 'Unmapped failures must not select a nearby visit')
      if (step === 18) assert.match(text, /18,?079/)
      if (step === 37) {
        assert.match(text, /\$24\.00[\s\S]*\$42\.00/)
        assert.equal(await button(/Open diff/i).count(), 0)
      }
    }
    if (i < 2) {
      await inViewport(next)
      await next.click()
    }
  }
  assert.deepEqual(visited, [34, 18, 37])
  await previous.click()
  await evidence.getByText('Failed step 2 of 3').waitFor()
  const back = params(page.url())
  assert.equal(back.get('visit') ?? back.get('step'), String(visited[1] - 1))
  await picker.selectOption('36')
  await evidence.getByText('Failed step 3 of 3').waitFor()
  assert.equal(params(page.url()).get('step'), '36')
  await button(/Close failure review/).click()
  await evidence.waitFor({ state: 'hidden' })
  assert.equal(params(page.url()).get('review'), '0')
  assert(await review.evaluate(el => el === document.activeElement))
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
}

export async function openDraft(page: Page, run: string, index: number, view: 'Visual' | 'Motion') {
  await page.getByRole('button', { name: 'Draft bug' }).click()
  await page.getByRole('button', { name: 'Create card' }).waitFor()
  assert.equal(await page.getByRole('combobox', { name: 'Type', exact: true }).inputValue(), 'Bug')
  const title = await page.getByRole('textbox', { name: 'Title', exact: true }).inputValue()
  const category = view === 'Visual' ? 'Text assertion failed' : 'Visual, Motion, Brand changed'
  assert.equal(title, `${category} · Step ${index + 1}`)
  assert.equal(await page.getByRole('textbox', { name: 'Description', exact: true }).inputValue(), `Run ${run}, step ${index + 1}. Attempt 1.`)
  assert.equal(await page.getByRole('textbox', { name: 'Issue or run link', exact: true }).inputValue(), `/#runs?run=${run}&step=${index}&view=${view}`)
  return title
}

async function checkDraft(page: Page, run: string, index: number, view: 'Visual' | 'Motion') {
  const original = page.url()
  const fromMap = new URL(original).hash.startsWith('#map?')
  await openDraft(page, run, index, view)
  const back = page.getByRole('link', { name: fromMap ? 'Back to Map' : 'Back to Issues', exact: true })
  assert.equal(await back.getAttribute('href'), new URL(original).hash)
  if (fromMap) await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  else await page.goBack()
  await page.getByRole('button', { name: 'Draft bug' }).waitFor()
  assert.equal(page.url(), original)
}

export async function checkTrace(page: Page) {
  const journey = page.getByRole('complementary', { name: 'Journey' })
  const links = journey.locator('.step')
  const indices = await links.evaluateAll(steps => steps.map(step =>
    Number(new URLSearchParams((step as HTMLAnchorElement).hash.split('?')[1]).get('step'))))
  assert.deepEqual(indices, Array.from({ length: 58 }, (_, i) => i))
  for (const number of [18, 34, 37]) assert(await links.nth(number - 1).isVisible())
  const collapsed = journey.locator('details:not([open])').first()
  const trace = collapsed.locator('.step').first()
  const href = await trace.getAttribute('href')
  assert(href && !(await trace.isVisible()))
  await collapsed.locator('summary').click()
  await journey.locator(`.step[href="${href}"]`).waitFor()
}

export async function checkScope(page: Page) {
  const filter = page.getByLabel('Filter by flow')
  const position = () => page.locator('.map-scroll').evaluate(el => ({
    x: el.scrollLeft, y: el.scrollTop, scale: getComputedStyle(el.querySelector('.map-plane')!).transform,
  }))
  await page.getByRole('button', { name: 'Zoom in', exact: true }).click()
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)))
  const location = page.url()
  const before = await position()
  await page.getByRole('link', { name: 'Issues', exact: true }).click()
  await page.locator('.issueList').waitFor()
  assert.equal(await filter.inputValue(), 'Cart is available')
  const rows = page.locator('.issueRow')
  assert.equal(await rows.count(), 4)
  assert((await rows.allInnerTexts()).every(label => label.includes('Cart is available')))
  await page.goBack()
  await page.locator('.map-scroll').waitFor()
  assert.equal(page.url(), location)
  assert.deepEqual(await position(), before)
}

export async function checkMotion(page: Page, run: string) {
  const issues = page.locator('.issueDetail')
  const row = page.locator('.issueRow')
  await row.click()
  await row.and(page.locator('[aria-current=true]')).waitFor()
  await page.waitForURL(url => params(url.href).get('step') === '14')
  await issues.getByText(/650 ms · ease-in/).waitFor()
  assert.equal(params(page.url()).get('kind'), 'Motion')
  await checkDraft(page, run, 14, 'Motion')
  await issues.getByText(/650 ms · ease-in/).waitFor()
  assert.equal(await page.getByLabel('Search issues').inputValue(), 'Checkout')
  assert.equal(await row.count(), 1)
  const original = page.url()
  await page.getByRole('link', { name: 'Runs', exact: true }).click()
  await page.locator('.workspace').getByText(/650 ms · ease-in/).waitFor()
  assert.equal(params(page.url()).get('step'), '14')
  await page.getByRole('link', { name: 'Issues', exact: true }).click()
  await issues.getByText(/650 ms · ease-in/).waitFor()
  assert.equal(page.url(), original)
  const query = params(page.url())
  query.set('view', 'Brand')
  await page.goto(`${new URL(page.url()).origin}/#issues?${query}`)
  await issues.getByText(/square\.svg/).waitFor()
  assert.equal(await page.getByLabel('Filter issues').inputValue(), 'Motion')
  await page.goBack()
  await issues.getByText(/650 ms · ease-in/).waitFor()
}
