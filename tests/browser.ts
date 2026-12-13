import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { startLocal } from '../server/start.mjs'

export async function startBrowserTest(members: string) {
  assert(!process.env.VERCEL, 'Local test only')
  const temp = await mkdtemp(join(tmpdir(), 'e2e-flow-browser-'))
  process.env.NEXT_TELEMETRY_DISABLED = '1'
  process.env.E2E_FLOW_STORE_DIR = join(temp, 'store')
  process.env.E2E_FLOW_BOARD_DIR = join(temp, 'board')
  process.env.E2E_FLOW_UPLOAD_TOKEN = randomUUID()
  process.env.BOARD_MEMBERS = members
  const cleanup = () => rm(temp, { recursive: true, force: true })
  try {
    const server = await startLocal({ port: 0, dev: false })
    try {
      assert.equal(new URL(server.origin).hostname, '127.0.0.1')
      const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH })
      return {
        browser, origin: server.origin,
        async close() {
          try { await browser.close() }
          finally { await server.close().finally(cleanup) }
        },
      }
    } catch (error) {
      await server.close()
      throw error
    }
  } catch (error) {
    await cleanup()
    throw error
  }
}
