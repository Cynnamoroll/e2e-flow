import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { runSchema } from '../shared/schema.ts'
import { digest, hashes, root } from '../extension/upload.ts'

process.env.E2E_FLOW_STORE_DIR = `.e2e-flow/pilot-store-${randomUUID()}`
process.env.E2E_FLOW_BOARD_DIR = `${process.env.E2E_FLOW_STORE_DIR}/board`
process.env.E2E_FLOW_UPLOAD_TOKEN = randomBytes(32).toString('hex')
delete process.env.VERCEL
delete process.env.BLOB_READ_WRITE_TOKEN
const { default: dev } = await import('../server/dev.ts')
const api = createServer((req, res) => dev(req, res, () => res.writeHead(404).end()))
api.listen(0, '127.0.0.1')
await once(api, 'listening')
try {
  const address = api.address()
  assert(address && typeof address !== 'string')
  const origin = process.env.E2E_FLOW_URL = `http://127.0.0.1:${address.port}`
  await import('./pilot.ts')
  const result = await fetch(`${origin}/api/runs`)
  assert.equal(result.status, 200)
  const { runs, baselineId } = await result.json()
  assert.equal(baselineId, null)
  assert.equal(runs.length, 2)
  for (const raw of runs) {
    const run = runSchema.parse(raw)
    assert.deepEqual(run, JSON.parse(await readFile(`${root}/${run.id}/run.json`, 'utf8')))
    const failed = run.status === 'failed'
    assert.deepEqual(run.flows.map(f => f.status), failed ? ['failed', 'failed', 'passed'] : ['passed', 'passed', 'passed'])
    const [checkout, total, cart] = run.flows
    assert(checkout.attempts[0].steps.find(step => step.name === 'screen vs receipt.png')?.screenshot)
    const points = checkout.attempts[0].steps.flatMap(step => step.checkpoints)
    const edited = cart.attempts[0].steps.flatMap(step => step.checkpoints)
    const receipt = total.attempts[0].steps.find(step => step.checkpoints[0]?.screenId === 'receipt')
    assert.equal(receipt?.status, failed ? 'failed' : 'passed')
    for (const flow of run.flows) {
      const captures = flow.attempts[0].steps.flatMap(step => step.checkpoints)
      assert.deepEqual(captures.map(p => [p.screenId, p.action]), [
        ['catalog', undefined], ['cart', 'Add to cart'],
        ...(flow === cart ? [['edit-quantity', 'Edit quantity'], ['cart', 'Save changes']]
          : [['checkout', 'Checkout'], ['receipt', 'Confirm']]),
      ])
      assert(captures.every(point => point.screenshot && !point.error))
    }
    assert.notEqual(edited[1].screenshot, edited[3].screenshot)
    assert.equal(points[3].name, 'Confirm')
    const { brand, motion } = points[3]
    assert.deepEqual(brand?.logos, [failed ? '/round.svg' : '/square.svg'])
    assert.equal(brand?.colors.at(-1), failed ? 'rgb(187, 62, 37)' : 'rgb(18, 117, 97)')
    assert.equal(brand?.fonts.at(-1), failed ? '700 18px/normal serif' : '700 18px/normal sans-serif')
    assert.equal(motion?.[0].durationMs, failed ? 650 : 220)
    assert.equal(motion?.[0].easing, failed ? 'ease-in' : 'ease-out')
    if (failed) {
      assert.match(checkout.attempts[0].error!, /toHaveScreenshot failed/)
      assert.match(total.attempts[0].error!, /toHaveText failed/)
    }
    for (const hash of hashes(run)) {
      const asset = await fetch(`${origin}/api/asset?hash=${hash}`)
      assert.equal(asset.status, 200)
      assert.equal(digest(new Uint8Array(await asset.arrayBuffer())), hash)
    }
    console.log(`${run.status}: verified ${root}/${run.id} (${hashes(run).size} unique PNGs)`)
  }
  const { openBoard } = await import('../server/board.ts')
  const { cards } = await (await openBoard()).list()
  const failed = runs.find((run: { status: string }) => run.status === 'failed')
  assert.deepEqual(cards.map(card => card.url).sort(), [17, 33].map(step => `/#issues?run=${failed.id}&step=${step}`))
  assert(cards.every(card => card.kind === 'Bug' && card.status === 'To do' &&
    !card.description && !card.assignee && !card.factory))
  console.log('Verified two unassigned private Board bugs with exact issue links')
} finally {
  api.close()
}
