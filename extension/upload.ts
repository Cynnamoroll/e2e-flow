import { createHash, createPrivateKey, createPublicKey, randomUUID, sign } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, open, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { basename, isAbsolute, resolve } from 'node:path'
import { parseEnv } from 'node:util'
import { runIdSchema, runSchema, type Run } from '../shared/schema.ts'
import { uploadLifetimeSeconds, uploadMessage } from '../shared/upload-signature.ts'
import { ConnectionError, readRegularFileStrict, resolveGuidedUpload, type TeamTarget } from './connection.ts'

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

type Delivery = { boardPending: boolean; url?: string; receiptError?: string }
const batchSize = 100

async function receipt(dir: string, runId: string, result?: Delivery, mode?: 'team-guided') {
  const status = !result ? 'failed' : result.boardPending ? 'pending' : 'uploaded'
  const dest = `${dir}/delivery.json`
  const existing = await lstat(dest).catch(error => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  })
  if (existing && (!existing.isFile() || existing.isSymbolicLink() || existing.nlink !== 1)) {
    throw new UploadError('refusing to overwrite linked or non-regular delivery.json')
  }
  const temporary = `${dir}/.delivery-${randomUUID()}.tmp`
  try {
    await writeFile(temporary, JSON.stringify({ runId, status, url: result?.url, ...(mode ? { mode } : {}) }), { mode: 0o600, flag: 'wx' })
    await rename(temporary, dest)
  } catch (error) {
    await unlink(temporary).catch(() => {})
    throw error
  }
}

export async function uploadGuided(
  dir: string,
  projectRoot: string,
  signal: AbortSignal,
  expectedId?: string,
  expectedTarget?: TeamTarget,
  processEnv: Record<string, string | undefined> = process.env,
): Promise<Delivery> {
  let runId = expectedId
  let result: Delivery | undefined
  let uploadError: unknown
  try {
    const manifestPath = resolve(dir, 'run.json')
    let body: Buffer
    try {
      body = await readRegularFileStrict(manifestPath, { maxBytes: 4_000_000 })
    } catch {
      throw new UploadError('bundle manifest is missing, linked, or unreadable')
    }
    const run = runSchema.parse(JSON.parse(body.toString()))
    runId ??= run.id
    if (run.id !== runId) throw new UploadError('bundle run ID mismatch')
    let resolved
    try {
      resolved = await resolveGuidedUpload(projectRoot, dir, runId, body, expectedTarget, processEnv)
    } catch (error) {
      if (error instanceof ConnectionError) throw new UploadError(error.message)
      throw new UploadError('guided Team connection or binding is invalid')
    }
    if (run.project !== resolved.binding.project) throw new UploadError('bundle project mismatch')
    result = await deliver(dir, resolved.env, signal, body, run)
  } catch (error) {
    uploadError = error
  }
  let receiptError: string | undefined
  const id = runIdSchema.safeParse(runId ?? basename(dir)).data
  const dirExists = await lstat(dir).then(info => info.isDirectory() && !info.isSymbolicLink(), () => false)
  if (id && dirExists) {
    try {
      await receipt(dir, id, result, 'team-guided')
    } catch {
      receiptError = 'failed to update delivery.json; any existing receipt may be stale'
    }
  }
  if (uploadError) {
    if (receiptError) {
      throw new UploadError(`${reason(uploadError)}; ${receiptError}`)
    }
    throw uploadError
  }
  return receiptError ? { ...result!, receiptError } : result!
}

export async function upload(dir: string, env: Record<string, string | undefined>, signal: AbortSignal, expectedId?: string): Promise<Delivery> {
  let runId = expectedId
  let result: Delivery | undefined
  try {
    const body = await readFile(`${dir}/run.json`)
    const run = runSchema.parse(JSON.parse(body.toString()))
    runId ??= run.id
    if (run.id !== runId) throw new UploadError('bundle run ID mismatch')
    result = await deliver(dir, env, signal, body, run)
    return result
  } finally {
    if (env.E2E_FLOW_PROJECT !== undefined) {
      const id = runIdSchema.safeParse(runId ?? basename(dir)).data
      if (id) await receipt(dir, id, result)
    }
  }
}

