import { createHash } from 'node:crypto'
import { lstatSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

// The ordered run digests include every allowed PNG hash.
const approved = {
  project: 'Kestrel', images: 118,
  hash: '4e398e5c3e08e91265105ab6c18a17b27d007286254da4621052793c7c15e0c6',
  runs: [
    ['kestrel-248', 'a7da98e08e2cf3655972dab4dc3a916295d73cb54763d2a9017b2b1d962b4af6'],
    ['kestrel-247', 'bb80b06cef2289b47ba4b0243bdf437fb5ebb4cde4a117d832ef71b14041dc4a'],
  ],
}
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
check(digest(bytes) === approved.hash, 'Public history differs from the reviewed sample')
const { runs, baselineId } = JSON.parse(bytes)
check(runs.length === approved.runs.length && baselineId === approved.runs[1][0], 'Unexpected demo baseline or run count')
const images = new Set()
for (const [index, [id, hash]] of approved.runs.entries()) {
  const run = runs[index]
  check(run.id === id && run.project === approved.project && digest(JSON.stringify(run)) === hash,
    `Unapproved ${approved.project} run`)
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
check(images.size === approved.images, 'Unexpected demo screenshot count')
inventory(assets, new Set(Array.from(images, hash => `${hash}.png`)))
let total = 0
for (const hash of images) {
  const png = readFileSync(join(assets, `${hash}.png`))
  check(png.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' && digest(png) === hash &&
    png.readUInt32BE(16) === 900 && png.readUInt32BE(20) === 600,
    'Invalid or altered demo screenshot')
  total += png.length
}
console.log(`Verified ${runs.length} ${approved.project} runs, ${images.size} PNGs (${total} bytes) and baseline ${baselineId}`)
