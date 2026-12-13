import {
  ChevronLeft, ChevronRight, CircleCheck, CircleDashed, CircleX, DiamondMinus, ImageOff,
  Maximize, Minus, Plus, Route, Scan, Waypoints,
} from 'lucide-react'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { edgeVisitIndex, type GraphEdge, type GraphNode, type Visit } from './graph'
import { asset } from './Viewer'

type Props = {
  cacheKey: string
  nodes: GraphNode[]
  edges: GraphEdge[]
  selected?: GraphNode
  pinned?: Visit
  unmapped?: boolean
  select: (id: string, visit?: number) => void
  show: (index: number) => void
}

type Point = { x: number; y: number }
type Viewport = { zoom?: number; overview: boolean; left: number; top: number; selection?: string }
const viewports = new Map<string, Viewport>()
const width = 246

function layout(nodes: GraphNode[], edges: GraphEdge[], vertical: boolean, height: number) {
  const forward = new Map(nodes.map(n => [n.id, new Set<string>()]))
  const incoming = new Map(nodes.map(n => [n.id, new Set<string>()]))
  const routes = new Map<string, GraphEdge[]>()
  for (const edge of edges) {
    forward.get(edge.from)!.add(edge.to)
    incoming.get(edge.to)!.add(edge.from)
    const pair = JSON.stringify([edge.from, edge.to])
    if (!routes.has(pair)) routes.set(pair, [])
    routes.get(pair)!.push(edge)
  }

  // Put a single-screen detour alongside its parent, not on the main path.
  const depth = new Map<string, number>()
  const columns: string[][] = []
  for (const root of [...nodes.filter(n => !incoming.get(n.id)!.size), ...nodes]) {
    if (depth.has(root.id)) continue
    const queue = [root.id]
    depth.set(root.id, 0)
    for (const id of queue) {
      const rank = depth.get(id)!
      columns[rank] ??= []
      columns[rank].push(id)
      for (const next of forward.get(id)!) {
        if (depth.has(next)) continue
        const detour = !vertical && forward.get(next)!.size === 1 &&
          forward.get(next)!.has(id) && incoming.get(next)!.size === 1
        depth.set(next, detour ? rank : rank + 1)
        queue.push(next)
      }
    }
  }
  const length = vertical ? height : width
  const breadth = vertical ? width : height
  const stack = Math.max(1, ...Array.from(routes.values(), group => group.length))
  const gap = vertical ? Math.max(78, stack * 34 + 12) : 106
  const pitch = breadth + (vertical ? 40 : Math.max(height < 184 ? 52 : 64, stack * 34 + 12))
  const rows = Math.max(...columns.map(c => c.length))
  const side = (rows - 1) * pitch + breadth
  const main = columns.length * (length + gap) - gap
  const point = (x: number, y: number) => vertical ? { x: y, y: x } : { x, y }
  const positions = new Map<string, Point>()
  const coords = new Map<string, Point>()
  columns.forEach((column, i) => column.forEach((id, row) => {
    const x = i * (length + gap)
    const y = row * pitch
    coords.set(id, { x, y })
    positions.set(id, point(x, y))
  }))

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
      const above = !vertical && y1 === y2 && actions.length === 1
      return { edge, actions, path, ...point(mid, (y1 + y2) / 2 - (above ? 17 : 0)) }
    }
    if (!vertical && a.x === b.x && Math.abs(a.y - b.y) === pitch) {
      const down = a.y < b.y
      const outer = a.x === 0 || a.x + length === main
      const direction = down ? -1 : 1
      const x = a.x + length / 2 + direction * (outer ? length / 2 - 6 : 40)
      const path = `M${x},${a.y + (down ? breadth : 0)} V${b.y + (down ? -6 : breadth + 6)}`
      return { edge, actions, path, x: x + direction * (outer ? -54 : 59), y: (y1 + y2) / 2 }
    }
    const x1 = a.x + length * .68
    const x2 = b.x + length * .32
    const track = side + returnSpace + (vertical ? 68 : 16 + 18 * actions.length)
    returnSpace += vertical ? 136 : 20 + 36 * actions.length
    const path = `M${xy(x1, a.y + breadth)} L${xy(x1, track)} ${xy(x2, track)} ${xy(x2, b.y + breadth + 6)}`
    return { edge, actions, path, ...point((x1 + x2) / 2, track) }
  })
  const size = point(main, side + returnSpace)
  return { positions, lines, width: size.x, height: size.y }
}

