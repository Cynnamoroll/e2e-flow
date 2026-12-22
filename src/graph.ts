import type { Run, Status } from '../shared/schema'
import { flowScope, hasComparisonScope, sameComparisonScope } from '../shared/scope.ts'
import { failureIndices, isDistinctChange, matchesTargetFilter, review, scopedBaselinesMap, type Entry } from './review.ts'

export type Visit = {
  flow: string
  flowId: string
  attempt: number
  index: number
  title: string
  status: Status | 'Expected failure'
  screenshot?: string
  screenId?: string
  action?: string
  changes: Entry['changes']
  failure?: string
  href: string
}

export type GraphNode = { id: string; label: string; visits: Visit[]; runCount: number; area?: string }
export type GraphEdge = {
  from: string
  to: string
  action?: string
  visits: (Visit & { fromIndex: number })[]
  runCount: number
}
export type GraphLane = { flow: string; flowId: string; attempt: number; status: Status; visits: Visit[] }
export type Graph = {
  entries: Entry[]
  nodes: GraphNode[]
  edges: GraphEdge[]
  lanes: GraphLane[]
  issues: Visit[]
  runCount: number
}

export type FlowScope = { flow: string; flowId: string }

export function matchesFlow(scope: FlowScope, item: FlowScope) {
  return scope.flowId ? item.flowId === scope.flowId : !scope.flow || item.flow === scope.flow
}

export function scopeGraph(graph: Graph, run: Run, scope: FlowScope) {
  const matches = (item: FlowScope) => matchesFlow(scope, item)
  const nodes = graph.nodes.map(node => ({ ...node, visits: node.visits.filter(matches) })).filter(n => n.visits.length)
  const edges = graph.edges.map(edge => ({ ...edge, visits: edge.visits.filter(matches) })).filter(e => e.visits.length)
  const lanes = graph.lanes.filter(matches)
  const indices: number[] = []
  let changed = 0
  // Use review rows, not graph visits: failures can precede any screen or even an attempt.
  graph.entries.forEach((entry, index, entries) => {
    const { name, id } = run.flows[entry.flowIndex]
    if (!matches({ flow: name, flowId: id })) return
    indices.push(index)
    if (isDistinctChange(entry, index, entries)) changed++
  })
  return { nodes, edges, lanes, issues: graph.issues.filter(matches), failures: failureIndices(graph.entries, indices), changed }
}

export function areaName(id: string) {
  return id.replace(/[-_]+/g, ' ').replace(/\b[a-z]/g, c => c.toUpperCase())
}

export function nodeVisit(node: GraphNode, pinned?: Visit) {
  return pinned ?? node.visits.find(v => v.screenshot && v.failure) ?? node.visits.find(v => v.failure)
    ?? node.visits.find(v => v.screenshot) ?? node.visits[0]
}

export const mapStatuses = ['All', 'Failing paths', 'Changed'] as const
export type MapStatus = typeof mapStatuses[number]

// Visit indices, not screen IDs, preserve retries, returns and gaps in instrumentation.
export function observedPaths(nodes: GraphNode[], edges: GraphEdge[]) {
  const visits = nodes.flatMap(n => n.visits).sort((a, b) => a.index - b.index)
  const previous = new Map(edges.flatMap(edge => edge.visits.map(v => [v.index, v.fromIndex] as const)))
  const paths: Visit[][] = []
  for (const visit of visits) {
    const path = paths.at(-1)
    if (path && previous.get(visit.index) === path.at(-1)!.index) path.push(visit)
    else paths.push([visit])
  }
  return paths
}

function matchesQuery(needle: string, visit: Visit, node?: GraphNode) {
  return [visit.title, visit.flow, visit.action, visit.failure, node?.id, node?.label, areaName(node?.area || '')]
    .some(value => value?.toLowerCase().includes(needle))
}

