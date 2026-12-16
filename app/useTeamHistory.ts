'use client'

import { useEffect, useLayoutEffect, useMemo, useSyncExternalStore } from 'react'
import { baselineFor, type RunDetailResponse, type RunsPage, type RunsResponse } from '../shared/team-history'
import type { TeamHistory, TeamScope } from '../src/Workspace'

class ReadError extends Error {
  constructor(readonly status: number) {
    super(status === 401 || status === 403 ? 'Access to this project is no longer available.'
      : status === 404 ? 'Run not found in this project.' : 'Run history unavailable. Retrying automatically.')
  }
}

const paramsOf = (hash: string) => new URLSearchParams(hash.split('?')[1])

// All mutable state, including in-flight reads, belongs to one authenticated project mount.
export function createTeamHistory(scope: TeamScope) {
  const listeners = new Set<() => void>()
  const details = new Map<string, Promise<RunDetailResponse>>()
  let lifetime = new AbortController()
  let page: RunsPage | undefined
  let hash = ''
  let pinned: string | undefined
  let selection = 0
  let listRequest: AbortController | undefined
  let moreRequest: AbortController | undefined
  let view: TeamHistory = {
    data: null, route: '', summaries: [], hasMore: false, baseline: null,
    error: null, loading: true, refresh: () => refresh(false), loadMore, inspect, resume,
  }

  function publish(change: Partial<TeamHistory>) {
    view = { ...view, ...change }
    for (const listener of listeners) listener()
  }

  function failure(error: unknown) {
    const problem = error instanceof ReadError ? error : new ReadError(0)
    if (problem.status === 401 || problem.status === 403) {
      stop()
      page = undefined
      publish({ latestId: undefined, summaries: [], hasMore: false, data: null, baseline: null })
    }
    publish({ loading: false, error: problem.message })
  }

  async function read<T>(path: string, signal: AbortSignal): Promise<T> {
    const response = await scope.request(path, {
      cache: 'no-store', signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
    })
    if (!response.ok) throw new ReadError(response.status)
    return response.json()
  }

  function detail(id: string) {
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(id)) throw new ReadError(404)
    const cached = details.get(id)
    if (cached) return cached
    const pending = read<RunDetailResponse>(`/runs/${id}`, lifetime.signal).then(result => {
      if (result.run.project !== scope.project || result.run.id !== id || result.summary.id !== id)
        throw new ReadError(403)
      return result
    }).catch(error => {
      if (details.get(id) === pending) details.delete(id)
      throw error
    })
    details.set(id, pending)
    return pending
  }

  function inspect() {
    pinned = view.data?.runs[0]?.id
  }

  function resume() {
    pinned = undefined
    // Hash navigation calls resume before passing the destination to select.
    if (typeof location !== 'undefined' && location.hash !== hash) return
    if (!paramsOf(hash).has('run') && !hash.startsWith('#board')) void display()
  }

  function select(next: string) {
    if (hash !== next) {
      pinned = undefined
      if (next.split('?')[0] === '#board') inspect()
      hash = next
    }
    return display()
  }

  async function display(keepCurrent = false): Promise<void> {
    const generation = ++selection
    const params = paramsOf(hash)
    const latestId = page?.runs[0]?.id
    const current = view.data?.runs[0]?.id
    const explicit = params.has('run')
    const id = params.get('run') ?? pinned ?? latestId
    if (params.size && !params.has('run') && id) pinned = id
    if (id && id !== latestId && !params.has('run')) params.set('run', id)
    const route = !explicit && params.has('run')
      ? `${hash.split('?')[0] || '#map'}?${params}` : hash
    if (!page) {
      publish({ route })
      return
    }
    const list = { latestId, route, hasMore: !!page.next, summaries: page.runs }
    if (id === undefined) {
      publish({ ...list, data: { runs: [], baselineId: null }, baseline: null, loading: false, error: null })
      return
    }
    if (current !== id && (!keepCurrent || !current)) publish({ ...list, loading: true, error: null, data: null, baseline: null })
    try {
      const selected = await detail(id)
      if (generation !== selection) return
      const baseline = baselineFor(page.baselines, selected.run)
      const reference = baseline && baseline.runId !== id ? await detail(baseline.runId) : null
      if (generation !== selection) return
      if (!explicit && pinned && pinned !== id) return display()
      if (reference && baseline && !baselineFor([baseline], reference.run)) throw new ReadError(0)
      const runs = reference ? [selected.run, reference.run] : [selected.run]
      const summaries = page.runs.some(run => run.id === id) ? page.runs : [...page.runs, selected.summary]
      publish({ ...list, summaries, baseline, data: { runs, baselineId: baseline?.runId ?? null }, loading: false, error: null })
      for (const key of details.keys()) if (key !== id && key !== baseline?.runId) details.delete(key)
    } catch (error) {
      if (generation === selection) failure(error)
    }
  }

  async function refresh(background: boolean) {
    if (lifetime.signal.aborted || (background && listRequest)) return
    listRequest?.abort()
    const request = listRequest = new AbortController()
    try {
      const result = await read<RunsResponse>(page ? `/runs?revision=${page.revision}` : '/runs', request.signal)
      if (request.signal.aborted) return
      if ('unchanged' in result) {
        if (view.error) await display()
        return
      }
      if (page && result.revision < page.revision) return
      moreRequest?.abort()
      moreRequest = undefined
      const selected = view.data?.runs[0]?.id
      if (selected && view.summaries.find(item => item.id === selected)?.delivery === 'pending' &&
          !result.runs.some(item => item.id === selected)) details.delete(selected)
      if (typeof document !== 'undefined' && document.querySelector('dialog[open]')) inspect()
      page = result
      await display(true)
    } catch (error) {
      if (!request.signal.aborted) failure(error)
    } finally {
      if (listRequest === request) listRequest = undefined
    }
  }

  async function loadMore() {
    if (!page?.next || moreRequest || lifetime.signal.aborted) return
    const request = moreRequest = new AbortController()
    try {
      const result = await read<RunsPage>(`/runs?before=${encodeURIComponent(page.next)}`, request.signal)
      if (request.signal.aborted) return
      if (result.revision !== page.revision) return await refresh(false)
      page = { ...result, runs: [...page.runs, ...result.runs] }
      await display()
    } catch (error) {
      if (!request.signal.aborted) failure(error)
    } finally {
      if (moreRequest === request) moreRequest = undefined
    }
  }

  function stop() {
    selection++
    lifetime.abort()
    details.clear()
    listRequest?.abort()
    moreRequest?.abort()
    listRequest = moreRequest = undefined
  }

  function start() {
    lifetime = new AbortController()
    const poll = () => { if (!document.hidden) void refresh(true) }
    poll()
    const timer = window.setInterval(poll, 10_000)
    window.addEventListener('focus', poll)
    document.addEventListener('visibilitychange', poll)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', poll)
      document.removeEventListener('visibilitychange', poll)
      stop()
    }
  }

  return {
    start, select, refresh, snapshot: () => view,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  }
}

export function useTeamHistory(scope: TeamScope, hash: string): TeamHistory {
  const source = useMemo(() => createTeamHistory(scope), [scope])
  const view = useSyncExternalStore(source.subscribe, source.snapshot, source.snapshot)
  useLayoutEffect(() => { void source.select(hash) }, [source, hash])
  useEffect(source.start, [source])
  return view
}
