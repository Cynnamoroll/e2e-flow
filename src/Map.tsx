import { ArrowRight, ArrowUpRight, BadgeCheck, CircleCheck, CircleDashed, CircleX, ImageOff, Maximize, Minus, Plus, X } from 'lucide-react'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Run } from '../shared/schema'
import { buildGraph, edgeVisitIndex, type GraphEdge, type GraphNode, type Visit } from './graph'
import { review, runLabel } from './review'
import { asset, useViewer } from './Viewer'
import { journeyGallery } from './Visual'

type Props = { runs: Run[]; baselineId: string | null; route: string }
type Point = { x: number; y: number }
const width = 244
const height = 208

function mapLink(run: string, flow = '', node = '', visit?: number, flowId = '') {
  const params = new URLSearchParams({ run })
  if (flow) params.set('flow', flow)
  if (flowId) params.set('flowId', flowId)
  if (node) params.set('node', node)
  if (node && visit !== undefined) params.set('visit', String(visit))
  return `#map?${params}`
}

function layout(nodes: GraphNode[], edges: GraphEdge[], vertical: boolean) {
  const forward = new Map(nodes.map(n => [n.id, new Set<string>()]))
  const targets = new Set<string>()
  const routes = new Map<string, GraphEdge[]>()
  for (const edge of edges) {
    const { from, to } = edge
    forward.get(from)!.add(to)
    targets.add(to)
    const pair = JSON.stringify([from, to])
    if (!routes.has(pair)) routes.set(pair, [])
    routes.get(pair)!.push(edge)
  }
  // Rank by first arrival. A return to an earlier screen must not move the screen itself.
  const depth = new Map<string, number>()
  const columns: string[][] = []
  for (const root of [...nodes.filter(n => !targets.has(n.id)), ...nodes]) {
    if (depth.has(root.id)) continue
    const queue = [root.id]
    depth.set(root.id, 0)
    for (const id of queue) {
      const rank = depth.get(id)!
      columns[rank] ??= []
      columns[rank].push(id)
      for (const next of forward.get(id)!) {
        if (depth.has(next)) continue
        depth.set(next, rank + 1)
        queue.push(next)
      }
    }
  }
  const length = vertical ? height : width
  const breadth = vertical ? width : height
  const gap = vertical ? Math.max(82, ...Array.from(routes.values(), group => group.length * 36 + 24)) : 134
  const pitch = breadth + (vertical ? 40 : 60)
  const rows = Math.max(...columns.map(c => c.length))
  const side = rows * pitch - (pitch - breadth)
  const main = columns.length * (length + gap) - gap
  const point = (x: number, y: number) => vertical ? { x: y, y: x } : { x, y }
  const positions = new Map<string, Point>()
  const coords = new Map<string, Point>()
  let split = false
  columns.forEach((column, i) => {
    if (column.length > 1) split = true
    column.forEach((id, row) => {
      const x = i * (length + gap)
      const y = (row + (split ? 0 : (rows - 1) / 2)) * pitch
      coords.set(id, { x, y })
      positions.set(id, point(x, y))
    })
  })
  const xy = (x: number, y: number) => vertical ? `${y},${x}` : `${x},${y}`
  let returnSpace = 0
  const lines = Array.from(routes.values(), actions => {
    const edge = actions[0]
    const a = coords.get(edge.from)!
    const b = coords.get(edge.to)!
    const start = a.x + length
    const y1 = a.y + breadth / 2
    const y2 = b.y + breadth / 2
    const mid = (start + b.x) / 2
    if (b.x === start + gap) {
      const path = `M${xy(start, y1)} C${xy(mid, y1)} ${xy(mid, y2)} ${xy(b.x - 6, y2)}`
      return { edge, actions, path, ...point(mid, (y1 + y2) / 2), returning: false }
    }
    const x1 = a.x + length * .68
    const x2 = b.x + length * .32
    const track = side + returnSpace + (vertical ? 68 : 16 + 18 * actions.length)
    returnSpace += vertical ? 136 : 20 + 36 * actions.length
    const path = `M${xy(x1, a.y + breadth)} L${xy(x1, track)} ${xy(x2, track)} ${xy(x2, b.y + breadth + 6)}`
    return { edge, actions, path, ...point((x1 + x2) / 2, track), returning: true }
  })
  const size = point(main, side + returnSpace)
  return { positions, lines, width: size.x, height: size.y }
}

type ShowCapture = (index: number) => void
type SelectScreen = (id: string, visit?: number) => void