export function visibleGraph(scoped: ReturnType<typeof scopeGraph>, entries: Entry[], area: string, status: MapStatus, query = '') {
  const attempt = (i: number) => `${entries[i].flowIndex}:${entries[i].attemptIndex}`
  const failing = new Set(scoped.failures.map(attempt))
  const needle = query.trim().toLowerCase()
  const excluded = new Map<number, string[]>()
  function include(v: Visit, node?: GraphNode) {
    const reasons: string[] = []
    if (area && node?.area !== area) reasons.push('area')
    if (needle && !matchesQuery(needle, v, node)) reasons.push('q')
    if (status === 'Failing paths' && !failing.has(attempt(v.index)) ||
        status === 'Changed' && !isDistinctChange(entries[v.index], v.index, entries)) reasons.push('status')
    if (reasons.length) excluded.set(v.index, reasons)
    return !reasons.length
  }
  const nodes = scoped.nodes.map(n => ({ ...n, visits: n.visits.filter(v => include(v, n)) })).filter(n => n.visits.length)
  const visits = new Set(nodes.flatMap(n => n.visits.map(v => v.index)))
  // Never join across a filtered visit, even if the same screen occurs again.
  const edges = scoped.edges.map(edge => ({
    ...edge, visits: edge.visits.filter(v => visits.has(v.index) && visits.has(v.fromIndex)),
  })).filter(edge => edge.visits.length)
  const lanes = scoped.lanes.map(lane => ({ ...lane, visits: lane.visits.filter(v => include(v)) }))
    .filter(lane => lane.visits.length || !area && !needle && status === 'All')
  const issues = scoped.issues.filter(v => include(v))
  for (const v of [...lanes.flatMap(lane => lane.visits), ...issues]) visits.add(v.index)
  return { nodes, edges, lanes, issues, visits, excluded }
}

export function searchMap(graph: ReturnType<typeof visibleGraph>, query: string) {
  const needle = query.trim().toLowerCase()
  if (!needle) return []
  const results: Visit[] = []
  const matches = (v: Visit) => matchesQuery(needle, v)
  for (const node of graph.nodes) {
    const visits = node.visits.filter(v => matchesQuery(needle, v, node))
    if (visits.length) results.push(nodeVisit({ ...node, visits }))
  }
  return results.concat(graph.issues.filter(matches), ...graph.lanes.map(lane => lane.visits.filter(matches)))
}

function edgeKey(from: string, to: string, action?: string) {
  return JSON.stringify([from, to, action])
}

export function edgeVisitIndex(edge: GraphEdge | GraphEdge[], destination: 'from' | 'to', selected?: number,
  active?: ReadonlySet<number>) {
  const visits = Array.isArray(edge) ? edge.flatMap(action => action.visits) : edge.visits
  const arrival = visits.find(v => (destination === 'to' ? v.index : v.fromIndex) === selected)
    ?? visits.find(v => v.fromIndex === selected || v.index === selected)
    ?? visits.find(v => active?.has(v.index) && active.has(v.fromIndex))
    ?? visits[0]
  return destination === 'to' ? arrival.index : arrival.fromIndex
}

