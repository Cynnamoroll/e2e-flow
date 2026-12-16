import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createTeamHistory } from '../app/useTeamHistory'
import type { Run } from '../shared/schema'
import { runScope, scopeKey, type BaselineRecord, type RunsPage, type RunSummary } from '../shared/team-history'

function run(id: string, browser = 'chromium'): Run {
  return {
    id, browser, project: 'alpha', version: 1, startedAt: '2026-12-10T10:00:00Z',
    durationMs: 1, status: 'passed', viewport: { width: 900, height: 600 }, flows: [],
  }
}

function summary(item: Run): RunSummary {
  return {
    ...item, receivedAt: item.startedAt, flows: item.flows.length, failedFlows: 0,
    scopeKey: scopeKey(runScope(item)), delivery: 'filed',
  }
}

function approved(item: Run): BaselineRecord {
  return { scope: runScope(item), scopeKey: scopeKey(runScope(item)), runId: item.id,
    approvedAt: item.startedAt, approvedBy: 'reviewer', version: 1 }
}

function page(revision: number, ...runs: Run[]): RunsPage {
  return { revision, runs: runs.map(summary), next: null, baselines: [] }
}

function workspace(handle: (path: string) => Response | Promise<Response>) {
  const reads: string[] = []
  const controller = createTeamHistory({
    role: 'viewer', project: 'alpha',
    request: async (path, init) => {
      assert.equal(init?.cache, 'no-store')
      reads.push(path)
      return handle(path)
    },
  })
  return { ...controller, reads }
}

const detail = (item: Run) => Response.json({ run: item, summary: summary(item) })

function delayedResponse() {
  let resolve!: (response: Response) => void
  const promise = new Promise<Response>(done => { resolve = done })
  return { promise, resolve }
}

test('empty index, first upload, scoped baseline and immutable details across inspections', async () => {
  const a = run('a')
  const b = run('b')
  const reference = run('reference')
  let index = page(0)
  const store = workspace(path => {
    if (path === `/runs?revision=${index.revision}`) return Response.json({ revision: index.revision, unchanged: true })
    if (path.startsWith('/runs/')) return detail(run(path.slice(6)))
    return Response.json(index)
  })
  await store.refresh(false)
  assert.deepEqual(store.snapshot().data, { runs: [], baselineId: null })
  index = { ...page(1, a), baselines: [approved(run('other', 'firefox')), approved(reference)] }
  await store.refresh(true)
  assert.deepEqual(store.snapshot().data, { runs: [a, reference], baselineId: reference.id })
  await store.refresh(true)
  await store.select('#runs')
  store.snapshot().inspect()
  index = { ...page(2, b, a), baselines: index.baselines }
  await store.refresh(true)
  assert.equal(store.snapshot().route, '#runs?run=a')
  assert.equal(store.snapshot().latestId, 'b')
  assert.deepEqual(store.reads, ['/runs', '/runs?revision=0', '/runs/a', '/runs/reference', '/runs?revision=1', '/runs?revision=1'])
  await store.select('#board?card=linked')
  assert.equal(store.snapshot().data?.runs[0].id, 'a')
  await store.select('#runs')
  assert.deepEqual(store.snapshot().data, { runs: [b, reference], baselineId: reference.id })
  assert.equal(store.reads.filter(path => path === '/runs/reference').length, 1)
})

test('older deep link, paginated summaries and no duplicate selected or baseline requests', async () => {
  const old = run('old')
  const store = workspace(path => {
    if (path === '/runs') return Response.json({ ...page(2, run('recent')), next: '123.1', baselines: [approved(old)] })
    if (path === '/runs?before=123.1') return Response.json(page(2, run('middle'), old))
    return detail(old)
  })
  await store.select('#issues?run=old&step=0&view=Brand')
  await store.refresh(false)
  assert.equal(store.snapshot().route, '#issues?run=old&step=0&view=Brand')
  assert.deepEqual(store.snapshot().summaries.map(item => item.id), ['recent', 'old'])
  assert.deepEqual(store.snapshot().data, { runs: [old], baselineId: 'old' })
  assert(store.snapshot().hasMore)
  await Promise.all([store.snapshot().loadMore(), store.snapshot().loadMore()])
  assert.deepEqual(store.reads, ['/runs', '/runs/old', '/runs?before=123.1'])
  assert.deepEqual(store.snapshot().summaries.map(item => item.id), ['recent', 'middle', 'old'])
  assert(!store.snapshot().hasMore)
})

test('late list, detail and pagination responses cannot replace newer history or selection', async () => {
  const first = delayedResponse()
  const slow = delayedResponse()
  const more = delayedResponse()
  let initial = true
  const store = workspace(path => {
    if (initial) { initial = false; return first.promise }
    if (path === '/runs') return Response.json({ ...page(2, run('b')), next: '10.2' })
    if (path === '/runs/slow') return slow.promise
    if (path === '/runs?before=10.2') return more.promise
    if (path === '/runs?revision=2') return Response.json(page(3, run('c'), run('b')))
    return detail(run(path.slice(6)))
  })
  const startup = store.refresh(true)
  await store.refresh(true)
  assert.equal(store.reads.length, 1)
  await store.refresh(false)
  first.resolve(Response.json(page(1, run('a'))))
  await startup
  assert.equal(store.snapshot().latestId, 'b')
  const loading = store.snapshot().loadMore()
  const prior = store.select('#runs?run=slow')
  await store.select('#runs?run=b')
  await store.refresh(true)
  slow.resolve(detail(run('slow')))
  more.resolve(Response.json(page(2, run('older'))))
  await Promise.all([loading, prior])
  assert.equal(store.snapshot().data?.runs[0].id, 'b')
  assert.deepEqual(store.snapshot().summaries.map(item => item.id), ['c', 'b'])
})

test('missing browser or viewport never selects a reference, even if an old incomplete scope exists', async () => {
  for (const field of ['browser', 'viewport'] as const) {
    const item = run('incomplete')
    delete item[field]
    const store = workspace(path => path === '/runs'
      ? Response.json({ ...page(3, item), baselines: [approved(run('complete')), approved({ ...item, id: 'incomplete-ref' })] })
      : detail(item))
    await store.refresh(false)
    assert.deepEqual(store.snapshot().data, { runs: [item], baselineId: null })
    assert.equal(store.snapshot().baseline, null)
    assert.deepEqual(store.reads, ['/runs', '/runs/incomplete'])
  }
})

test('missing detail, offline and revoked access are not mistaken for an empty project', async () => {
  let status = 200
  const store = workspace(path => {
    if (path === '/runs/gone') return new Response(null, { status: 404 })
    if (path === '/runs/a') return detail(run('a'))
    if (status !== 200) return new Response(null, { status })
    return Response.json(page(1, run('a')))
  })
  await store.select('#runs?run=gone')
  await store.refresh(false)
  assert.equal(store.snapshot().data, null)
  assert.match(store.snapshot().error!, /not found/)
  await store.select('#runs')
  status = 503
  await store.refresh(true)
  assert.equal(store.snapshot().data?.runs[0].id, 'a')
  assert.match(store.snapshot().error!, /unavailable/)
  status = 403
  await store.refresh(true)
  assert.equal(store.snapshot().data, null)
  assert.deepEqual(store.snapshot().summaries, [])
  assert.match(store.snapshot().error!, /Access/)
})
