import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { syntheticGitHub } from './github.fixture.ts'
import { github } from './github.ts'
import { applyPatch, treeDigest } from './patch.ts'

type Fixture = ReturnType<typeof syntheticGitHub>
const signal = new AbortController().signal
const draft = 'https://github.com/synthetic/checkout/pull/17'
const other = 'c'.repeat(40)
const writes = (f: Fixture) => f.calls.filter(call => call.method === 'POST' && !call.path.startsWith('/app/'))
const grants = (f: Fixture) => f.calls.filter(call => call.path.endsWith('/access_tokens')).map(call => call.body)
const intercept = (f: Fixture, change: (path: string, response: Response) => Response | Promise<Response>): typeof fetch =>
  async (url, init) => {
    const response = await f.fetch(url, init)
    return change(f.calls.at(-1)!.path, response)
  }

async function prepare(f: Fixture) {
  const source = await github(f.config, f.fetch).snapshot(f.base, signal)
  const edits = [{ path: 'src/receipt.json', before: '$42.00', after: '$24.00' }]
  return { id: randomUUID(), base: f.base, source, candidate: applyPatch(source, { edits }, f.config) }
}

test('App JWT and one-repo read grant; require full branch SHA or verified ancestor and fetch only approved bytes', async () => {
  const f = syntheticGitHub()
  const adapter = github({ ...f.config, publish: false }, f.fetch)
  for (const base of ['main', f.base.slice(0, 7), '0'.repeat(40), f.base.toUpperCase(), '../' + f.base]) {
    await assert.rejects(adapter.snapshot(base, signal))
  }
  assert.equal(f.calls.length, 0)
  assert.equal(await adapter.head(signal), f.base)
  f.state.head = other
  const source = await adapter.snapshot(f.base, signal)
  assert.equal(source.files[0].text, '{"total":"$42.00","accent":"#2563eb"}\n')
  assert.equal(f.calls.filter(call => call.path.startsWith('/git/blobs/')).length, 1)
  f.state.ancestor = false
  await assert.rejects(adapter.snapshot(f.base, signal))
  assert.equal(f.calls.filter(call => call.path.startsWith('/git/blobs/')).length, 1)
  assert.deepEqual(grants(f), Array(3).fill({ repository_ids: [100], permissions: { contents: 'read' } }))
  assert.equal(writes(f).length, 0)
})

test('rejects redirects, wrong scope, malformed, oversized, leaked, truncated or tampered responses', async () => {
  const f = syntheticGitHub()
  for (const repository of ['../other', 'owner/name/extra', 'owner/repo.git', 'owner/name?ref=main']) {
    assert.throws(() => github({ ...f.config, repository }, f.fetch))
  }
  for (const branch of ['../other', 'main/../prod', 'main?ref=prod', 'x.lock', 'main#prod']) {
    assert.throws(() => github({ ...f.config, branch }, f.fetch))
  }
  await assert.rejects(github(f.config, f.fetch).snapshot(f.base, AbortSignal.abort()))
  assert.equal(f.calls.length, 0)
  for (const [prefix, field] of [
    ['/installation', { id: 400 }], ['/installation', { repository_selection: 'all' }],
    ['/app/', { repositories: [] }], ['/app/', { permissions: { contents: 'write' } }],
    ['/app/', { permissions: { contents: 'read', actions: 'read' } }], ['/app/', { expires_at: '2001-01-01T00:00:00Z' }],
    ['/git/ref/', { ref: 'refs/heads/other' }], ['/git/commits/', { sha: other }],
    ['/git/trees/', { truncated: true }], ['/git/trees/', { tree: [] }],
    ['/git/blobs/', { content: 'AA==' }], ['/git/blobs/', { sha: other }],
    ['/git/blobs/', { size: 8193 }], ['/git/blobs/', { encoding: 'raw' }],
  ] as const) {
    const fake = intercept(f, async (path, r) => path.startsWith(prefix)
      ? Response.json({ ...await r.json(), ...field }, { status: r.status }) : r)
    await assert.rejects(github(f.config, fake).snapshot(f.base, signal), prefix)
  }
  for (const response of [
    Response.redirect('https://example.invalid/'), new Response('oops'),
    Response.json({ body: 'x'.repeat(1_048_577) }), Response.json({ token: 'private-diagnostic' }, { status: 401 }),
  ]) {
    const adapter = github(f.config, async () => response)
    await assert.rejects(adapter.snapshot(f.base, signal), { message: 'Could not confirm GitHub response.' })
  }
  for (const text of ['\0', '{"password":"sensitive"}', 'a'.repeat(8193), 'version https://git-lfs.github.com/spec/v1']) {
    const bad = syntheticGitHub(text)
    await assert.rejects(github(bad.config, bad.fetch).snapshot(bad.base, signal))
  }
  assert.equal(writes(f).length, 0)
})

