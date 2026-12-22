import { useCallback, useEffect, useRef, useState } from 'react'
import type { Run } from '../shared/schema'
import { guest } from '../src/source'

export type History = { runs: Run[]; baselineId: string | null; baselinesByScope?: Record<string, string> }
type State = { latest: History | null; held?: History }

// Published runs are immutable. A repeat read shouldn't disturb an open inspection.
function sameHistory(previous: History | null, next: History) {
  return previous?.baselineId === next.baselineId &&
    JSON.stringify(previous?.baselinesByScope ?? null) === JSON.stringify(next.baselinesByScope ?? null) &&
    previous.runs.length === next.runs.length &&
    previous.runs.every((run, index) => run.id === next.runs[index].id)
}

export function receiveHistory(state: State, next: History, inspecting: boolean, dialogOpen: boolean): State {
  const current = state.held ?? state.latest
  // Don't change the comparison or approval target under an open modal.
  if (dialogOpen && state.latest) next = { ...next, baselineId: state.latest.baselineId, baselinesByScope: state.latest.baselinesByScope }
  if (sameHistory(state.latest, next)) return state
  // A local selection (zoom, filters, viewer) has no run ID in the URL to pin it.
  const id = current?.runs[0]?.id
  if (id && (inspecting || dialogOpen || state.held) && id !== next.runs[0]?.id && next.runs.some(run => run.id === id))
    return { latest: next, held: current }
  return { latest: next }
}

export function historyView({ latest, held }: State, hash: string) {
  if (!held || !latest) return { data: latest, route: hash }
  const [section, query] = hash.split('?')
  // Issues automatically selects its first matching row, which can change on insert.
  if (section === '#issues') return { data: held, route: hash }
  const params = new URLSearchParams(query)
  if (!params.has('run')) params.set('run', held.runs[0].id)
  return { data: latest, route: `${section || '#map'}?${params}` }
}

export function useRunHistory(initialHistory: History | null) {
  const [state, setState] = useState<State>({ latest: initialHistory })
  const [error, setError] = useState(false)
  const [loading, setLoading] = useState(!initialHistory && !guest)
  const request = useRef<AbortController | null>(null)
  const inspecting = useRef(false)

  const resume = useCallback(() => {
    inspecting.current = false
    setState(previous => previous.held ? { latest: previous.latest } : previous)
  }, [])

  const refresh = useCallback(async (background = false) => {
    // The guest build ships a fixed synthetic history and has no API to ask.
    if (guest) return
    if (background && (document.hidden || request.current)) return
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    if (!background) setLoading(true)
    try {
      const response = await fetch('/api/runs', {
        cache: 'no-store', redirect: 'error',
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]),
      })
      if (!response.ok) throw Error()
      const next: History = await response.json()
      if (!Array.isArray(next.runs) || !(next.baselineId === null || typeof next.baselineId === 'string')) throw Error()
      if (request.current !== controller) return
      const params = new URLSearchParams(location.hash.split('?')[1])
      const hold = !params.has('run') && (inspecting.current || params.size > 0)
      const dialogOpen = !!document.querySelector('dialog[open]')
      setState(previous => receiveHistory(previous, next, hold, dialogOpen))
      setError(false)
    } catch {
      if (request.current === controller) setError(true)
    } finally {
      if (request.current === controller) {
        request.current = null
        setLoading(false)
      }
    }
  }, [])

  useEffect(() => {
    if (guest) return
    const poll = () => void refresh(true)
    const visibility = () => {
      if (!document.hidden) return poll()
      request.current?.abort()
      request.current = null
      setLoading(false)
    }
    if (!initialHistory) poll()
    const timer = window.setInterval(poll, 10_000)
    document.addEventListener('visibilitychange', visibility)
    window.addEventListener('focus', poll)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', visibility)
      window.removeEventListener('focus', poll)
      request.current?.abort()
      request.current = null
    }
  }, [initialHistory, refresh])

  return {
    state,
    error, loading, refresh: () => refresh(), resume, inspect: () => { inspecting.current = true },
  }
}