async function deliver(dir: string, env: Record<string, string | undefined>, signal: AbortSignal, body: Buffer, run: Run): Promise<Delivery> {
  const url = new URL(env.E2E_FLOW_URL || '')
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
  if (url.href !== `${url.origin}/` || (url.protocol !== 'https:' && !(local && url.protocol === 'http:')))
    throw new UploadError('use an HTTPS origin or loopback HTTP')
  const project = env.E2E_FLOW_PROJECT
  const token = env.E2E_FLOW_UPLOAD_TOKEN
  const keyFile = env.E2E_FLOW_UPLOAD_PRIVATE_KEY_FILE
  if (project !== undefined) {
    if (!/^[a-z][a-z0-9-]{0,47}$/.test(project)) throw new UploadError('invalid team project')
    if (run.project !== project) throw new UploadError('bundle project mismatch')
    if (url.protocol !== 'https:' || (env.E2E_FLOW_URL !== url.origin && env.E2E_FLOW_URL !== `${url.origin}/`))
      throw new UploadError('team uploads require an HTTPS origin')
    if (!keyFile) throw new UploadError('team signing key required')
  }
  if (keyFile !== undefined && env.E2E_FLOW_TRUSTED_HOST !== url.host) throw new UploadError('trusted host mismatch')
  const signRequest = keyFile === undefined ? undefined : await signer(keyFile)
  if (!signRequest && !token) throw new UploadError('upload token missing')
  const headers: Record<string, string> = {}
  if (project === undefined && !local && url.protocol === 'https:' && env.VERCEL_AUTOMATION_BYPASS_SECRET) {
    if (env.E2E_FLOW_TRUSTED_HOST !== url.host) throw new UploadError('trusted host mismatch')
    headers['x-vercel-protection-bypass'] = env.VERCEL_AUTOMATION_BYPASS_SECRET
  }
  const prefix = project === undefined ? '/api' : `/api/p/${project}`
  async function send(endpoint: string, bytes: Buffer, mime: string) {
    const path = prefix + endpoint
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
  if (body.length > 4_000_000) throw new UploadError('413: exceeds 4,000,000 bytes')
  const assets = [...hashes(run)]
  for (let start = 0; start < assets.length; start += batchSize) {
    const batch = assets.slice(start, start + batchSize)
    let needed = batch
    if (project !== undefined) {
      const response = await send('/assets/missing', Buffer.from(JSON.stringify({ hashes: batch })), 'application/json')
      const missing: unknown = response?.missing
      if (!Array.isArray(missing) || missing.length > batch.length || new Set(missing).size !== missing.length ||
        missing.some(hash => !batch.includes(hash))) throw new UploadError('unexpected missing asset response')
      needed = missing
    }
    for (const hash of needed) {
      const bytes = await readFile(`${dir}/${hash}.png`)
      if (digest(bytes) !== hash) throw new UploadError('PNG digest mismatch')
      const result = await send(`/asset?hash=${hash}`, bytes, 'application/octet-stream')
      if (result.hash !== hash) throw new UploadError('unexpected asset response')
    }
  }
  const result = await send('/runs', body, 'application/json')
  if (result.runId !== run.id) throw new UploadError('unexpected run response')
  const boardPending = result.boardPending === true
  if (project === undefined) return { boardPending }
  return { boardPending, url: `${url.origin}/p/${project}#runs?run=${run.id}` }
}

export function boardWarning(id: string, command = 'node --import tsx extension/retry.ts') {
  return `Run uploaded. Board bugs pending; retry: ${command} ${id}`
}

export function reason(error: unknown) {
  return error instanceof UploadError || error instanceof ConnectionError
    ? error.message
    : 'check configuration, bundle and connectivity'
}