export function Preview({ visit, show }: { visit?: Visit; show: Props['show'] }) {
  const [broken, setBroken] = useState('')
  const hash = visit?.screenshot
  if (!hash || broken === hash) return <span className="map-missing">
    <ImageOff size={18}/>{hash ? 'Screenshot unavailable' : 'No screenshot'}
  </span>
  return <button className="map-preview" aria-label={`View ${visit.title} screenshot`} aria-haspopup="dialog"
    onClick={() => show(visit.index)}>
    <img loading="lazy" draggable={false} alt={`${visit.title} screenshot`} src={asset(hash)} onError={() => setBroken(hash)}/>
    <span className="map-expand"><Scan size={15}/>Fullscreen</span>
  </button>
}

export function Status({ visits }: { visits: Visit[] }) {
  if (visits.some(v => v.failure || v.status === 'failed'))
    return <span className="map-status failed"><CircleX size={14}/>Failed</span>
  if (visits.some(v => v.changes.length))
    return <span className="map-status changed"><DiamondMinus size={14}/>Changed</span>
  if (visits.every(v => v.status === 'passed'))
    return <span className="map-status passed"><CircleCheck size={14}/>Passed</span>
  return <span className="map-status"><CircleDashed size={14}/>{[...new Set(visits.map(v => v.status))].join(', ')}</span>
}

