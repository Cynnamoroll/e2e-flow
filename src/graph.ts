import type { Run, Status } from '../shared/schema'
import { failureIndices, isDistinctChange, review, type Entry } from './review'

export type Visit = {
  flow: string
  flowId: string
  attempt: number
  index: number
  title: string
  status: Status
  screenshot?: string
  screenId?: string
  action?: string
  changes: Entry['changes']
  failure?: string
  href: string
}

export type GraphNode = { id: string; label: string; visits: Visit[]; runCount: number }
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
  return { nodes, edges, lanes, failures: failureIndices(graph.entries, indices), changed }
}

function edgeKey(from: string, to: string, action?: string) {
  return JSON.stringify([from, to, action])
}

export function edgeVisitIndex(edge: GraphEdge, destination: 'from' | 'to', selected?: number) {
  const arrival = edge.visits.find(v => (destination === 'to' ? v.fromIndex : v.index) === selected)
    ?? edge.visits[0]
  return destination === 'to' ? arrival.index : arrival.fromIndex
}

function compatible(a: Run, b: Run) {
  return a.project === b.project && a.browser === b.browser &&
    a.viewport?.width === b.viewport?.width && a.viewport?.height === b.viewport?.height
}

export function buildGraph(run: Run, runs: Run[], baselineId: string | null): Graph {
  const nodes = new Map<string, GraphNode>()
  const edges = new Map<string, GraphEdge>()
  const lanes: GraphLane[] = []
  const issues: Visit[] = []
  const rows = review(run, runs.find(item => item.id === baselineId))
  let lane: GraphLane
  let tagged = false
  let previous: { id: string; index: number } | undefined

  rows.forEach((entry, index) => {
    const flow = run.flows[entry.flowIndex]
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
    const visit: Visit = {
      flow: flow.name, flowId: flow.id, attempt: entry.attemptIndex! + 1, index,
      title: entry.title, screenshot: entry.screenshot, screenId, action,
      status: entry.stepIndex === undefined ? attempt.status : attempt.steps[entry.stepIndex].status,
      changes: entry.changes, failure: entry.failure,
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

  // Only selected-run topology is drawn. Repeated visits or retries count once per run.
  const counted = new Set<string>()
  for (const other of [run, ...runs]) {
    if (counted.has(other.id) || !compatible(run, other)) continue
    counted.add(other.id)
    const observed = new Set<GraphNode | GraphEdge>()
    for (const flow of other.flows) for (const attempt of flow.attempts) {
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
