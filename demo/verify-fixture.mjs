import { createHash } from 'node:crypto'
import { lstatSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

// These digests pin the reviewed Paper Shop manifests, including every allowed PNG hash.
const approved = [
  ['75530151-9e1a-4f4d-aa52-2eca16cf5f6d', 'a6be0e1e68b814a225caef37e753be46081555306d7ef64b5d7607a5e59c48a2'],
  ['d3d0d106-63e9-4d7f-9fbf-405030c4bf2c', 'bf319a832badaa737501548a1c2af6d0f70d773d5d44072cee18c4667d3d9990'],
]
const digest = data => createHash('sha256').update(data).digest('hex')
const fixture = join(import.meta.dirname, 'fixture')
const publicDir = join(import.meta.dirname, 'public')
const assets = join(publicDir, 'demo-assets')

function check(ok, message) {
  if (!ok) throw new Error(message)
}

function inventory(dir, allowed) {
  const entries = readdirSync(dir, { withFileTypes: true })
  check(entries.length === allowed.size && entries.every(e => e.isFile() && allowed.has(e.name)),
    'Missing, unexpected or linked demo fixture files')
}

for (const dir of [fixture, publicDir, assets]) {
  check(lstatSync(dir).isDirectory(), 'Expected a regular demo directory')
}
inventory(fixture, new Set(['history.json']))
const bytes = readFileSync(join(fixture, 'history.json'))
// Check bytes before parsing so malformed or private input never appears in parser diagnostics.
check(digest(bytes) === '48d141da2070b5edeed081852c59a134f580a8db5126740961c91be5621f10da',
  'Public history differs from the reviewed sample')
const { runs, baselineId } = JSON.parse(bytes)
check(runs.length === approved.length && baselineId === approved[1][0], 'Unexpected demo baseline or run count')

const images = new Set()
for (const [index, [id, hash]] of approved.entries()) {
  const run = runs[index]
  check(run.id === id && run.project === 'Paper Shop' && digest(JSON.stringify(run)) === hash,
    'Unapproved Paper Shop run')
  JSON.stringify(run, (key, value) => {
    if (typeof value === 'string') {
      check(!/https?:\/\/|\/(?:home|Users|tmp)\/|@|Bearer\s|PRIVATE KEY/i.test(value),
        'Unexpected address, path or credential in demo data')
    }
    if (key === 'screenshot') {
      check(/^[0-9a-f]{64}$/.test(value), 'Invalid demo screenshot hash')
      images.add(value)
    }
    return value
  })
}
check(images.size === 14, 'Unexpected demo screenshot count')
inventory(assets, new Set(Array.from(images, hash => `${hash}.png`)))
for (const hash of images) {
  const png = readFileSync(join(assets, `${hash}.png`))
  check(png.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' && digest(png) === hash,
    'Invalid or altered demo screenshot')
}
console.log(`Verified ${runs.length} Paper Shop runs, ${images.size} PNGs and baseline ${baselineId}`)