// Visit indices, not screen IDs, preserve retries, returns and gaps in instrumentation.
function observedPaths(nodes: GraphNode[], edges: GraphEdge[]) {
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

function FocusPath({ path, focus, select, show }: Pick<Props, 'select' | 'show'> & { path: Visit[]; focus: Visit }) {
  const nav = useRef<HTMLElement>(null)
  const index = path.indexOf(focus)
  const go = (v: Visit) => select(v.screenId!, v.index)
  useLayoutEffect(() => {
    const bar = nav.current!
    const active = bar.querySelector<HTMLElement>('[aria-current=step]')!
    bar.scrollLeft = active.offsetLeft + (active.offsetWidth - bar.clientWidth) / 2
  }, [focus.index])
  return <div className="map-focus">
    <nav ref={nav} className="map-breadcrumb" aria-label={`${focus.flow}, attempt ${focus.attempt}`}>
      {path.map((v, i) => <div key={v.index}>
        {i > 0 && <ChevronRight aria-hidden size={14}/>}
        <button aria-current={v === focus ? 'step' : undefined}
          aria-label={`Inspect ${v.title}, step ${v.index + 1}`} onClick={() => go(v)}>{v.title}</button>
      </div>)}
    </nav>
    <div className="map-focus-stage">
      {index > 0 && <button className="map-back" aria-label={`Previous screen: ${path[index - 1].title}`}
        onClick={() => go(path[index - 1])}><ChevronLeft/></button>}
      <div className="map-focus-card">
        <button className="map-name" aria-label={`Inspect ${focus.title}`} onClick={() => go(focus)}>
          <strong>{focus.title}</strong><Status visits={[focus]}/>
          <span className="map-inspect">Inspect<ChevronRight size={13}/></span>
        </button>
        <Preview visit={focus} show={show}/>
      </div>
      {index < path.length - 1 && <button className="map-next" aria-label={`Next screen: ${path[index + 1].title}`}
        onClick={() => go(path[index + 1])}><ChevronRight/></button>}
    </div>
  </div>
}

export default function MapCanvas({ cacheKey, nodes, edges, selected, pinned, select, show, unmapped }: Props) {
  const viewport = useRef<HTMLDivElement>(null)
  const restore = useRef(viewports.get(cacheKey))
  const drag = useRef<Point | null>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [zoom, setZoom] = useState(restore.current?.zoom)
  const [overview, setOverview] = useState(restore.current?.overview ?? false)
  useLayoutEffect(() => {
    const box = viewport.current!
    return () => {
      viewports.delete(cacheKey)
      viewports.set(cacheKey, { zoom, overview, left: box.scrollLeft, top: box.scrollTop, selection: selected?.id })
      if (viewports.size > 12) viewports.delete(viewports.keys().next().value!)
    }
  }, [cacheKey, zoom, overview, selected?.id])
  useLayoutEffect(() => {
    const box = viewport.current!
    const observer = new ResizeObserver(() => {
      if (box.clientWidth) setSize({ width: box.clientWidth, height: box.clientHeight })
    })
    observer.observe(box)
    return () => observer.disconnect()
  }, [])
  const vertical = size.width > 0 && size.width <= 760
  const height = !vertical && size.height > 0 && size.height < 400 ? 150 : 184
  const plan = useMemo(() => layout(nodes, edges, vertical, height), [nodes, edges, vertical, height])
  const fit = Math.max(.01, Math.min(1.15, (size.width - 36) / plan.width, (size.height - 36) / plan.height))
  const scale = zoom ?? Math.min(1, Math.max(vertical ? .38 : .65, fit))
  const [hover, setHover] = useState('')
  const paths = observedPaths(nodes, edges)
  const candidates = selected?.visits ?? paths.flat()
  const focus = pinned ?? candidates.find(v => v.failure) ?? candidates[0]
  const path = paths.find(p => p.includes(focus))!
  const activeVisits = new Set(path.map(v => v.index))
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
    if (!size.width) return
    const previous = restore.current
    restore.current = undefined
    if (previous && previous.selection === selected?.id) {
      box.scrollTo(previous.left, previous.top)
      return
    }
    const current = box.querySelector<HTMLElement>('.map-card:has([aria-pressed=true])')
    if (!current) return
    const rect = current.getBoundingClientRect()
    const bounds = box.getBoundingClientRect()
    if (rect.left < bounds.left || rect.right > bounds.right || rect.top < bounds.top || rect.bottom > bounds.bottom)
      box.scrollBy(rect.left - bounds.left + (rect.width - bounds.width) / 2, rect.top - bounds.top + (rect.height - bounds.height) / 2)
  }, [selected?.id, size])
  return <div className={`map-canvas${overview ? ' map-overview' : ''}`}>
    <button className="map-toggle" aria-pressed={overview} onClick={() => setOverview(!overview)}>
      {overview ? <><Route size={16}/>{unmapped ? 'Hide paths' : 'Focus path'}</> : <><Waypoints size={16}/>View all paths</>}
    </button>
    {!overview && (unmapped ?
      <p className="map-unmapped">No screen was linked to this failed step.</p> :
      <FocusPath {...{ path, focus, select, show }}/>)}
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
              <marker id="map-arrow" markerWidth="8" markerHeight="8" refX="5" refY="4" orient="auto">
                <path d="M1 1 L5 4 L1 7" fill="none" stroke="var(--accent)" strokeLinecap="round"/>
              </marker>
            </defs>
            {plan.lines.map(({ path: d, edge }, i) => {
              const lit = hover ? hover === edge.from || hover === edge.to : !pinned || edge.visits.some(v => activeVisits.has(v.index))
              return <path key={i} d={d} fill="none" markerEnd="url(#map-arrow)" strokeWidth={1.75} strokeLinejoin="round"
                stroke={lit ? 'var(--accent)' : 'var(--muted)'}/>
            })}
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
            const preview = current ?? visits.find(v => v.screenshot && v.failure) ?? visits.find(v => v.screenshot)
            return <div key={id} className="map-card" style={{ left: plan.positions.get(id)!.x, top: plan.positions.get(id)!.y, width, height }}
              onMouseEnter={() => setHover(id)} onMouseLeave={() => setHover('')}>
              <button className="map-node map-name" aria-pressed={id === selected?.id} title={`Inspect ${label}`} onClick={() => select(id, current?.index)}>
                <strong>{label}</strong><Status visits={visits}/>
              </button>
              <Preview visit={preview} show={show}/>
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
    {overview && <div className="map-paths">
      {paths.map(p => <section key={p[0].index}>
        <h3>{p[0].flow} · Attempt {p[0].attempt}</h3>
        {p.map((v, i) => <button key={v.index} onClick={() => { setOverview(false); select(v.screenId!, v.index) }}>
          <span>{i > 0 && v.action && v.action !== v.title && <small>{v.action} → </small>}{v.title}</span>
          <small>Step {v.index + 1}</small><ChevronRight size={15}/>
        </button>)}
      </section>)}
    </div>}
  </div>
}
