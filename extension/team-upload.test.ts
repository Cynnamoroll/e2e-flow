import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash, generateKeyPairSync, verify } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:https'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test, type TestContext } from 'node:test'
import { promisify } from 'node:util'
import { root, upload } from './upload.ts'

const exec = promisify(execFile)
const hash = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex')
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
const id = 'retry-1'
const project = 'paper-shop'
const prefix = `/api/p/${project}`

async function fixture(t: TestContext) {
  const cwd = await mkdtemp(join(tmpdir(), 'team-upload-'))
  t.after(() => rm(cwd, { recursive: true, force: true }))
  const dir = join(cwd, root, id)
  await mkdir(dir, { recursive: true })
  await symlink(resolve('node_modules'), join(cwd, 'node_modules'), 'dir')
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const key = join(cwd, 'runner.pem')
  await writeFile(key, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 })
  const env: NodeJS.ProcessEnv = {
    NODE_ENV: 'test', E2E_FLOW_PROJECT: project, E2E_FLOW_UPLOAD_PRIVATE_KEY_FILE: key,
    E2E_FLOW_UPLOAD_TOKEN: 'never-transmit', VERCEL_AUTOMATION_BYPASS_SECRET: 'never-transmit',
  }
  const manifest = async (assets: string[] = []) => {
    const data = JSON.stringify({
      version: 1, id, project, startedAt: '2026-01-01T00:00:00Z', durationMs: 1, status: 'failed',
      flows: [{ id: 'save', name: 'Save', status: 'failed', attempts: [{
        status: 'failed', durationMs: 1, screenshot: assets[0],
        steps: assets.map(screenshot => ({ name: 'Click', status: 'failed', durationMs: 1, screenshot, checkpoints: [] })),
      }] }],
    }, null, 2)
    await writeFile(join(dir, 'run.json'), data)
    return data
  }
  return { cwd, dir, env, manifest, publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'), key: publicKey }
}

test('team mode rejects insecure destinations, bad scope and mismatched bundle IDs before networking', async t => {
  const { dir, env, manifest } = await fixture(t)
  await manifest()
  env.E2E_FLOW_URL = 'https://127.0.0.1:1'
  env.E2E_FLOW_TRUSTED_HOST = '127.0.0.1:1'
  const attempt = (extra: Record<string, string | undefined>, expectedId = id) =>
    upload(dir, { ...env, ...extra }, AbortSignal.timeout(5000), expectedId)
  await assert.rejects(attempt({ E2E_FLOW_URL: 'http://127.0.0.1:1' }), /HTTPS/)
  await assert.rejects(attempt({ E2E_FLOW_URL: 'https://127.0.0.1:1/p/paper-shop' }), /origin/)
  await assert.rejects(attempt({ E2E_FLOW_TRUSTED_HOST: '127.0.0.1' }), /trusted host/)
  await assert.rejects(attempt({ E2E_FLOW_UPLOAD_PRIVATE_KEY_FILE: undefined }), /signing key required/)
  assert.deepEqual(JSON.parse(await readFile(join(dir, 'delivery.json'), 'utf8')), { runId: id, status: 'failed' })
  for (const value of ['', 'Upper', '../other', 'project?key', 'a'.repeat(49)]) {
    await assert.rejects(attempt({ E2E_FLOW_PROJECT: value }), /invalid team project/)
  }
  await assert.rejects(attempt({ E2E_FLOW_PROJECT: 'other' }), /project mismatch/)
  await assert.rejects(attempt({}, 'wrong'), /run ID mismatch/)
})

