import { ArrowRight, ArrowUpRight, BadgeCheck, ChevronDown, ChevronRight, CircleCheck, CircleDashed, CircleX, DiamondMinus, Workflow, X } from 'lucide-react'
import { useLayoutEffect, useMemo, useRef } from 'react'
import type { Issue } from '../shared/board'
import type { Run } from '../shared/schema'
import { failureSummary } from './failure'
import { buildGraph, edgeVisitIndex, matchesFlow, scopeGraph, type FlowScope, type GraphEdge, type GraphNode, type Visit } from './graph'
import MapCanvas, { Preview, Status } from './MapCanvas'
import MapEvidence from './MapEvidence'
import { runLabel } from './review'
import { guest } from './source'
import { useViewer } from './Viewer'
import { journeyGallery } from './Visual'

type Props = { runs: Run[]; baselineId: string | null; route: string; report: (issue: Issue) => void }
type ShowCapture = (index: number) => void
type SelectScreen = (id: string, visit?: number) => void

function scopedParams(run: string, scope?: FlowScope) {
  const params = new URLSearchParams({ run })
  if (scope?.flow) params.set('flow', scope.flow)
  if (scope?.flowId) params.set('flowId', scope.flowId)
  return params
}

function mapLink(run: string, scope?: FlowScope, node?: string, index?: number, review?: boolean, view?: string) {
  const params = scopedParams(run, scope)
  if (node) params.set('node', node)
  if (index !== undefined) params.set(node ? 'visit' : 'step', String(index))
  if (review !== undefined) params.set('review', review ? '1' : '0')
  if (view) params.set('view', view)
  return `#map?${params}`
}

function RunTime({ run }: { run: Run }) {
  const time = new Date(run.startedAt)
  const day = time.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
  const clock = time.toLocaleTimeString('en-US', { timeZone: 'UTC' })
  return <span className="map-time"><span className="map-desktop">{day}, </span>{clock}</span>
}

function Details({ node, edges, nodes, pinned, select, runCount, show, stepLink }: {
  node: GraphNode; edges: GraphEdge[]; nodes: GraphNode[]; pinned?: Visit; select: SelectScreen; runCount: number
  show: ShowCapture; stepLink: (visit: Visit, view?: string) => string
}) {
  const close = useRef<HTMLButtonElement>(null)
  const visits = node.visits.filter(v => v !== pinned).sort((a, b) => Number(!!b.failure) - Number(!!a.failure))
  const active = pinned ?? visits[0]
  useLayoutEffect(() => { close.current?.focus() }, [node.id])
  function visitCard(visit: Visit) {
    return <article key={visit.index} className="map-visit" aria-current={visit === pinned || undefined}>
      <div className="map-name"><strong>{visit.flow}</strong><Status visits={[visit]}/></div>
      <div className="muted">Attempt {visit.attempt} · Step {visit.index + 1} · {visit.status}</div>
      <p>{visit.title}{visit.action && visit.title !== visit.action && ` · ${visit.action}`}</p>
      {visit.failure && <>
        <p className="message bad">{failureSummary(visit.failure)}</p>
        <details><summary>Runner details</summary><p className="message">{visit.failure}</p></details>
      </>}
      {!!visit.changes.length && <div className="row">
        {visit.changes.map(view => <a key={view} className="map-change" href={stepLink(visit, view)}>{view}</a>)}
      </div>}
      <a href={stepLink(visit)} className="action">Open step <ArrowUpRight size={15}/></a>
      <Preview visit={visit} show={show}/>
    </article>
  }
  return <aside className="map-details" aria-label="Screen details">
    <div className="map-detail-head">
      <div>
        <h2>{pinned?.title ?? node.label}</h2>
        <span className="muted">Seen in {node.runCount} of {runCount} compatible runs</span>
      </div>
      <button className="action" ref={close} onClick={() => select('')} aria-label="Close details"><X size={16}/></button>
    </div>
    {pinned && visitCard(pinned)}
    {edges.map((edge, i) => (['from', 'to'] as const).map(end => {
      if (edge[end === 'to' ? 'from' : 'to'] !== node.id) return null
      const id = edge[end]
      const label = nodes.find(n => n.id === id)?.label
      return <button key={`${i}:${end}`} className="map-neighbor" onClick={() => select(id, edgeVisitIndex(edge, end, active.index))}>
        {end === 'to' ? 'To' : 'From'} {label} · {edge.action || 'Observed'} · {edge.runCount}/{runCount} runs
      </button>
    }))}
    {!!visits.length && <h3 className="label">{visits.length} {pinned && 'other '}{visits.length === 1 ? 'visit' : 'visits'}</h3>}
    {visits.map(visitCard)}
    <p className="muted">{guest ? 'Open a step to review evidence.' : 'Open a step to review evidence or draft a bug on Board.'}</p>
  </aside>
}