function Preview({ visit, show }: { visit?: Visit; show: ShowCapture }) {
  const [broken, setBroken] = useState('')
  const hash = visit?.screenshot
  if (!hash || broken === hash) return <span className="map-missing">
    <ImageOff size={18}/>{hash ? 'Screenshot unavailable' : 'No screenshot'}
  </span>
  return <button className="map-preview" aria-label={`View ${visit.title} screenshot`} aria-haspopup="dialog"
    onClick={() => show(visit.index)}>
    <img loading="lazy" draggable={false} alt={`${visit.title} screenshot`} src={asset(hash)} onError={() => setBroken(hash)}/>
  </button>
}

function Status({ visits }: { visits: Visit[] }) {
  if (visits.some(v => v.failure || v.status === 'failed')) return <CircleX size={17} color="var(--danger)" aria-label="Failed"/>
  if (visits.every(v => v.status === 'passed')) return <CircleCheck size={17} color="var(--accent)" aria-label="Passed"/>
  return <CircleDashed size={17} color="var(--muted)" aria-label={visits.map(v => v.status).join(', ')}/>
}

function Canvas({ nodes, edges, selected, pinned, select, show }: {
  nodes: GraphNode[]; edges: GraphEdge[]; selected?: GraphNode; pinned?: Visit; select: SelectScreen; show: ShowCapture
}) {
  const viewport = useRef<HTMLDivElement>(null)
  const drag = useRef<Point | null>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [zoom, setZoom] = useState<number>()
  useLayoutEffect(() => {
    const box = viewport.current!
    const observer = new ResizeObserver(() => setSize({ width: box.clientWidth, height: box.clientHeight }))
    observer.observe(box)
    return () => observer.disconnect()
  }, [])
  const vertical = size.width < 680
  const plan = useMemo(() => layout(nodes, edges, vertical), [nodes, edges, vertical])
  const fit = Math.max(.01, Math.min(1.15, (size.width - 46) / plan.width, (size.height - 48) / plan.height))
  const scale = zoom ?? Math.max(vertical ? .4 : .65, fit)
  const [hover, setHover] = useState('')
  const active = hover || selected?.id
  function changeZoom(next: number) {
    const box = viewport.current!
    const factor = next / scale
    const left = (box.scrollLeft + box.clientWidth / 2) * factor - box.clientWidth / 2
    const top = (box.scrollTop + box.clientHeight / 2) * factor - box.clientHeight / 2
    setZoom(next)
    requestAnimationFrame(() => box.scrollTo(left, top))
  }
  useLayoutEffect(() => {
    const box = viewport.current!
    const current = box.querySelector<HTMLElement>('.map-card:has([aria-pressed=true])')
    if (!current) return
    const rect = current.getBoundingClientRect()
    const bounds = box.getBoundingClientRect()
    if (rect.left < bounds.left || rect.right > bounds.right || rect.top < bounds.top || rect.bottom > bounds.bottom)
      box.scrollBy(rect.left - bounds.left + (rect.width - bounds.width) / 2, rect.top - bounds.top + (rect.height - bounds.height) / 2)
  }, [selected?.id, size])
  return <div className="map-canvas">
    <div className="map-scroll" ref={viewport} tabIndex={0} role="region" aria-label="Screen graph"
      onPointerDown={e => {
        if (e.pointerType !== 'mouse' || e.button || (e.target as HTMLElement).closest('button')) return
        e.currentTarget.setPointerCapture(e.pointerId)
        drag.current = { x: e.clientX + e.currentTarget.scrollLeft, y: e.clientY + e.currentTarget.scrollTop }
      }}
      onPointerMove={e => {
        if (drag.current) e.currentTarget.scrollTo(drag.current.x - e.clientX, drag.current.y - e.clientY)
      }}
      onLostPointerCapture={() => { drag.current = null }}>
      <div className="map-space" style={{ width: plan.width * scale, height: plan.height * scale }}>
        <div className={`map-plane${vertical && scale < .75 ? ' map-compact' : ''}`}
          style={{ width: plan.width, height: plan.height, transform: `scale(${scale})` }}>
          <svg width={plan.width} height={plan.height} aria-hidden="true">
            <defs>
              <marker id="map-arrow" markerWidth="7" markerHeight="7" refX="4" refY="3" orient="auto">
                <path d="M0 0 L5 3 L0 6 Z" fill="var(--accent)"/>
              </marker>
            </defs>
            {plan.lines.map(({ path, edge }, i) =>
              <path key={i} d={path} fill="none" markerEnd="url(#map-arrow)" strokeWidth={2.5} strokeLinejoin="round"
                stroke={active && active !== edge.from && active !== edge.to ? 'var(--outline)' : 'var(--accent)'}/>)}
          </svg>
          {plan.lines.map(({ actions, x, y }, i) =>
            <div className="map-actions" key={i} style={{ left: x, top: y }}>
              {actions.map((edge, j) => <button key={j} className="map-edge"
                title={`${edge.action || 'Observed'} · ${edge.runCount} runs`}
                onClick={() => select(edge.to, edgeVisitIndex(edge, 'to', pinned?.index))}>
                {edge.action || 'Observed'}
              </button>)}
            </div>)}
          {nodes.map(node => {
            const current = node === selected ? pinned : undefined
            const visits = current ? [current] : node.visits
            const id = node.id
            const label = current?.title ?? node.label
            const changes = [...new Set(visits.flatMap(v => v.changes))]
            const preview = current ?? visits.find(v => v.screenshot && v.failure) ?? visits.find(v => v.screenshot)
            return <div key={id} className="map-card" style={{ left: plan.positions.get(id)!.x, top: plan.positions.get(id)!.y, width, height }}
              onMouseEnter={() => setHover(id)} onMouseLeave={() => setHover('')}>
              <button className="map-node map-name" aria-pressed={id === selected?.id} title={`Inspect ${label}`} onClick={() => select(id, current?.index)}>
                <strong>{label}</strong><Status visits={visits}/>
              </button>
              <Preview visit={preview} show={show}/>
              <span className="map-caption">
                {current ? <span>Step {current.index + 1}</span> : changes.length ? <span className="map-change">{changes.join(' · ')}</span> :
                  <span>{visits.length} {visits.length === 1 ? 'visit' : 'visits'}</span>}
                <span>{node.runCount} {node.runCount === 1 ? 'run' : 'runs'}</span>
              </span>
            </div>
          })}
        </div>
      </div>
    </div>
    <div className="map-controls">
      <button aria-label="Zoom out" onClick={() => changeZoom(Math.max(.1, scale / 1.25))} disabled={scale <= .1}><Minus size={16}/></button>
      <span>{Math.round(scale * 100)}%</span>
      <button aria-label="Zoom in" onClick={() => changeZoom(Math.min(2, scale * 1.25))} disabled={scale >= 2}><Plus size={16}/></button>
      <button aria-label="Fit map" onClick={() => changeZoom(fit)}><Maximize size={15}/>Fit</button>
    </div>
  </div>
}

