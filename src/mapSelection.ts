import type { Run } from '../shared/schema'
import { mapStatuses, matchesFlow, nodeVisit, observedPaths, scopeGraph, visibleGraph, type Graph } from './graph'

export function mapSelection(graph: Graph, run: Run, route: string) {
  const params = new URLSearchParams(route.split('?')[1])
  const panel = params.get('panel')
  const scope = panel === 'paths' ? { flow: '', flowId: '' } :
    { flow: params.get('flow') || '', flowId: params.get('flowId') || '' }
  const scoped = scopeGraph(graph, run, scope)
  const { failures } = scoped
  const { entries } = graph
  const tests = new Set(failures.map(i => run.flows[entries[i].flowIndex].testId))
  const failureScope = failures.length > 1 && !tests.has(undefined) ?
    `${failures.length} failed steps across ${tests.size} ${tests.size === 1 ? 'test' : 'tests'}` : undefined
  const requested = params.get('visit') ?? params.get('step')
  const node = params.get('node')
  const screen = scoped.nodes.find(n => n.id === node)
  const index = requested !== null ? entries.findIndex((entry, i) => {
    const flow = run.flows[entry.flowIndex]
    return String(i) === requested && matchesFlow(scope, { flow: flow.name, flowId: flow.id }) &&
      (!node || entry.capture?.screenId === node)
  }) : screen ? nodeVisit(screen).index : -1
  const entry = entries[index]
  const selected = entry && run.flows[entry.flowIndex]
  const missing = !entry && (requested !== null || !!node)
  const drawer = !!entry && panel !== 'journey' && panel !== 'paths'
  const position = failures.indexOf(index)
  const status = mapStatuses.find(value => value === params.get('status')) ?? 'All'
  const area = params.get('area') || ''
  const query = params.get('q') || ''
  const visible = visibleGraph(scoped, entries, area, status, query)
  const base = new URLSearchParams({ run: run.id })
  if (scope.flow) base.set('flow', scope.flow)
  if (scope.flowId) base.set('flowId', scope.flowId)
  const filters = new URLSearchParams(base)
  if (area) filters.set('area', area)
  if (status !== 'All') filters.set('status', status)
  if (query) filters.set('q', query)

  // A screen can survive a filter even though its incoming path did not. A recorded
  // path never crosses flow or attempt boundaries, so keep the original flow scope.
  const conflicts = new Map<number, Set<string>>()
  if (visible.excluded.size) {
    for (const path of observedPaths(scoped.nodes, scoped.edges)) {
      const blocked = new Set(path.flatMap(v => visible.excluded.get(v.index) ?? []))
      if (blocked.size) for (const v of path) if (v.failure) conflicts.set(v.index, blocked)
    }
  }

  // Rebuild only same-run overview parameters, never follow arbitrary or nested return URLs.
  const back = params.get('return')
  const parent = back?.startsWith('#map?') ? new URLSearchParams(back.slice(5)) : null
  const sameScope = parent && ['run', 'flow', 'flowId'].every(key => parent.get(key) === base.get(key))
  const origin = new URLSearchParams(base)
  const parentArea = sameScope ? parent.get('area') : params.get('fromArea')
  const parentStatus = sameScope ? parent.get('status') : params.get('fromStatus')
  if (parentArea && scoped.nodes.some(n => n.area === parentArea)) origin.set('area', parentArea)
  if (parentStatus && parentStatus !== 'All' && mapStatuses.some(value => value === parentStatus)) origin.set('status', parentStatus)
  if (sameScope && parent.get('q')) origin.set('q', parent.get('q')!)
  const hasParent = drawer && origin.size !== base.size
  const overview = `#map?${hasParent ? origin : filters}`
  function visitLink(i: number) {
    const next = new URLSearchParams(visible.visits.has(i) || visible.excluded.has(i) ? filters : base)
    for (const key of conflicts.get(i) ?? visible.excluded.get(i) ?? []) next.delete(key)
    if (`#map?${next}` !== overview) next.set('return', overview)
    const screen = entries[i].capture?.screenId
    if (screen) next.set('node', screen)
    next.set(screen ? 'visit' : 'step', String(i))
    if (entries[i].failure) next.set('review', '1')
    return `#map?${next}`
  }
  function bugLink(offset = 0) {
    if (!failures.length) return overview
    const target = position < 0 ? offset < 0 ? failures.length - 1 : 0 : (position + offset + failures.length) % failures.length
    return visitLink(failures[target])
  }
  const chosen = new URLSearchParams(entry ? visitLink(index).slice(5) : filters)
  const view = params.get('view')
  if (view === 'Motion' || view === 'Brand' || view === 'Visual') chosen.set('view', view)
  if (params.get('frame') === 'approved') chosen.set('frame', 'approved')
  const here = drawer ? `#map?${chosen}` : overview
  const details = new URLSearchParams(base)
  if (entry) {
    details.set('step', String(index))
    details.set('return', here)
    if (chosen.has('view')) details.set('view', view!)
  }
  return {
    ...scoped, params, scope, entries, index, entry, selected, position, base, filters, status, area, query, visible,
    overview, drawer, here, details, missing, visitLink, bugLink, failureScope,
  }
}