function RunMap({ run, runs, baselineId, route, report }: Props & { run: Run }) {
  const params = new URLSearchParams(route.split('?')[1])
  const flow = params.get('flow') || ''
  const flowId = params.get('flowId') || ''
  const scope = { flow, flowId }
  const cacheKey = JSON.stringify([run.id, flow, flowId])
  const view = params.get('view') || undefined
  const names = new Map<string, number>()
  for (const f of run.flows) names.set(f.name, (names.get(f.name) ?? 0) + 1)
  const options = run.flows.map(f => ({
    flow: f.name, flowId: names.get(f.name)! > 1 ? f.id : '',
  }))
  // Old links filtered by display name alone, including all flows sharing that name.
  if (flow && !flowId && (names.get(flow) ?? 0) > 1) options.push({ flow, flowId: '' })
  const choice = (name: string, id: string) => id ? JSON.stringify([name, id]) : name
  const graph = useMemo(() => buildGraph(run, runs, baselineId), [run, runs, baselineId])
  const { entries } = graph
  const { nodes, edges, lanes, failures, changed } = scopeGraph(graph, run, scope)
  const baseline = runs.find(r => r.id === baselineId)
  const inspection = params.get('review') === '1' ? undefined : nodes.find(node => node.id === params.get('node'))
  const requested = params.get('visit') ?? params.get('step')
  // A default preview follows the latest run until the user chooses a step.
  const index = inspection || params.get('review') === '0' ? undefined :
    requested === null ? failures[0] : failures.find(i => String(i) === requested)
  const selected = inspection ?? (index === undefined ? undefined : nodes.find(node => node.id === entries[index].capture?.screenId))
  const pinned = selected?.visits.find(v => inspection ? String(v.index) === requested : v.index === index)
  const container = useRef<HTMLDivElement>(null)
  const focusReview = useRef(false)
  function revealReview() {
    container.current?.querySelector<HTMLSelectElement>('.me-nav select')?.focus()
    if (window.matchMedia('(max-width: 760px)').matches) {
      container.current?.querySelector('.map-evidence')?.scrollIntoView({ block: 'nearest' })
    }
  }
  useLayoutEffect(() => {
    if (!focusReview.current || index === undefined) return
    revealReview()
    focusReview.current = false
  }, [index])
  const open = useViewer()
  const changedParams = scopedParams(run.id, scope)
  changedParams.set('kind', 'Changed')
  const Result = run.status === 'passed' ? CircleCheck : run.status === 'failed' ? CircleX : CircleDashed

  function show(index: number) {
    const { items, first, count } = journeyGallery({ run, entries, index })
    if (count) open(items, first + count - 1)
  }
  function select(id: string, visit?: number) {
    if (!id) container.current?.querySelector<HTMLButtonElement>('.map-node[aria-pressed=true]')?.focus()
    location.hash = mapLink(run.id, scope, id, visit)
  }
  function reviewFailure(next: number) {
    const screen = entries[next].capture?.screenId
    location.hash = mapLink(run.id, scope, screen, next, screen ? true : undefined, view)
  }
  function startReview() {
    if (index === failures[0]) revealReview()
    else focusReview.current = true
    reviewFailure(failures[0])
  }
  function closeReview() {
    container.current?.querySelector<HTMLButtonElement>('.map-review')?.focus()
    location.hash = mapLink(run.id, scope, undefined, undefined, false)
  }
  function filterFlow(option: number) {
    const next = options[option]
    const active = pinned?.index ?? index
    const current = active === undefined ? undefined : run.flows[entries[active].flowIndex]
    const keep = current && (!next || matchesFlow(next, { flow: current.name, flowId: current.id }))
    location.hash = keep ? mapLink(run.id, next, selected?.id, active, !inspection && selected ? true : undefined, view) :
      mapLink(run.id, next)
  }
  function stepLink(visit: Visit, mode = view) {
    const query = scopedParams(run.id, scope)
    query.set('step', String(visit.index))
    if (mode) query.set('view', mode)
    return `#runs?${query}`
  }
  return <div className={`map-view${index !== undefined ? ' has-evidence' : inspection ? ' has-details' : ''}`} ref={container}
    onKeyDown={e => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.target instanceof HTMLSelectElement) return
      if (inspection) select('')
      else if (index !== undefined) closeReview()
    }}>
    <div className="map-heading">
      <h1 className="map-sr-only">Journey map</h1>
      <label className="map-run" data-status={run.status} title={runLabel(run)}>
        <Result size={16} aria-label={run.status}/>
        <strong>{run.id === runs[0].id ? <>Latest<span className="map-desktop"> run</span></> : 'Run'}</strong>
        <RunTime run={run}/><ChevronDown size={14}/>
        <select aria-label="Choose run" value={run.id} onChange={e => { location.hash = mapLink(e.target.value) }}>
          {runs.map(item => <option key={item.id} value={item.id}>{runLabel(item)}</option>)}
        </select>
      </label>
      <a className="map-baseline" href={`#runs?run=${encodeURIComponent(baseline?.id ?? run.id)}`}
        title={baseline ? runLabel(baseline) : guest ? 'View run' : 'Choose a run to approve'}>
        <BadgeCheck size={16}/>
        {baseline ? <><strong><span className="map-desktop">Approved </span>baseline</strong><RunTime run={baseline}/></> :
          <strong>No approved baseline</strong>}
        <ArrowUpRight size={14}/>
      </a>
      {!!changed && <a className="map-changed" href={`#issues?${changedParams}`}>
        <DiamondMinus size={16}/>{changed} changed {changed === 1 ? 'step' : 'steps'}
      </a>}
      {!!failures.length && <button className="map-review" onClick={startReview}>
        <CircleX size={16}/>Review {failures.length} failed {failures.length === 1 ? 'step' : 'steps'}<ChevronRight size={15}/>
      </button>}
    </div>
    <div className={`map-panel${lanes.length ? ' has-lanes' : ''}`}>
      <div className="map-toolbar">
        <label className="map-flow">
          <Workflow size={16}/>
          <select aria-label="Filter by flow" value={choice(flow, flowId)} onChange={e => filterFlow(e.target.selectedIndex - 1)}>
            <option value="">All flows</option>
            {options.map((f, i) => <option key={i} value={choice(f.flow, f.flowId)}>
              {f.flow}{f.flowId ? ` · ${f.flowId}` : (names.get(f.flow) ?? 0) > 1 ? ' (all)' : ''}
            </option>)}
          </select>
        </label>
        <span className="map-counts">{nodes.length} screens · {edges.length} transitions</span>
      </div>
      {!!nodes.length && <div className="map-workspace">
        <MapCanvas key={cacheKey} {...{ cacheKey, nodes, edges, selected, pinned, select, show }} unmapped={index !== undefined && !selected}/>
        {inspection && <Details key={`${inspection.id}:${pinned?.index}`} node={inspection}
          {...{ nodes, edges, pinned, select, show, stepLink }} runCount={graph.runCount}/>}
      </div>}
      {!nodes.length && !lanes.length && <p className="empty">No observations in this selection. <a href={mapLink(run.id)}>Show all flows</a></p>}
      {lanes.map((lane, i) => {
        return <section key={i} className="map-lane">
          <h2>{lane.flow} <span className="muted">{lane.attempt ? `Attempt ${lane.attempt}` : 'No attempts'} · {lane.status}</span></h2>
          <div className="map-sequence">
            {lane.visits.map((v, j) => <div key={v.index}>
              {!!j && <ArrowRight size={18}/>}
              <div className="map-step" aria-current={index === v.index || undefined}>
                <a href={stepLink(v)} className="map-name"><strong>{v.title}</strong><Status visits={[v]}/></a>
                {v.screenshot && <Preview visit={v} show={show}/>}
                <span className="muted">Step {v.index + 1} · {v.status}</span>
                <span className="map-change">{v.changes.join(' · ')}</span>
              </div>
            </div>)}
          </div>
        </section>
      })}
    </div>
    {index !== undefined && <MapEvidence {...{ run, baseline, entries, index, failures, report, view, scope }}
      onSelect={reviewFailure} onClose={closeReview}/>}
  </div>
}

export default function MapView({ runs, baselineId, route, report }: Props) {
  const id = new URLSearchParams(route.split('?')[1]).get('run')
  const run = id ? runs.find(r => r.id === id) : runs[0]
  if (!run) return <p className="empty">Run not found. <a href="#map">See latest run</a></p>
  return <RunMap key={run.id} {...{ run, runs, baselineId, route, report }}/>
}
