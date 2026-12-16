import type { Run, Status } from './schema'
import { hasComparisonScope, type ComparisonScopeInput } from './scope.ts'

export { hasComparisonScope, sameComparisonScope, type ComparisonScopeInput } from './scope.ts'

// Runs are only comparable with references captured in the same browser and viewport.
export type RunScope = { browser: string | null; viewport: { width: number; height: number } | null }
export type Delivery = 'pending' | 'filed'

export type RunSummary = {
  id: string
  startedAt: string
  durationMs: number
  status: Status
  browser?: string
  viewport?: { width: number; height: number }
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

export function runScope(run: ComparisonScopeInput): RunScope {
  return {
    browser: run.browser ?? null,
    viewport: run.viewport ? { width: run.viewport.width, height: run.viewport.height } : null,
  }
}

export function scopeKey(scope: RunScope) {
  return JSON.stringify([scope.browser, scope.viewport?.width ?? null, scope.viewport?.height ?? null])
}

export function baselineFor(baselines: BaselineRecord[], run: ComparisonScopeInput) {
  if (!hasComparisonScope(run)) return null
  const key = scopeKey(runScope(run))
  return baselines.find(item => item.scopeKey === key && hasComparisonScope(item.scope)) ?? null
}
