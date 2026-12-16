import { createPrivateKey, sign } from 'node:crypto'
import { z } from 'zod'
import type { GitHubConfig } from './contracts.ts'
import { checkPaths } from './patch.ts'

export const oid = z.string().regex(/^[0-9a-f]{40}$/).refine(id => !/^0+$/.test(id))
const id = z.int().positive()
const repo = z.object({ id, full_name: z.string(), private: z.literal(true) })
const installation = z.object({
  id, app_id: id, app_slug: z.string().regex(/^[\w-]+$/),
  repository_selection: z.literal('selected'), suspended_at: z.null(),
})
const grant = z.object({
  token: z.string().min(1).max(8192).regex(/^[!-~]+$/), expires_at: z.iso.datetime(),
  permissions: z.record(z.string(), z.string()), repositories: z.array(repo).length(1),
})
const ref = z.object({ ref: z.string(), object: z.object({ type: z.literal('commit'), sha: oid }) })
const encode = (payload: unknown) => Buffer.from(JSON.stringify(payload)).toString('base64url')

export function check(condition: unknown): asserts condition {
  if (!condition) throw new Error('GitHub repository, grant or source did not match.')
}

async function read(response: Response, created: boolean) {
  if (response.status !== (created ? 201 : 200) || response.redirected ||
      !/^application\/json(?:;|$)/i.test(response.headers.get('content-type') ?? '') || !response.body) {
    await response.body?.cancel()
    throw new Error('Unexpected GitHub response.')
  }
  let size = 0
  const chunks: Uint8Array[] = []
  const reader = response.body.getReader()
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      size += value.byteLength
      check(size <= 1_048_576)
      chunks.push(value)
    }
  } finally {
    await reader.cancel()
  }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))) as unknown
}

type Mode = 'source' | 'publish' | 'reconcile'
export type Client = Awaited<ReturnType<ReturnType<typeof clientFactory>>>

export function clientFactory(config: GitHubConfig, send: typeof fetch) {
  const { appId, installationId, repositoryId, repository, branch } = config
  checkPaths(config)
  check([appId, installationId, repositoryId].every(value => id.safeParse(value).success))
  check(/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[\w-][\w.-]{0,99}$/.test(repository) &&
    !repository.includes('..') && !/\.git$/i.test(repository))
  check(branch.length <= 200 && branch.split('/').every(part =>
    /^[\w][\w.-]*$/.test(part) && !part.includes('..') && !part.endsWith('.') && !part.endsWith('.lock')))
  const key = createPrivateKey(config.privateKey)
  check(key.asymmetricKeyType === 'rsa' && (key.asymmetricKeyDetails?.modulusLength ?? 0) >= 2048)
  const root = `/repos/${repository}`
  function sameRepo(value: z.infer<typeof repo>) {
    check(value.id === repositoryId && value.full_name === repository)
  }

  return async function connect(mode: Mode, signal: AbortSignal, guard?: () => void) {
    check(mode === 'source' || config.publish === true)
    check(mode !== 'publish' || typeof guard === 'function')
    async function request<T>(path: string, auth: string, schema: z.ZodType<T>, data?: unknown) {
      const body = JSON.stringify(data)
      const headers = {
        accept: 'application/vnd.github+json', authorization: `Bearer ${auth}`,
        'content-type': 'application/json', 'user-agent': 'e2e-flow-repairs',
        'x-github-api-version': '2026-03-10',
      }
      const deadline = AbortSignal.any([signal, AbortSignal.timeout(15_000)])
      deadline.throwIfAborted()
      if (body) guard?.()
      try {
        const response = await send('https://api.github.com' + path, {
          method: body ? 'POST' : 'GET', redirect: 'error', cache: 'no-store', headers, body, signal: deadline,
        })
        const result = await read(response, !!body)
        deadline.throwIfAborted()
        return schema.parse(result)
      } catch {
        throw new Error('Could not confirm GitHub response.')
      }
    }
    const now = Math.floor(Date.now() / 1000)
    const payload = encode({ alg: 'RS256', typ: 'JWT' }) + '.' + encode({ iat: now - 60, exp: now + 540, iss: appId })
    const jwt = payload + '.' + sign('RSA-SHA256', Buffer.from(payload), key).toString('base64url')
    const app = await request(`${root}/installation`, jwt, installation)
    check(app.id === installationId && app.app_id === appId)
    const scope = mode === 'publish' ? 'write' : 'read'
    const permissions: Record<string, string> = { contents: scope }
    if (mode !== 'source') permissions.pull_requests = scope
    const access = await request(`/app/installations/${installationId}/access_tokens`, jwt, grant,
      { repository_ids: [repositoryId], permissions })
    const expires = Date.parse(access.expires_at)
    check(expires > Date.now() && expires <= Date.now() + 3_660_000)
    sameRepo(access.repositories[0])
    check(Object.entries(permissions).every(([name, scope]) => access.permissions[name] === scope) &&
      Object.entries(access.permissions).every(([name, scope]) =>
        (name === 'metadata' && scope === 'read') || permissions[name] === scope))
    const get = <T>(path: string, schema: z.ZodType<T>) => request(root + path, access.token, schema)
    async function post<T>(path: string, schema: z.ZodType<T>, data: unknown) {
      check(mode === 'publish')
      return request(root + path, access.token, schema, data)
    }
    async function head(name = branch) {
      sameRepo(await get('', repo))
      const result = await get(`/git/ref/heads/${name}`, ref)
      check(result.ref === `refs/heads/${name}`)
      return result.object.sha
    }
    return { get, post, head, bot: app.app_slug + '[bot]' }
  }
}