test('only guarded exact creation, then read-only confirmation on repeated publish or restarts', async () => {
  const f = syntheticGitHub()
  const input = await prepare(f)
  const adapter = github(f.config, f.fetch)
  assert.equal(await adapter.reconcile(input, signal), null)
  assert.equal(writes(f).length, 0)
  const guards: number[] = []
  assert.equal(await adapter.publish(input, () => { guards.push(f.calls.length) }, signal), draft)
  assert.deepEqual(guards.map(index => f.calls[index].path), [
    '/app/installations/202/access_tokens', '/git/trees', '/git/commits', '/git/refs', '/pulls',
  ])
  assert.equal(f.state.ref, `refs/heads/e2e-flow/repair-${input.id}`)
  assert.equal(writes(f)[3].body?.draft, true)
  assert.deepEqual(grants(f).at(-1), { repository_ids: [100], permissions: { contents: 'write', pull_requests: 'write' } })
  assert.equal(await adapter.publish(input, () => {}, signal), draft)
  assert.equal(await github(f.config, f.fetch).reconcile(input, signal), draft)
  assert.deepEqual(grants(f).at(-1), { repository_ids: [100], permissions: { contents: 'read', pull_requests: 'read' } })
  assert.equal(writes(f).length, 4)
})

test('no disabled, stale, pre-existing, changed or revoked publication, including mid-flight revocations', async () => {
  const f = syntheticGitHub()
  const input = await prepare(f)
  const guard = () => {}
  const adapter = github(f.config, f.fetch)
  await assert.rejects(github({ ...f.config, publish: false }, f.fetch).publish(input, guard, signal))
  const forged = structuredClone(input)
  forged.candidate.files[0].text += '!'
  forged.candidate.tree = treeDigest(forged.candidate.files)
  await assert.rejects(adapter.publish(forged, guard, signal))
  f.state.head = other
  await assert.rejects(adapter.publish(input, guard, signal))
  f.state.head = f.base
  f.state.ref = `refs/heads/e2e-flow/repair-${input.id}`
  await assert.rejects(adapter.publish(input, guard, signal))
  assert.equal(writes(f).length, 0)
  for (let revoke = 1; revoke <= 5; revoke++) {
    const fake = syntheticGitHub()
    let n = 0
    await assert.rejects(github(fake.config, fake.fetch).publish(input, () => {
      if (++n === revoke) throw new Error('revoked')
    }, signal), /revoked/)
    assert.equal(writes(fake).length, Math.max(0, revoke - 2))
    assert.equal(fake.state.pr, false)
  }
  const moved = syntheticGitHub()
  const transport = intercept(moved, (path, response) => {
    if (path === '/git/refs') moved.state.head = other
    return response
  })
  await assert.rejects(github(moved.config, transport).publish(input, guard, signal))
  assert.equal(moved.state.pr, false)
})

test('lost responses reconcile without retries; verify bot ownership, refs, repository, draft, message and full Git tree', async () => {
  for (const lost of ['/git/refs', '/pulls']) {
    const f = syntheticGitHub()
    const input = await prepare(f)
    const fail = intercept(f, (path, response) => {
      if (path === lost && response.status === 201) throw new Error('offline')
      return response
    })
    await assert.rejects(github(f.config, fail).publish(input, () => {}, signal))
    const count = writes(f).length
    assert.equal(await github(f.config, f.fetch).reconcile(input, signal), lost === '/pulls' ? draft : null)
    assert.equal(writes(f).length, count)
    if (!f.state.pr) continue
    for (const [prefix, field] of [
      ['/pulls/17', { draft: false }], ['/pulls/17', { state: 'closed' }],
      ['/pulls/17', { user: { login: 'imposter[bot]', type: 'Bot', id: 701 } }],
      ['/pulls/17', { html_url: 'https://example.invalid/' }],
      ['/pulls/17', { auto_merge: {} }],
      ['/pulls/17', { base: { ref: 'main', sha: f.base, repo: { id: 200, full_name: 'synthetic/checkout', private: true } } }],
      ['/commits/', { parents: [{ sha: other }] }],
      ['/commits/', { commit: { message: f.state.message, tree: { sha: other } } }],
      ['/commits/', { commit: { message: 'foreign', tree: { sha: f.state.root } } }],
    ] as const) {
      const fake = intercept(f, async (path, response) => path.startsWith(prefix)
        ? Response.json({ ...await response.json(), ...field }) : response)
      assert.equal(await github(f.config, fake).reconcile(input, signal), null)
    }
    assert.equal(writes(f).length, count)
  }
})
