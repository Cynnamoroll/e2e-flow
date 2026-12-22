import type { Run, Status, Target } from './schema'
import { distinctFlowScopes, hasComparisonScope, isMixedTargetRun, type ComparisonScopeInput } from './scope.ts'

export { distinctFlowScopes, flowScope, hasComparisonScope, isMixedTargetRun, sameComparisonScope, type ComparisonScopeInput } from './scope.ts'

export type RunScopeTarget = {
  platform: string
  engine?: string
  device?: string
  os?: string
}

// Runs are only comparable with references captured in the same environment scope.
export type RunScope = {
  browser: string | null
  viewport: { width: number; height: number } | null
  target?: RunScopeTarget | null
}
export type Delivery = 'pending' | 'filed'

export type RunSummary = {
  id: string
  startedAt: string
  durationMs: number
  status: Status
  browser?: string
  viewport?: { width: number; height: number }
  target?: Target
  flowTargets?: Target[]
  branch?: string
  commit?: string
  job?: string
  flows: number
  failedFlows: number
  scopeKey: string
  receivedAt: string
  delivery: Delivery
}

export type BaselineRecord = {
  scopeKey: string
  scope: RunScope
  runId: string
  version: number
  approvedBy: string
  approvedAt: string
}

export type BaselineEvent = {
  scopeKey: string
  runId: string
  previousRunId: string | null
  version: number
  approvedBy: string
  approvedAt: string
}

export type RunsPage = { revision: number; runs: RunSummary[]; next: string | null; baselines: BaselineRecord[] }
export type RunsResponse = RunsPage | { revision: number; unchanged: true }
export type RunDetailResponse = { run: Run; summary: RunSummary }
export type BaselineResponse = { revision: number; baselines: BaselineRecord[]; events: BaselineEvent[] }
export type BaselineRequest = { runId: string; expectedVersion: number }
export type BaselineConflict = { error: string; current: BaselineRecord | null }
export type RunReceipt = { runId: string; created: boolean; boardPending?: true }

export const historyLimits = { page: 50, pageMax: 100, events: 50, eventsMax: 100 } as const

function cleanField(value?: string | null) {
  const trimmed = typeof value === 'string' ? value.trim() : ''
  return trimmed && trimmed.toLowerCase() !== 'unknown' ? trimmed : undefined
}

function singleRunScope(run: ComparisonScopeInput): RunScope {
  const platform = cleanField(run.target?.platform)
  const isNonWeb = !!platform && platform.toLowerCase() !== 'web'
  const device = cleanField(run.target?.device)
  const engine = isNonWeb ? cleanField(run.target?.engine) : undefined
  const os = isNonWeb ? cleanField(run.target?.os) : undefined
  const target: RunScopeTarget | undefined = isNonWeb
    ? {
      platform: platform.toLowerCase(),
      ...(engine ? { engine } : {}),
      ...(device ? { device } : {}),
      ...(os ? { os } : {}),
    }
    : (device ? { platform: 'web', device } : undefined)
  return {
    browser: isNonWeb ? null : (run.browser ?? null),
    viewport: run.viewport ? { width: run.viewport.width, height: run.viewport.height } : null,
    ...(target ? { target } : {}),
  }
}

export function runScopes(run: ComparisonScopeInput): RunScope[] {
  if (!isMixedTargetRun(run)) return [singleRunScope(run)]
  const list: RunScope[] = []
  const seen = new Set<string>()
  for (const fs of distinctFlowScopes(run)) {
    const scope = singleRunScope(fs)
    const key = scopeKey(scope)
    if (seen.has(key)) continue
    seen.add(key)
    list.push(scope)
  }
  return list
}

export function runScope(run: ComparisonScopeInput): RunScope {
  if (isMixedTargetRun(run)) {
    const scopes = runScopes(run)
    if (scopes.length === 1) return scopes[0]
    const keys = scopes.map(scopeKey).sort()
    return {
      browser: null,
      viewport: run.viewport ? { width: run.viewport.width, height: run.viewport.height } : null,
      target: { platform: 'mixed', device: keys.join('|') },
    }
  }
  return singleRunScope(run)
}

export function scopeKey(scope: RunScope) {
  if (scope.target) {
    return JSON.stringify([scope.browser, scope.viewport?.width ?? null, scope.viewport?.height ?? null, scope.target])
  }
  return JSON.stringify([scope.browser, scope.viewport?.width ?? null, scope.viewport?.height ?? null])
}

export function baselineFor(baselines: BaselineRecord[], run: ComparisonScopeInput) {
  if (!hasComparisonScope(run)) return null
  const key = scopeKey(runScope(run))
  return baselines.find(item => item.scopeKey === key && hasComparisonScope(item.scope)) ?? null
}
