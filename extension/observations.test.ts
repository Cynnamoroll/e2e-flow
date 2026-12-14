import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { web } from '@e2e-dev/web'
import { collectObservations, observeWeb } from './observations.ts'
import { digest } from './upload.ts'

const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
const hash = digest(image)

test('visual sampling requires explicit consent and exact safe origins', () => {
  const engine = web()
  assert.equal(observeWeb(engine), engine)
  assert.equal(observeWeb(engine, { enabled: false, allowedOrigins: [] }), engine)
  for (const allowedOrigins of [[], ['*'], ['https://*.example.test'], ['http://example.test'],
    ['file:///tmp/'], ['https://example.test/path'], ['https://example.test?flag'], ['https://example.test#flag'],
    ['https://example.test', 'https://user@example.test']]) {
    assert.throws(() => observeWeb(engine, { enabled: true, allowedOrigins }), /origin/)
  }
  const observed = observeWeb(engine, { enabled: true, allowedOrigins: ['https://example.test', 'http://[::1]:5080'] })
  assert.deepEqual(observed.capabilities, engine.capabilities)
})

test('only the exact run and attempt can supply approved labels and intact PNGs', async t => {
  const project = await mkdtemp(join(tmpdir(), 'flow-observations-'))
  t.after(() => rm(project, { recursive: true, force: true }))
  const folder = join(project, '.e2e-flow', 'observations', digest('run'), digest('attempt'))
  const bundle = join(project, 'bundle')
  await mkdir(folder, { recursive: true })
  await mkdir(bundle)
  await writeFile(join(folder, `1-Open-${hash}.png`), image)
  await writeFile(join(folder, `2-Customer name-${hash}.png`), image)
  await writeFile(join(folder, `3-Click-${hash}.png`), 'invalid')
  await writeFile(join(folder, `4-Tap-${digest('stale')}.png`), image)
  await writeFile(join(folder, `5-Back-${hash}.png`), image)
  await writeFile(join(folder, '5-Back-denied'), '')
  await writeFile(join(folder, '6-Tap-untrusted-error'), '')
  await writeFile(join(folder, `23-Select-${hash}.png`), image)
  await writeFile(join(folder, `24-Click-${hash}.png`), image)
  await symlink(join(folder, `1-Open-${hash}.png`), join(folder, `7-Check-${hash}.png`))
  await symlink(folder, join(folder, '..', digest('other')))
  assert.deepEqual(await collectObservations(project, 'attempt', bundle, 'wrong'), [])
  assert.deepEqual(await collectObservations(project, 'other', bundle, 'run'), [])
  assert.deepEqual(await readdir(bundle), [])
  const rows = await collectObservations(project, 'attempt', bundle, 'run')
  assert.deepEqual(rows, [
    { action: 'Open', screenshot: hash },
    { action: 'Click', error: 'Screenshot unavailable' },
    { action: 'Tap', error: 'Screenshot unavailable' },
    { action: 'Check', error: 'Screenshot unavailable' },
    { action: 'Select', screenshot: hash },
  ])
  assert.deepEqual(await readdir(bundle), [`${hash}.png`])
  assert.deepEqual(await readFile(join(bundle, `${hash}.png`)), image)
})