test('upload-only recovery signs the exact scoped requests and reuses verified assets across processes', async t => {
  const { cwd, dir, env, manifest, publicKey, key } = await fixture(t)
  const cert = join(cwd, 'cert.pem')
  const tlsKey = join(cwd, 'tls.pem')
  await exec('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
    '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1', '-keyout', tlsKey, '-out', cert])
  const known = Array.from({ length: 100 }, (_, n) => hash(`verified-${n}`))
  const present = new Set(known)
  const digest = hash(png)
  const body = await manifest([digest, ...known, digest])
  await writeFile(join(dir, `${digest}.png`), png)
  const requests: string[] = []
  const batches: string[][] = []
  const uploads: Buffer[] = []
  const runs: string[] = []
  let mode = 'interrupted'
  const server = createServer({ cert: await readFile(cert), key: await readFile(tlsKey) }, async (req, res) => {
    const path = req.url!
    requests.push(path)
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const bytes = Buffer.concat(chunks)
    assert.equal(req.method, 'POST')
    assert.equal(req.headers['x-vercel-protection-bypass'], undefined)
    assert.equal(req.headers.cookie, undefined)
    assert.equal(req.headers['content-type'], 'application/octet-stream')
    const signed = /^Flow-v1 (\d+)\.([\w-]+)$/.exec(req.headers.authorization ?? '')
    assert(signed)
    const expires = Number(signed[1])
    assert(expires > Math.floor(Date.now() / 1000))
    const message = JSON.stringify(['e2e-flow-upload-v1', publicKey, env.E2E_FLOW_URL, 'POST', path, hash(bytes), expires])
    assert(verify(null, Buffer.from(message), key, Buffer.from(signed[2], 'base64url')))
    if (path === `${prefix}/assets/missing`) {
      const { hashes } = JSON.parse(bytes.toString()) as { hashes: string[] }
      assert(hashes.length > 0 && hashes.length <= 100)
      batches.push(hashes)
      if (mode === 'revoked') return res.writeHead(403).end('private error')
      if (mode === 'redirect') return res.writeHead(307, { location: '/wrong-project' }).end()
      if (mode === 'foreign') return res.end(JSON.stringify({ missing: [known.at(-1)] }))
      if (mode === 'duplicate') return res.end(JSON.stringify({ missing: [digest, digest] }))
      if (mode === 'malformed') return res.end('{}')
      res.end(JSON.stringify({ missing: hashes.filter(item => !present.has(item)) }))
    } else if (path === `${prefix}/asset?hash=${digest}`) {
      uploads.push(bytes)
      present.add(digest)
      if (mode === 'interrupted') return res.destroy()
      res.end(JSON.stringify({ hash: digest }))
    } else {
      assert.equal(path, `${prefix}/runs`)
      runs.push(bytes.toString())
      res.end(JSON.stringify({ runId: id, boardPending: mode === 'pending', url: 'https://untrusted.invalid/' }))
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.close() })
  const address = server.address()
  assert(address && typeof address !== 'string')
  env.NODE_EXTRA_CA_CERTS = cert
  env.E2E_FLOW_TRUSTED_HOST = `127.0.0.1:${address.port}`
  env.E2E_FLOW_URL = `https://${env.E2E_FLOW_TRUSTED_HOST}`
  const url = `${env.E2E_FLOW_URL}/p/${project}#runs?run=${id}`
  const retry = () => exec(process.execPath, ['--import', 'tsx', resolve('extension/retry.ts'), id], { cwd, env })
  const cli = () => exec(process.execPath, ['--import', 'tsx', resolve('extension/cli.ts'), 'retry', id], { cwd, env })
  const receipt = async () => JSON.parse(await readFile(join(dir, 'delivery.json'), 'utf8'))
  await assert.rejects(retry(), { code: 1, stderr: /Bundle retained/ })
  assert.deepEqual(await receipt(), { runId: id, status: 'failed' })
  assert.deepEqual(uploads, [png])
  assert.deepEqual(runs, [])
  assert.equal(await readFile(join(dir, 'run.json'), 'utf8'), body)
  assert.deepEqual(await readFile(join(dir, `${digest}.png`)), png)
  mode = 'pending'
  await assert.rejects(cli(), { code: 1, stdout: `Run: ${url}\n`, stderr: /Board bugs pending; retry: e2e-flow retry retry-1/ })
  assert.deepEqual(await receipt(), { runId: id, status: 'pending', url })
  mode = 'ready'
  assert.deepEqual(await retry(), { stdout: `Run: ${url}\nUploaded ${id}\n`, stderr: '' })
  assert.deepEqual(await receipt(), { runId: id, status: 'uploaded', url })
  assert.equal((await stat(join(dir, 'delivery.json'))).mode & 0o777, 0o600)
  assert.deepEqual(uploads, [png])
  assert.deepEqual(runs, [body, body])
  assert.deepEqual(batches.slice(-2).flat(), [digest, ...known])
  for (mode of ['revoked', 'redirect', 'foreign', 'duplicate', 'malformed']) {
    const count = requests.length
    await assert.rejects(retry(), { code: 1, stderr: /Bundle retained/ })
    assert.deepEqual(await receipt(), { runId: id, status: 'failed' })
    assert.deepEqual(requests.slice(count), [`${prefix}/assets/missing`])
  }
  mode = 'ready'
  present.delete(digest)
  await writeFile(join(dir, `${digest}.png`), 'damaged')
  await assert.rejects(retry(), { code: 1, stderr: /PNG digest mismatch/ })
  assert.deepEqual(uploads, [png])
  assert.deepEqual(runs, [body, body])
  await writeFile(join(dir, `${digest}.png`), png)
  assert.deepEqual(await cli(), { stdout: `Run: ${url}\nUploaded ${id}\n`, stderr: '' })
  assert.deepEqual(uploads, [png, png])
  assert.deepEqual(runs, [body, body, body])
  assert.deepEqual(await receipt(), { runId: id, status: 'uploaded', url })
  assert.deepEqual((await readdir(dir)).sort(), [`${digest}.png`, 'delivery.json', 'run.json'].sort())
})
