import { createHash, createPrivateKey, createPublicKey, sign } from 'node:crypto'
import { constants } from 'node:fs'
import { open, readFile } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { parseEnv } from 'node:util'
import { runSchema, type Run } from '../shared/schema.ts'
import { uploadLifetimeSeconds, uploadMessage } from '../shared/upload-signature.ts'

export const digest = (value: Uint8Array | string) => createHash('sha256').update(value).digest('hex')
export const root = '.e2e-flow/bundles'
export async function settings() {
  let file: Record<string, string | undefined> = {}
  try { file = parseEnv(await readFile('.env.local', 'utf8')) }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
  return { ...file, ...process.env }
}

export class UploadError extends Error {}

async function signer(path: string) {
  if (!isAbsolute(path)) throw new UploadError('expected an absolute signing key path')
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = await file.stat()
    if (!stat.isFile() || stat.uid !== process.getuid?.() || stat.nlink !== 1 ||
      ![0o400, 0o600].includes(stat.mode & 0o7777) || stat.size > 4096) {
      throw new UploadError('signing key must be a private owner-only file')
    }
    const key = createPrivateKey(await file.readFile())
    if (key.asymmetricKeyType !== 'ed25519') throw new UploadError('expected an Ed25519 signing key')
    const publicKey = createPublicKey(key).export({ type: 'spki', format: 'der' }).toString('base64')
    return (origin: string, path: string, bytes: Buffer) => {
      const expires = Math.floor(Date.now() / 1000) + uploadLifetimeSeconds
      const message = uploadMessage(publicKey, origin, 'POST', path, bytes, expires)
      return `Flow-v1 ${expires}.${sign(null, message, key).toString('base64url')}`
    }
  } finally {
    await file.close()
  }
}

export function hashes(run: Run) {
  const set = new Set<string>()
  for (const flow of run.flows) for (const attempt of flow.attempts) {
    if (attempt.screenshot) set.add(attempt.screenshot)
    for (const item of attempt.observations ?? []) if (item.screenshot) set.add(item.screenshot)
    for (const step of attempt.steps) {
      if (step.screenshot) set.add(step.screenshot)
      for (const point of step.checkpoints) if (point.screenshot) set.add(point.screenshot)
    }
  }
  return set
}

export async function upload(dir: string, env: Record<string, string | undefined>, signal: AbortSignal) {
  const url = new URL(env.E2E_FLOW_URL || '')
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
  if (url.href !== `${url.origin}/` || (url.protocol !== 'https:' && !(local && url.protocol === 'http:')))
    throw new UploadError('use an HTTPS origin or loopback HTTP')
  const token = env.E2E_FLOW_UPLOAD_TOKEN
  const keyFile = env.E2E_FLOW_UPLOAD_PRIVATE_KEY_FILE
  if (keyFile !== undefined && env.E2E_FLOW_TRUSTED_HOST !== url.host) throw new UploadError('trusted host mismatch')
  const signRequest = keyFile === undefined ? undefined : await signer(keyFile)
  if (!signRequest && !token) throw new UploadError('upload token missing')
  const headers: Record<string, string> = {}
  if (!local && url.protocol === 'https:' && env.VERCEL_AUTOMATION_BYPASS_SECRET) {
    if (env.E2E_FLOW_TRUSTED_HOST !== url.host) throw new UploadError('trusted host mismatch')
    headers['x-vercel-protection-bypass'] = env.VERCEL_AUTOMATION_BYPASS_SECRET
  }
  async function send(path: string, bytes: Buffer, mime: string) {
    if (bytes.length > 4_000_000) throw new UploadError('413: exceeds 4,000,000 bytes')
    const authorization = signRequest ? signRequest(url.origin, path, bytes) : `Bearer ${token}`
    // Preserve the exact signed JSON bytes through Vercel's request parser.
    const type = signRequest ? 'application/octet-stream' : mime
    const response = await fetch(url.origin + path, {
      method: 'POST', body: new Uint8Array(bytes), redirect: 'error', signal,
      headers: { ...headers, authorization, 'content-type': type },
    })
    if (!response.ok) {
      await response.body?.cancel()
      throw new UploadError(`HTTP ${response.status}`)
    }
    return response.json()
  }
  const body = await readFile(`${dir}/run.json`)
  const run = runSchema.parse(JSON.parse(body.toString()))
  for (const hash of hashes(run)) {
    const bytes = await readFile(`${dir}/${hash}.png`)
    if (digest(bytes) !== hash) throw new UploadError('PNG digest mismatch')
    const result = await send(`/api/asset?hash=${hash}`, bytes, 'application/octet-stream')
    if (result.hash !== hash) throw new UploadError('unexpected asset response')
  }
  const result = await send('/api/runs', body, 'application/json')
  if (result.runId !== run.id) throw new UploadError('unexpected run response')
  return { boardPending: result.boardPending === true }
}

export function boardWarning(id: string) {
  return `Run uploaded. Board bugs pending; retry: node --import tsx extension/retry.ts ${id}`
}

export function reason(error: unknown) {
  return error instanceof UploadError ? error.message : 'check configuration, bundle and connectivity'
}