function Details({ node, edges, nodes, pinned, select, runCount, show }: {
  node: GraphNode; edges: GraphEdge[]; nodes: GraphNode[]; pinned?: Visit; select: SelectScreen; runCount: number; show: ShowCapture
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
      {visit.failure && <p className="message bad">{visit.failure}</p>}
      {!!visit.changes.length && <div className="row">
        {visit.changes.map(view => <a key={view} className="map-change" href={`${visit.href}&view=${view}`}>{view}</a>)}
      </div>}
      <a href={visit.href} className="action">Open step <ArrowUpRight size={15}/></a>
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
    <p className="muted">Open a step to review evidence or create a bug on Board.</p>
  </aside>
}

function RunMap({ run, runs, baselineId, route }: Props & { run: Run }) {
  const params = new URLSearchParams(route.split('?')[1])
  const flow = params.get('flow') || ''
  const flowId = params.get('flowId') || ''
  const names = new Map<string, number>()
  for (const f of run.flows) names.set(f.name, (names.get(f.name) ?? 0) + 1)
  const options = run.flows.map(f => ({
    flow: f.name, flowId: names.get(f.name)! > 1 ? f.id : '',
  }))
  // Old links filtered by display name alone, including all flows sharing that name.
  if (flow && !flowId && (names.get(flow) ?? 0) > 1) options.push({ flow, flowId: '' })
  const choice = (name: string, id: string) => id ? JSON.stringify([name, id]) : name
  const graph = useMemo(() => buildGraph(run, runs, baselineId), [run, runs, baselineId])
  const matches = (v: Pick<Visit, 'flow' | 'flowId'>) => flowId ? v.flowId === flowId : !flow || v.flow === flow
  const nodes = graph.nodes.map(node => ({ ...node, visits: node.visits.filter(matches) })).filter(n => n.visits.length)
  const edges = graph.edges.map(edge => ({ ...edge, visits: edge.visits.filter(matches) })).filter(e => e.visits.length)
  const lanes = graph.lanes.filter(matches)
  const selected = nodes.find(node => node.id === params.get('node'))
  const pinned = selected?.visits.find(v => String(v.index) === params.get('visit'))
  const visits = [...nodes.flatMap(n => n.visits), ...lanes.flatMap(l => l.visits), ...graph.issues.filter(matches)]
  const failures = visits.filter(v => v.failure)
  const changes = visits.filter(v => v.changes.length)
  const [filter, setFilter] = useState('')
  const issues = filter === 'failed' ? failures : filter === 'changed' ? changes : graph.issues.filter(matches)
  const container = useRef<HTMLDivElement>(null)
  const open = useViewer()
  function show(index: number) {
    const entries = review(run, runs.find(r => r.id === baselineId))
    const { items, first, count } = journeyGallery({ run, entries, index })
    open(items, first + count - 1)
  }
  function select(id: string, visit?: number) {
    if (!id) container.current?.querySelector<HTMLButtonElement>('.map-node[aria-pressed=true]')?.focus()
    location.hash = mapLink(run.id, flow, id, visit, flowId)
  }
  function filterFlow(index: number) {
    const next = options[index]
    const keep = pinned && (!next || (next.flowId ? pinned.flowId === next.flowId : next.flow === pinned.flow))
    location.hash = mapLink(run.id, next?.flow, keep ? selected?.id : '', keep ? pinned.index : undefined, next?.flowId)
    setFilter('')
  }
  return <div className="map-view" ref={container} onKeyDown={e => {
    if (e.key === 'Escape' && selected) select('')
  }}>
    <div className="map-heading">
      <h1>Journey map</h1>
      <select aria-label="Choose run" value={run.id} onChange={e => { location.hash = mapLink(e.target.value) }}>
        {runs.map(item => <option key={item.id} value={item.id}>{runLabel(item)}</option>)}
      </select>
      <span className="map-baseline">
        {baselineId ? <a className="reference" href={`#runs?run=${encodeURIComponent(baselineId)}`}>
          <BadgeCheck size={15}/>{baselineId === run.id ? 'Approved baseline' : 'View baseline'}
        </a> : <a className="reference" href={`#runs?run=${encodeURIComponent(run.id)}`}>No approved baseline</a>}
      </span>
    </div>
    <div className="map-panel panel">
      <div className="map-toolbar">
        <select aria-label="Filter by flow" value={choice(flow, flowId)} onChange={e => filterFlow(e.target.selectedIndex - 1)}>
          <option value="">All flows</option>
          {options.map((f, i) => <option key={i} value={choice(f.flow, f.flowId)}>
            {f.flow}{f.flowId ? ` · ${f.flowId}` : (names.get(f.flow) ?? 0) > 1 ? ' (all)' : ''}
          </option>)}
        </select>
        <div className="muted">{nodes.length} screens · {edges.length} transitions</div>
        <div className="map-filters">
          <button aria-pressed={filter === 'failed'} onClick={() => setFilter(filter === 'failed' ? '' : 'failed')}>
            <CircleX size={15}/>{failures.length} failed
          </button>
          <button aria-pressed={filter === 'changed'} onClick={() => setFilter(filter === 'changed' ? '' : 'changed')}>
            <CircleDashed size={15}/>{changes.length} changed
          </button>
        </div>
      </div>
      {!!nodes.length && <div className="map-workspace">
        <Canvas key={choice(flow, flowId)} {...{ nodes, edges, selected, pinned, select, show }}/>
        {selected && <Details key={`${selected.id}:${pinned?.index}`} node={selected}
          {...{ nodes, edges, pinned, select, show }} runCount={graph.runCount}/>}
      </div>}
      {(filter || !!issues.length) && <div className="map-issues">
        <span className="label">{filter ? `${filter} steps` : 'Other step issues'}</span>
        {!issues.length && <span className="muted">No matching steps.</span>}
        {issues.map(v => <a key={v.index} href={v.href} title={v.failure || v.changes.join(', ')}>
          <Status visits={[v]}/>{v.flow} · Attempt {v.attempt} · {v.title}<ArrowUpRight size={14}/>
        </a>)}
      </div>}
      {!nodes.length && !lanes.length && <p className="empty">No observations in this selection. <a href={mapLink(run.id)}>Show all flows</a></p>}
      {lanes.map((lane, i) => {
        return <section key={i} className="map-lane">
          <h2>{lane.flow} <span className="muted">{lane.attempt ? `Attempt ${lane.attempt}` : 'No attempts'} · {lane.status}</span></h2>
          <div className="map-sequence">
            {lane.visits.map((v, j) => <div key={v.index}>
              {!!j && <ArrowRight size={18}/>}
              <div className="map-step">
                <a href={v.href} className="map-name"><strong>{v.title}</strong><Status visits={[v]}/></a>
                {v.screenshot && <Preview visit={v} show={show}/>}
                <span className="muted">Step {v.index + 1} · {v.status}</span>
                <span className="map-change">{v.changes.join(' · ')}</span>
              </div>
            </div>)}
          </div>
        </section>
      })}
    </div>
  </div>
}

export default function MapView({ runs, baselineId, route }: Props) {
  const id = new URLSearchParams(route.split('?')[1]).get('run')
  const run = id ? runs.find(r => r.id === id) : runs[0]
  if (!run) return <p className="empty">Run not found. <a href="#map">See latest run</a></p>
  return <RunMap key={run.id} {...{ run, runs, baselineId, route }}/>
}
