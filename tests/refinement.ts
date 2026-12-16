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

async function reachable(control: Locator) {
  await control.evaluate(el => el.scrollIntoView({ block: 'center' }))
  await inViewport(control)
}

export async function reviewFailures(page: Page, run: string, capture: (name: string) => Promise<void>) {
  const mobile = page.viewportSize()!.width <= 760
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const link = (name: string) => page.getByRole('link', { name, exact: true })
  const map = link('Map')
  await inViewport(map)
  assert.equal(await map.getAttribute('aria-current'), 'page')
  const bounds = await map.boundingBox()
  assert(bounds && (mobile ? bounds.y > page.viewportSize()!.height / 2 : bounds.y < 80))
  const canvas = page.getByRole('region', { name: 'Screen graph' })
  const drawer = page.getByRole('complementary', { name: 'Screen details' })
  const evidence = drawer.getByRole('region', { name: 'Failure evidence' })
  const picker = link('Bug 1 of 3')
  const close = link(mobile ? 'Back to map' : 'Close evidence')
  async function checkPhoneInsets() {
    const nav = page.getByRole('navigation', { name: 'Workspace', exact: true })
    const bar = await nav.boundingBox()
    const sheet = await drawer.boundingBox()
    assert(bar && sheet)
    assert(bar.y + bar.height <= page.viewportSize()!.height, 'Workspace tabs must fit the physical viewport')
    assert(sheet.y + sheet.height <= bar.y, 'The sheet must scroll above the workspace tabs')
    for (const name of ['Map', 'Runs', 'Issues']) await inViewport(link(name))
  }
  const move = async (name: 'Next bug' | 'Previous bug') => {
    const control = drawer.getByRole('link', { name, exact: true })
    await inViewport(control)
    await control.click()
  }
  await canvas.waitFor()
  assert.equal(await drawer.count(), 0)
  await inViewport(picker)
  await button('Fit bugs').click()
  const plane = canvas.locator('.map-plane[data-tier=detail]')
  await plane.waitFor()
  const transform = await plane.evaluate(el => el.style.transform)
  await picker.press('Enter')
  await page.waitForURL(url => params(url.href).get('visit') === '33' && !params(url.href).has('panel'))
  await evidence.getByRole('heading', { name: 'Receipt total', exact: true }).waitFor()
  if (mobile) {
    await canvas.waitFor({ state: 'hidden' })
    await checkPhoneInsets()
  } else {
    assert.match(await canvas.locator('.map-node[aria-pressed=true]').innerText(), /Confirm/)
    await button('Expand').click()
    await button('Collapse').waitFor()
    assert(await drawer.evaluate(el => el.clientWidth >= document.documentElement.clientWidth - 2))
    await button('Collapse').click()
    await canvas.waitFor()
  }
  const visited: number[] = []
  for (let i = 0; i < 3; i++) {
    await drawer.getByRole('link', { name: `Bug ${i + 1} of 3`, exact: true }).waitFor()
    const active = params(page.url())
    assert.equal(active.get('run'), run)
    const index = active.get('visit') ?? active.get('step')
    assert(index)
    const step = Number(index) + 1
    visited.push(step)
    const text = (await evidence.locator('.me-summary > h1, .me-summary > p, .me-result').allInnerTexts()).join('\n')
    assert.match(text, new RegExp(`Step ${step} · Attempt 1\\b`))
    assert.doesNotMatch(text, /expect\.toHave|\.e2e-flow\//)
    if (step === 34) {
      assert.equal(active.get('node'), 'receipt')
      assert.equal(active.get('visit'), '33')
      assert.equal(active.get('review'), '1')
      assert.match(text, /Receipt total/)
      assert.match(text, /\$24\.00[\s\S]*\$42\.00/)
      const diff = evidence.getByRole('button', { name: 'Highlight Diff', exact: true })
      await inViewport(diff)
      const current = evidence.getByAltText('Current screenshot')
      const approved = evidence.getByAltText('Approved screenshot')
      const source = await current.getAttribute('src')
      if (mobile) {
        await inViewport(button('View Current'))
        await button('Approved').click()
        await approved.waitFor()
        assert.equal(params(page.url()).get('frame'), 'approved')
        assert.equal(await current.count(), 0)
      }
      assert.notEqual(await approved.getAttribute('src'), source)
      if (mobile) {
        await button('Current').click()
        await current.waitFor()
        assert.equal(await current.getAttribute('src'), source)
        assert.equal(await approved.count(), 0)
      }
      await evidence.evaluate(section => Promise.all([...section.querySelectorAll('img')].map(image => image.decode())))
      await capture(`review-${page.viewportSize()!.width}`)
      const location = page.url()
      const scroll = () => drawer.evaluate(el => [window.scrollY, el.scrollTop])
      const before = await scroll()
      await diff.click()
      const dialog = page.getByRole('dialog', { name: 'Screenshot viewer' })
      await dialog.locator('.viewer-stage canvas').waitFor()
      assert.equal(await dialog.locator('.viewer-path strong').innerText(), 'Confirm')
      await page.keyboard.press('Escape')
      await dialog.waitFor({ state: 'hidden' })
      assert.equal(page.url(), location)
      assert(await diff.evaluate(el => el === document.activeElement))
      assert.deepEqual(await scroll(), before)
      await close.click()
      await drawer.waitFor({ state: 'hidden' })
      await canvas.waitFor()
      assert.equal(new URL(page.url()).hash, `#map?run=${run}`)
      await page.waitForFunction(expected =>
        document.querySelector<HTMLElement>('.map-plane')?.style.transform === expected, transform)
      assert(await picker.evaluate(el => el === document.activeElement))
      const context = page.locator('.map-context')
      await context.locator('summary').click()
      await context.getByText(run, { exact: true }).waitFor()
      await context.locator('summary').click()
      await canvas.getByRole('button', { name: 'Inspect bug: Confirm · Step 34' }).click()
      await diff.waitFor()
      assert.equal(page.url(), location)
      await evidence.getByRole('link', { name: /^Step details/ }).click()
      await page.locator('.review-context').getByText('Step 34', { exact: true }).waitFor()
      assert.equal(params(page.url()).get('step'), '33')
      assert.equal(params(page.url()).get('return'), new URL(location).hash)
      if (!mobile && !await link('Back to map').isVisible()) await page.getByText('Run information', { exact: true }).click()
      await link('Back to map').click()
      await diff.waitFor()
      assert.equal(page.url(), location)
      await evidence.evaluate(section => Promise.all([...section.querySelectorAll('img')].map(image => image.decode())))
      await reachable(evidence.getByRole('button', { name: 'Draft bug', exact: true }))
      if (mobile) await checkPhoneInsets()
      await checkDraft(page, run, 33, mobile ? undefined : 'Visual')
    } else {
      assert(!active.has('node') && !active.has('visit'), 'Unmapped failures must not select a nearby visit')
      if (step === 18) assert.match(text, /18,?079/)
      if (step === 37) {
        assert.match(text, /\$24\.00[\s\S]*\$42\.00/)
        assert.equal(await button('Highlight Diff').count(), 0)
        await evidence.getByText('No screenshot recorded for this step.').waitFor()
      }
    }
    if (i < 2) await move('Next bug')
  }
  assert.deepEqual(visited, [34, 18, 37])
  await move('Previous bug')
  await drawer.getByText('Bug 2 of 3').waitFor()
  const back = params(page.url())
  assert.equal(back.get('visit') ?? back.get('step'), String(visited[1] - 1))
  await close.click()
  await drawer.waitFor({ state: 'hidden' })
  await page.locator('.map-lane').getByText('Step 37', { exact: true }).click()
  await drawer.getByText('Bug 3 of 3').waitFor()
  assert.equal(params(page.url()).get('step'), '36')
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
}

export async function openDraft(page: Page, run: string, index: number, view?: 'Visual' | 'Motion') {
  await page.getByRole('button', { name: 'Draft bug' }).click()
  await page.getByRole('button', { name: 'Create card' }).waitFor()
  assert.equal(await page.getByRole('combobox', { name: 'Type', exact: true }).inputValue(), 'Bug')
  const title = await page.getByRole('textbox', { name: 'Title', exact: true }).inputValue()
  const category = view === 'Motion' ? 'Visual, Motion, Brand changed' : 'Text assertion failed'
  assert.equal(title, `${category} · Step ${index + 1}`)
  assert.equal(await page.getByRole('textbox', { name: 'Description', exact: true }).inputValue(), `Run ${run}, step ${index + 1}. Attempt 1.`)
  assert.equal(await page.getByRole('textbox', { name: 'Issue or run link', exact: true }).inputValue(),
    `/#runs?run=${run}&step=${index}${view ? `&view=${view}` : ''}`)
  return title
}

async function checkDraft(page: Page, run: string, index: number, view?: 'Visual' | 'Motion') {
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
  const plane = page.locator('.map-plane')
  const position = () => plane.evaluate(el => el.style.transform)
  const original = await position()
  await page.getByRole('button', { name: 'Zoom in', exact: true }).click()
  await page.waitForFunction(previous =>
    document.querySelector<HTMLElement>('.map-plane')?.style.transform !== previous, original)
  const location = page.url()
  const before = await position()
  await page.getByRole('link', { name: 'Issues', exact: true }).click()
  await page.locator('.issueList').waitFor()
  assert.equal(await filter.inputValue(), 'Cart is available')
  const rows = page.locator('.issueRow')
  assert.equal(await rows.count(), 4)
  assert((await rows.allInnerTexts()).every(label => label.includes('Cart is available')))
  await page.goBack()
  await page.waitForFunction(expected =>
    document.querySelector<HTMLElement>('.map-plane')?.style.transform === expected, before)
  assert.equal(page.url(), location)
  assert.equal(await position(), before)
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
