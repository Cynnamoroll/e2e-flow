import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { unzipSync } from 'fflate'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { root, upload } from '../extension/upload'
import { runIdSchema } from '../shared/schema'

const [passed, failed] = process.argv.slice(2).map(id => runIdSchema.parse(id))
assert(passed && failed, 'Usage: npm run test:journey -- PASSING_PILOT_ID FAILING_PILOT_ID')
assert.notEqual(process.env.VERCEL, '1', 'Local test only')
const cwd = process.cwd()
const evidence = process.env.FLOW_TEST_EVIDENCE && resolve(process.env.FLOW_TEST_EVIDENCE)
const temp = await mkdtemp(join(tmpdir(), 'flow-test-'))
process.env.E2E_FLOW_STORE_DIR = join(temp, 'store')
process.env.E2E_FLOW_UPLOAD_TOKEN = randomUUID()
process.env.BOARD_MEMBERS = 'reviewer'
const server = await createServer({ server: { port: 0 }, logLevel: 'error' })
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH })
try {
  await server.listen()
  const origin = server.resolvedUrls!.local[0]
  assert.equal(new URL(origin).hostname, '127.0.0.1')
  const context = await browser.newContext({ viewport: { width: 1440, height: 930 } })
  const page = await context.newPage()
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  page.setDefaultTimeout(8000)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const link = (name: string) => page.getByRole('link', { name })
  const run = page.getByLabel('Choose run')
  async function verifyTheme() {
    const colors: string[][] = []
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      const result = await page.evaluate(() => {
        const controls = document.querySelectorAll('html, .top, .panel, dialog[open], .flow-create, article, input, textarea, select')
        return {
          darkOS: matchMedia('(prefers-color-scheme: dark)').matches,
          scheme: getComputedStyle(document.documentElement).colorScheme,
          fills: [...controls].map(node => getComputedStyle(node).backgroundColor),
        }
      })
      assert.equal(result.darkOS, colorScheme === 'dark')
      assert.deepEqual(result.scheme.split(' ').sort(), ['dark', 'only'])
      for (const fill of result.fills) {
        assert(fill === 'rgba(0, 0, 0, 0)' || fill.match(/\d+/g)!.every(value => Number(value) < 80), fill)
      }
      colors.push(result.fills)
    }
    assert.deepEqual(colors[0], colors[1])
  }
  async function capture(file: string) {
    if (!evidence) return
    await mkdir(evidence, { recursive: true })
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({ path: join(evidence, `${file}.png`), fullPage: true })
  }
  async function approve() {
    await button('Approve as baseline').click()
    await button('Confirm approval').click()
    await page.getByText('Approved baseline', { exact: true }).waitFor()
  }
  await page.goto(origin)
  await page.getByText(/No runs yet/).waitFor()
  await verifyTheme()
  for (const id of [passed, failed]) {
    await upload(join(root, id), {
      E2E_FLOW_URL: origin,
      E2E_FLOW_UPLOAD_TOKEN: process.env.E2E_FLOW_UPLOAD_TOKEN,
    }, AbortSignal.timeout(15000))
  }
  await button('Refresh runs').click()
  await run.selectOption(passed)
  await page.getByText(/No approved baseline/).waitFor()
  await approve()
  await run.selectOption(failed)
  await button('Approve as baseline').click()
  await verifyTheme()
  await button('Cancel').click()
  const peer = await browser.newPage()
  peer.setDefaultTimeout(8000)
  await peer.goto(origin)
  await peer.getByText(`Baseline: ${passed}`).waitFor()
  assert.equal(await peer.getByLabel('Choose run').inputValue(), failed)
  await approve()
  await run.selectOption(passed)
  await approve()
  await run.selectOption(failed)
  console.log('Two sessions, selection, approval, cancellation and replacement passed')

  await link('Issues').click()
  await page.locator('.issueRow').filter({ hasText: 'expect.toHaveText' }).click()
  await page.getByRole('alert').filter({ hasText: '$42.00' }).waitFor()
  await link('Issues').click()
  await page.locator('.issueRow').filter({ hasText: 'expect.toHaveScreenshot' }).click()
  await page.getByRole('alert').filter({ hasText: 'pixels' }).waitFor()
  await page.getByAltText('Current screenshot').first().waitFor()
  await button('Highlight diff').click()
  await page.getByText(/changed pixels/).waitFor()
  await capture('assertion')
  await link('Issues').click()
  await page.locator('.issueRow').filter({ hasText: 'Checkout / Confirm' }).click()
  await page.getByAltText('Approved screenshot').first().waitFor()
  await page.getByAltText('Current screenshot').first().waitFor()
  await page.evaluate(() => Promise.all([...document.images].map(img => img.decode())))
  await capture('comparison')
  await button('Expand Current').click()
  await verifyTheme()
  await page.getByRole('dialog').getByRole('button', { name: 'Close screenshot' }).click()
  await button('Highlight diff').click()
  await page.getByText(/changed pixels/).waitFor()
  const summary = await page.locator('.shot figcaption').innerText()
  assert(!summary.startsWith('0 changed pixels'))
  await capture('visual-diff')
  await link('Motion').click()
  await page.getByText(/220 ms · ease-out/).waitFor()
  await page.getByText(/650 ms · ease-in/).waitFor()
  await capture('motion')
  await link('Brand').click()
  await page.getByText(/square\.svg/).waitFor()
  await page.getByText(/round\.svg/).waitFor()
  await verifyTheme()
  assert(await page.locator('.drift').count() >= 3)
  await capture('brand')
  console.log(summary, '· motion, brand and both failures passed')

  const download = page.waitForEvent('download')
  await link('Export').click()
  const archive = unzipSync(await readFile(await (await download).path()))
  assert.equal(JSON.parse(Buffer.from(archive['baseline.json']).toString()).runId, passed)
  for (const id of [passed, failed]) assert(archive[`runs/${id}.json`])
  assert(Object.keys(archive).some(path => path.startsWith('assets/')))
  // Board's local backend is relative to cwd; never write to a developer's Board.
  process.chdir(temp)
  await link('Motion').click()
  const original = page.url()
  await button('Create bug').click()
  await page.getByText(/Local only/).waitFor()
  await verifyTheme()
  await button('Create card').click()
  await page.getByRole('button', { name: /Edit Checkout/ }).click()
  await verifyTheme()
  await page.getByLabel('Assignee').selectOption('reviewer')
  await page.locator('select[name="status"]').selectOption('In progress')
  await button('Save').click()
  await page.getByRole('region', { name: 'In progress' }).getByText('@reviewer').waitFor()
  await capture('board')
  await peer.getByRole('link', { name: 'Board' }).click()
  await peer.getByText('@reviewer').waitFor()
  const popup = peer.waitForEvent('popup')
  await peer.getByRole('link', { name: 'Open link' }).click()
  const reopened = await popup
  await reopened.getByText(/650 ms · ease-in/).waitFor()
  assert.equal(reopened.url(), original)
  await page.setViewportSize({ width: 390, height: 844 })
  for (const url of [origin + '#board', original, origin + '#issues']) {
    await page.goto(url)
    await page.waitForSelector('main article, .timingItem, .issueRow')
    await verifyTheme()
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `Mobile overflow: ${url}`)
  }
  assert.deepEqual(errors, [])
  console.log('Dark-only surfaces under light and dark OS preferences passed')
  console.log('ZIP export, local Board creation, assignment, status, second session link and mobile layouts passed')
} finally {
  process.chdir(cwd)
  await browser.close()
  await server.close()
  await rm(temp, { recursive: true, force: true })
}
