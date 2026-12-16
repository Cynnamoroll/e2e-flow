import { useCallback, useEffect, useRef, useState } from 'react'
import type { RepairAttempt, RepairRequest, RepairResponse } from '../shared/repair'
import type { Run } from '../shared/schema'
import type { TeamScope } from '../src/Workspace'

export function active(attempt: RepairAttempt) {
  return ['queued', 'generating', 'testing', 'publishing'].includes(attempt.state)
}

export function useRepairRun(scope: TeamScope, id?: string, attempt?: string) {
  const [retry, setRetry] = useState(0)
  const [result, setResult] = useState<{ path: string; run?: Run }>()
  const path = attempt ? `/repairs/${encodeURIComponent(attempt)}/run` : `/runs/${encodeURIComponent(id ?? '')}`
  useEffect(() => {
    if (!id) return
    const controller = new AbortController()
    async function load() {
      try {
        const response = await scope.request(path, { signal: controller.signal })
        const run: Run = response.ok && (await response.json()).run
        if (!run || run.id !== id || run.project !== scope.project) throw Error()
        if (!controller.signal.aborted) setResult({ path, run })
      } catch {
        if (!controller.signal.aborted) setResult({ path })
      }
    }
    void load()
    return () => controller.abort()
  }, [scope, path, id, retry])
  return {
    run: result?.path === path && result.run?.id === id ? result.run : undefined,
    failed: result?.path === path && !result.run,
    reload() { setResult(undefined); setRetry(n => n + 1) },
  }
}

// Keep the intent across closing the dialog or switching tabs, but not across account changes.
const pending = new WeakMap<TeamScope, Map<string, RepairRequest>>()

export async function requestRepairs(scope: TeamScope, issue: string, signal: AbortSignal, command?: RepairRequest) {
  const response = command
    ? await scope.request('/repairs', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(command), signal,
    })
    : await scope.request(`/repairs?issue=${encodeURIComponent(issue)}`, { signal })
  if (response.status === 401 || response.status === 403) return { error: 'Access denied. Check your project membership.' }
  if (command && [400, 404, 409, 429].includes(response.status)) {
    const body = await response.json().catch(() => null)
    return { error: String(body?.error || 'Request rejected. Refresh and review the latest attempt.') }
  }
  if (!response.ok) throw Error()
  const data: RepairResponse = await response.json()
  if (!data.setup || !Array.isArray(data.attempts) || data.attempts.some(item => item.issue !== issue)) throw Error()
  return { data }
}

export function useRepairs(scope: TeamScope, issue: string) {
  const [data, setData] = useState<RepairResponse>()
  const [selected, select] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [uncertain, setUncertain] = useState(() => pending.get(scope)?.get(issue))
  const request = useRef<AbortController | null>(null)
  const writing = useRef(false)
  const refresh = useCallback(async (command?: RepairRequest) => {
    if (writing.current || (!command && request.current)) return
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    const { signal } = controller
    if (command) {
      if (!pending.has(scope)) pending.set(scope, new Map())
      pending.get(scope)!.set(issue, command)
      writing.current = true
      setBusy(true)
    }
    try {
      const result = await requestRepairs(scope, issue, signal, command)
      if (signal.aborted) return
      if (command) {
        pending.get(scope)?.delete(issue)
        setUncertain(undefined)
      }
      if (!result.data) {
        setError(result.error)
        return
      }
      setData(result.data)
      setError('')
      if (command && 'id' in command && command.action !== 'revise') select(command.id)
      else select(id => !command && id ? id : result.data.attempts[0]?.id ?? 'new')
    } catch {
      if (signal.aborted) return
      if (command) setUncertain(command)
      else setError('Repairs unavailable. Refresh before continuing.')
    } finally {
      if (!signal.aborted) {
        request.current = null
        writing.current = false
        setBusy(false)
      }
    }
  }, [scope, issue])

  useEffect(() => {
    void refresh()
    return () => {
      request.current?.abort()
      request.current = null
    }
  }, [refresh])
  const running = data?.attempts.some(active)
  useEffect(() => {
    if (!running || error) return
    const timer = window.setInterval(() => { if (!document.hidden) void refresh() }, 3000)
    return () => clearInterval(timer)
  }, [running, error, refresh])
  return { data, selected, select, busy, error, uncertain, refresh }
}
