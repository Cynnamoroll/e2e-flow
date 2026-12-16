import { z } from 'zod'
import { hashSchema, runSchema } from '../../../shared/schema.ts'
import type { Provider, Service, TestRequest, TestResult } from './contracts.ts'
import { checkText, treeDigest } from './patch.ts'

const label = z.string().min(1).max(256).regex(/^[^\x00-\x1f\x7f]+$/)
const dimension = z.int().positive().max(4096)
const id = z.uuidv4()
const base = z.string().regex(/^[a-f0-9]{40}$/)
export const projectName = z.string().regex(/^[a-z][a-z0-9-]{0,47}$/)
export const testPolicy = z.strictObject({
  recipe: label, image: label.regex(/^[a-z0-9][a-z0-9._/-]*@sha256:[0-9a-f]{64}$/),
  browser: z.literal('chromium'), viewport: z.strictObject({ width: dimension, height: dimension }),
  seconds: z.int().min(1).max(600),
  tests: z.array(z.strictObject({ testId: label, targetId: label })).min(1).max(64)
    .refine(tests => new Set(tests.map(test => JSON.stringify(test))).size === tests.length),
})
const request = z.strictObject({
  id, project: projectName, base, policy: testPolicy,
  source: z.strictObject({
    tree: hashSchema, files: z.array(z.strictObject({ path: label, text: z.string().max(8192) })).min(1).max(16),
  }),
})
export function parseRequest(value: unknown): TestRequest {
  const parsed = request.parse(value)
  const { files, tree } = parsed.source
  if (treeDigest(files) !== tree || new Set(files.map(file => file.path)).size !== files.length) {
    throw new Error('Source identity mismatch')
  }
  files.forEach(file => checkText(file.text))
  return parsed
}

export const testResult = z.strictObject({
  id, base, tree: hashSchema, policy: testPolicy, run: runSchema,
  assets: z.record(hashSchema, z.string().max(5_333_336)),
})
const reply = z.discriminatedUnion('state', [
  z.strictObject({ id, state: z.enum(['missing', 'pending', 'failed', 'cancelled']) }),
  z.strictObject({ id, state: z.literal('complete'), result: testResult }),
])

async function read(response: Response) {
  const reader = response.body?.getReader()
  if (!reader || !response.ok || !/^application\/json(?:;|$)/i.test(response.headers.get('content-type') ?? '')) {
    await reader?.cancel()
    throw new Error()
  }
  const parts: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    if ((size += value.byteLength) > 32_000_000) {
      await reader.cancel()
      throw new Error()
    }
    parts.push(value)
  }
  return reply.parse(JSON.parse(new TextDecoder('utf8', { fatal: true }).decode(Buffer.concat(parts))))
}

export function sandbox({ url, token }: Service): Provider<TestRequest, TestResult> {
  const port = /^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})\/?$/.exec(url)?.[1]
  if (!port || Number(port) > 65535 || !/^[!-~]{32,512}$/.test(token)) {
    throw new Error('Expected a loopback verifier endpoint and private service token.')
  }
  async function send(method: 'POST' | 'GET' | 'DELETE', key: string, signal: AbortSignal, input?: TestRequest) {
    try {
      id.parse(key)
      signal.throwIfAborted()
      const { id: returned, ...job } = await read(await fetch(new URL(`/jobs/${key}`, url), {
        method, signal, redirect: 'error',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: input && JSON.stringify(parseRequest(input)),
      }))
      if (returned !== key || (job.state === 'complete' && job.result.id !== key)) throw new Error()
      return job
    } catch {
      throw new Error('Could not confirm verifier job status.')
    }
  }
  return {
    start: (input, signal) => send('POST', input.id, signal, input),
    status: (key, signal) => send('GET', key, signal),
    async cancel(key, signal) { await send('DELETE', key, signal) },
  }
}