export function buildGraph(
  run: Run,
  runs: Run[],
  baselineId: string | null,
  targetFilter = '',
  baselinesByScope?: Record<string, string>,
): Graph {
  const nodes = new Map<string, GraphNode>()
  const edges = new Map<string, GraphEdge>()
  const lanes: GraphLane[] = []
  const issues: Visit[] = []
  const scopedBaselines = scopedBaselinesMap(runs, baselinesByScope)
  const rows = review(run, runs.find(item => item.id === baselineId), scopedBaselines)
  let lane: GraphLane
  let tagged = false
  let previous: { id: string; index: number } | undefined

  const flowMatchesFilter = (owner: Run, flow: Run['flows'][number]) =>
    !targetFilter || matchesTargetFilter({ target: flow.target ?? owner.target, browser: owner.browser }, targetFilter)

  rows.forEach((entry, index) => {
    const flow = run.flows[entry.flowIndex]
    if (!flowMatchesFilter(run, flow)) return
    const attempt = entry.attemptIndex === undefined ? undefined : flow.attempts[entry.attemptIndex]
    const prior = rows[index - 1]
    if (prior?.flowIndex !== entry.flowIndex || prior.attemptIndex !== entry.attemptIndex) {
      previous = undefined
      tagged = !!attempt?.steps.some(step => step.checkpoints.some(c => c.screenId))
      if (!tagged) {
        lane = {
          flow: flow.name, flowId: flow.id, attempt: (entry.attemptIndex ?? -1) + 1,
          status: attempt?.status ?? flow.status, visits: [],
        }
        lanes.push(lane)
      }
    }
    if (!attempt) return
    const { screenId, action } = entry.capture ?? {}
    const status = entry.stepIndex === undefined ? attempt.status : attempt.steps[entry.stepIndex].status
    const visit: Visit = {
      flow: flow.name, flowId: flow.id, attempt: entry.attemptIndex! + 1, index,
      title: entry.title, screenshot: entry.screenshot, screenId, action,
      status: entry.expectedPass && (entry.expectedError || status === 'failed') ? 'Expected failure' : status,
      changes: entry.expectedPass ? [] : entry.changes, failure: entry.failure,
      href: `#runs?run=${encodeURIComponent(run.id)}&step=${index}`,
    }
    if (!tagged) {
      lane.visits.push(visit)
      return
    }
    if (!screenId) {
      if (entry.failure || isDistinctChange(entry, index, rows)) issues.push(visit)
      // A checkpoint with unknown identity breaks the chain. Ordinary runner operations do not.
      if (entry.capture) previous = undefined
      return
    }
    let node = nodes.get(screenId)
    if (!node) {
      node = { id: screenId, label: entry.capture!.name, visits: [], runCount: 0 }
      nodes.set(screenId, node)
    }
    node.visits.push(visit)
    if (previous) {
      const key = edgeKey(previous.id, screenId, action)
      let edge = edges.get(key)
      if (!edge) {
        edge = { from: previous.id, to: screenId, action, visits: [], runCount: 0 }
        edges.set(key, edge)
      }
      edge.visits.push({ ...visit, fromIndex: previous.index })
    }
    previous = { id: screenId, index }
  })

  for (const node of nodes.values()) {
    if (node.id.includes('/')) node.area = node.id.split('/')[0]
    else if (nodes.size > 12) node.area = node.visits[0].flow
  }

  // Only selected-run topology is drawn. Repeated visits or retries count once per run.
  // Match compatibility per flow scope so mixed runs and active target filters count accurately.
  const activeScopes = run.flows
    .filter(flow => flowMatchesFilter(run, flow))
    .map(flow => flowScope(run, flow))
    .filter(hasComparisonScope)
  if (!activeScopes.length && !targetFilter && hasComparisonScope(run)) activeScopes.push(run)

  const counted = new Set<string>()
  for (const other of [run, ...runs]) {
    if (counted.has(other.id) || run.project !== other.project) continue
    const matchingFlows = other.flows.filter(flow => {
      if (!flowMatchesFilter(other, flow)) return false
      const otherScope = flowScope(other, flow)
      return activeScopes.some(active => sameComparisonScope(active, otherScope))
    })
    if (!matchingFlows.length) continue
    counted.add(other.id)
    const observed = new Set<GraphNode | GraphEdge>()
    for (const flow of matchingFlows) for (const attempt of flow.attempts) {
      let from: string | undefined
      for (const step of attempt.steps) for (const { screenId, action } of step.checkpoints) {
        if (screenId) {
          const node = nodes.get(screenId)
          const edge = from && edges.get(edgeKey(from, screenId, action))
          if (node) observed.add(node)
          if (edge) observed.add(edge)
        }
        from = screenId
      }
    }
    for (const item of observed) item.runCount++
  }
  return { entries: rows, nodes: [...nodes.values()], edges: [...edges.values()], lanes, issues, runCount: counted.size }
}
