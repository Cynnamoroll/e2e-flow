import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { parseEnv } from 'node:util'
import { runSchema, type Run } from '../shared/schema.ts'

export const digest = (value: Uint8Array | string) => createHash('sha256').update(value).digest('hex')
export const root = '.e2e-flow/bundles'
export async function settings() {
  let file: NodeJS.ProcessEnv = {}
  try { file = parseEnv(await readFile('.env.local', 'utf8')) }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
  return { ...file, ...process.env }
}

export class UploadError extends Error {}

export function hashes(run: Run) {
  const set = new Set<string>()
  for (const flow of run.flows) for (const attempt of flow.attempts) {
    if (attempt.screenshot) set.add(attempt.screenshot)
    for (const step of attempt.steps) {
      if (step.screenshot) set.add(step.screenshot)
      for (const point of step.checkpoints) if (point.screenshot) set.add(point.screenshot)
    }
  }
  return set
}

export async function upload(dir: string, env: NodeJS.ProcessEnv, signal: AbortSignal) {
  const url = new URL(env.E2E_FLOW_URL || '')
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
  if (url.href !== `${url.origin}/` || (url.protocol !== 'https:' && !(local && url.protocol === 'http:')))
    throw new UploadError('use an HTTPS origin or loopback HTTP')
  const token = env.E2E_FLOW_UPLOAD_TOKEN
  if (!token) throw new UploadError('upload token missing')
  const headers: Record<string, string> = { authorization: `Bearer ${token}` }
  if (!local && url.protocol === 'https:' && env.VERCEL_AUTOMATION_BYPASS_SECRET) {
    if (env.E2E_FLOW_TRUSTED_HOST !== url.host) throw new UploadError('trusted host mismatch')
    headers['x-vercel-protection-bypass'] = env.VERCEL_AUTOMATION_BYPASS_SECRET
  }
  async function send(path: string, bytes: Buffer, mime: string) {
    if (bytes.length > 4_000_000) throw new UploadError('413: exceeds 4,000,000 bytes')
    const response = await fetch(url.origin + path, {
      method: 'POST', body: new Uint8Array(bytes), redirect: 'error', signal,
      headers: { ...headers, 'content-type': mime },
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
}

export function reason(error: unknown) {
  return error instanceof UploadError ? error.message : 'check configuration, bundle and connectivity'
}
