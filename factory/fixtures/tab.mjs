import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import handler from '../../pages/api/board.ts'
import { markDevRequest } from '../../server/auth.ts'

assert.equal(process.env.VERCEL, '0')
assert.deepEqual(process.argv.slice(2), ['--cdp', 'fixture', '--json', 'eval', '--stdin'])
process.chdir(process.env.TEST_BOARD_DIR)

async function fetch(url, init) {
  const target = new URL(url)
  assert.equal(target.origin, 'https://dashboard.example.com')
  assert.equal(target.pathname, '/api/board')
  const req = {
    url: target.pathname + target.search,
    method: init.method ?? 'GET',
    headers: { host: 'localhost', origin: 'http://localhost', 'content-type': init.headers?.['Content-Type'] },
    socket: { remoteAddress: '127.0.0.1' },
    body: init.body && JSON.parse(init.body),
  }
  markDevRequest(req)
  let status
  return handler(req, {
    setHeader() {},
    status(code) { status = code; return this },
    json(data) {
      // The production helper rejects local sources. Only the simulated tab substitutes the marker.
      if (data.source) {
        assert.equal(data.source, 'Local')
        data.source = 'Vercel'
      }
      return Response.json(data, { status })
    },
  })
}

const window = {}
window.top = window
const location = new URL('https://dashboard.example.com/#board')
const result = await runInNewContext(readFileSync(0, 'utf8'), { location, window, fetch })
console.log(JSON.stringify({ success: true, data: { result } }))
