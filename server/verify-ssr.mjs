import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startLocal } from './start.mjs'

const dev = process.argv.includes('--dev')
const root = await mkdtemp(join(tmpdir(), 'flow-ssr-'))
let server
try {
  process.env.NEXT_TELEMETRY_DISABLED = '1'
  process.env.E2E_FLOW_STORE_DIR = root
  server = await startLocal({ dev })
  const get = async (headers = {}) => {
    const url = headers.rsc ? `${server.origin}/?_rsc=` : server.origin
    const response = await fetch(url, { headers, redirect: 'error', signal: AbortSignal.timeout(30000) })
    const cache = response.headers.get('cache-control') ?? ''
    assert.match(cache, /no-store/)
    assert.doesNotMatch(cache, /public|s-maxage/)
    if (!dev) assert.match(cache, /private/)
    assert.equal(response.status, 200)
    assert.match(response.headers.get('content-type'), headers.rsc ? /text\/x-component/ : /text\/html/)
    return response.text()
  }
  const publish = (id, startedAt) => writeFile(join(root, 'runs', `${id}.json`), JSON.stringify({
    version: 1, id, project: 'private-fixture', startedAt, durationMs: 1, status: 'passed', flows: [],
  }))
  assert.match(await get(), /No runs yet/)
  await mkdir(join(root, 'runs'))
  await publish('private-first', '2026-01-01T00:00:00Z')
  assert.match(await get(), /<option[^>]*value="private-first"/)
  await publish('private-second', '2026-01-02T00:00:00Z')
  assert.match(await get(), /<option[^>]*value="private-second"[^>]*selected/)
  console.log('PASS: empty, first and newest run rendered in HTML before client execution')

  for (const headers of [{}, { rsc: '1' }]) {
    assert.match(await get(headers), /private-second/)
    for (const extra of [
      { authorization: 'Bearer fixture' }, { 'x-vercel-protection-bypass': 'fixture' },
      { origin: 'https://other.invalid' }, { 'sec-fetch-site': 'cross-site' },
    ]) {
      assert.doesNotMatch(await get({ ...headers, ...extra }), /private-(first|second|fixture)/)
    }
    const denied = await fetch(server.origin, { headers: { ...headers, forwarded: 'for=localhost' } })
    assert.equal(denied.status, 403)
    assert.doesNotMatch(await denied.text(), /private-(first|second|fixture)/)
  }
  console.log('PASS: HTML and RSC are uncached and withhold history from denied requests')
} catch (error) {
  console.error(error)
  process.exitCode = 1
} finally {
  await server?.close()
  await rm(root, { recursive: true, force: true })
}
// Next's development watchers survive closing the custom HTTP server.
if (dev) process.exit()
