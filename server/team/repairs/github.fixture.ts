import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, verify } from 'node:crypto'
import type { GitHubConfig } from './contracts.ts'

const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const repository = 'synthetic/checkout'
const repo = { id: 100, full_name: repository, private: true }
const user = { id: 701, login: 'repair-fixture[bot]', type: 'Bot' }
const path = 'src/receipt.json'
const prefix = `/repos/${repository}`
const sha = 'a'.repeat(40)
const base = 'b'.repeat(40)

function object(kind: string, body: Buffer) {
  return createHash('sha1').update(`${kind} ${body.length}\0`).update(body).digest('hex')
}
const readme = object('blob', Buffer.from('untouched\n'))

function inventory(text: string) {
  const bytes = Buffer.from(text)
  const receipt = object('blob', bytes)
  const src = object('tree', Buffer.concat([Buffer.from('100644 receipt.json\0'), Buffer.from(receipt, 'hex')]))
  const root = object('tree', Buffer.concat([
    Buffer.from('100644 README\0'), Buffer.from(readme, 'hex'), Buffer.from('40000 src\0'), Buffer.from(src, 'hex'),
  ]))
  return { bytes, receipt, src, root }
}

type Call = { method: string; path: string; body?: Record<string, unknown> }

export function syntheticGitHub(text = '{"total":"$42.00","accent":"#2563eb"}\n') {
  const config: GitHubConfig = {
    repository, repositoryId: repo.id, installationId: 202, appId: 303, branch: 'main',
    privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    files: [path], editable: [path], publish: true,
  }
  const calls: Call[] = []
  const state = { head: base, ref: '', message: '', root: '', pr: false, ancestor: true }
  const { bytes, receipt, src, root } = inventory(text)

  const send: typeof fetch = async (url, init) => {
    assert(init && typeof url === 'string')
    const { method, headers, signal, redirect, body } = init
    const request = new URL(url)
    assert.equal(request.origin, 'https://api.github.com')
    assert.equal(redirect, 'error')
    assert.equal(signal?.aborted, false)
    assert(method === 'GET' || method === 'POST')
    const data = body && JSON.parse(String(body))
    const route = request.pathname.replace(prefix, '')
    calls.push({ path: route, method, body: data })
    const auth = new Headers(headers).get('authorization')!
    const ok = (value: unknown) => Response.json(value, { status: method === 'POST' ? 201 : 200 })
    if (route === '/installation' || route === '/app/installations/202/access_tokens') {
      const [header, payload, signature] = auth.slice('Bearer '.length).split('.')
      assert(verify('RSA-SHA256', Buffer.from(`${header}.${payload}`), publicKey, Buffer.from(signature, 'base64url')))
      const { iss, exp, iat } = JSON.parse(Buffer.from(payload, 'base64url').toString())
      assert(iss === 303 && exp - iat <= 600 && iat <= Date.now() / 1000 && exp > Date.now() / 1000)
      if (route === '/installation') return ok({
        id: 202, app_id: 303, app_slug: 'repair-fixture', suspended_at: null, repository_selection: 'selected',
      })
      assert.deepEqual(data.repository_ids, [100])
      const scope = data.permissions.contents
      assert(scope === 'read' || scope === 'write')
      assert.deepEqual(data.permissions, data.permissions.pull_requests
        ? { contents: scope, pull_requests: scope } : { contents: 'read' })
      return ok({
        token: `fixture-${scope}`, expires_at: new Date(Date.now() + 3600_000).toISOString(),
        permissions: { ...data.permissions, metadata: 'read' }, repositories: [repo],
      })
    }
    assert(request.pathname.startsWith(prefix))
    assert(auth === 'Bearer fixture-write' || (method === 'GET' && auth === 'Bearer fixture-read'))
    if (route === '') return ok(repo)
    if (route === '/git/ref/heads/main') return ok({ ref: 'refs/heads/main', object: { type: 'commit', sha: state.head } })
    if (route === `/compare/${base}...${state.head}`) return ok({
      base_commit: { sha: base }, merge_base_commit: { sha: base }, status: state.ancestor ? 'ahead' : 'diverged',
    })
    if (route === `/git/commits/${base}`) return ok({ sha: base, tree: { sha: root } })
    if (route === `/git/trees/${root}`) return ok({ sha: root, truncated: false, tree: [
      { path: 'README', sha: readme, type: 'blob', mode: '100644', size: 10 },
      { path: 'src', sha: src, type: 'tree', mode: '040000' },
    ] })
    if (route === `/git/trees/${src}`) return ok({ sha: src, truncated: false, tree: [
      { path: 'receipt.json', sha: receipt, type: 'blob', mode: '100644', size: bytes.length },
    ] })
    if (route === `/git/blobs/${receipt}`) return ok({
      sha: receipt, content: bytes.toString('base64') + '\n', size: bytes.length, encoding: 'base64',
    })
    if (route === '/pulls' && method === 'GET') {
      assert.equal(request.searchParams.get('state'), 'all')
      assert(request.searchParams.get('head')?.startsWith('synthetic:e2e-flow/repair-'))
      return ok(state.pr ? [{ number: 17 }] : [])
    }
    if (route.startsWith('/git/matching-refs/heads/')) return ok(state.ref ? [{ ref: state.ref }] : [])
    if (route === '/git/trees') {
      assert.equal(data.base_tree, root)
      assert.deepEqual(data.tree, [{ path, content: data.tree[0].content, type: 'blob', mode: '100644' }])
      state.root = inventory(data.tree[0].content).root
      return ok({ sha: state.root })
    }
    if (route === '/git/commits') {
      assert.deepEqual(data.parents, [base])
      assert.equal(data.tree, state.root)
      state.message = data.message
      return ok({ sha })
    }
    if (route === `/commits/${sha}`) return ok({
      sha, parents: [{ sha: base }], commit: { message: state.message, tree: { sha: state.root } },
      author: user, committer: user,
    })
    if (route === '/git/refs') {
      assert(!state.ref && data.sha === sha && data.ref.startsWith('refs/heads/e2e-flow/repair-'))
      state.ref = data.ref
    }
    if (route === '/git/refs' || (state.ref && route === `/git/${state.ref.replace('refs/', 'ref/')}`)) {
      return ok({ ref: state.ref, object: { type: 'commit', sha } })
    }
    if (route === '/pulls') {
      assert(data.draft === true && !state.pr && data.head === state.ref.slice(11) && data.base === 'main')
      state.pr = true
      return ok({ number: 17 })
    }
    if (route === '/pulls/17' && state.pr) return ok({
      number: 17, html_url: `https://github.com/${repository}/pull/17`, user, state: 'open', draft: true,
      auto_merge: null, title: state.message.split('\n')[0], head: { ref: state.ref.slice(11), sha, repo },
      base: { ref: 'main', sha: state.head, repo },
    })
    throw new Error('Unexpected fixture request.')
  }
  return { config, base, fetch: send, calls, state }
}
