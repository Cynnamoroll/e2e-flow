import { CircleCheck, CircleDashed, CircleX, DiamondMinus, ImageOff, Map as MapIcon, Maximize, Minus, Plus, Scan } from 'lucide-react'
import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent } from 'react'
import { areaName, edgeVisitIndex, nodeVisit, observedPaths, type GraphEdge, type GraphNode, type Visit } from './graph'
import { cardWidth, fitCamera, journeyLayout, nodeBounds, zoomAt, type Camera, type Point, type Size } from './mapLayout'
import { asset } from './Viewer'

type Props = {
  cacheKey: string
  nodes: GraphNode[]
  edges: GraphEdge[]
  pinned?: Visit
  failing: boolean
  phone: boolean
  select: (index: number) => void
  show: (index: number) => void
}
type Plan = ReturnType<typeof journeyLayout>['plan']
const viewports = new Map<string, Camera>()

function Thumbnail({ visit }: { visit: Visit }) {
  const [broken, setBroken] = useState('')
  const hash = visit.screenshot
  if (!hash || broken === hash) return <span className="map-missing">
    <ImageOff size={18}/>{hash ? 'Screenshot unavailable' : 'No screenshot'}
  </span>
  return <img loading="lazy" draggable={false} alt={`${visit.title} screenshot`} src={asset(hash)} onError={() => setBroken(hash)}/>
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

export { observedPaths }

function Minimap({ plan, nodes, camera, height, size, pan, phone }: {
  plan: Plan; nodes: GraphNode[]; camera: Camera; height: number; size: Size; phone: boolean
  pan: (camera: Camera, animate?: boolean) => void
}) {
  const { x, y, scale } = camera
  function jump(event: PointerEvent<SVGSVGElement>) {
    const inverse = event.currentTarget.getScreenCTM()?.inverse()
    if (!inverse) return
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(inverse)
    if (phone && event.type === 'pointerdown') {
      const area = plan.areas.find(a => point.x >= a.x &&
        point.x <= a.x + a.width && point.y >= a.y && point.y <= a.y + a.height)
      if (area) return pan(fitCamera(area, size, .32), true)
    }
    pan({ scale, x: size.width / 2 - point.x * scale, y: size.height / 2 - point.y * scale })
  }
  return <svg className="map-minimap" aria-label="Map overview" role="img" viewBox={`0 0 ${plan.width} ${plan.height}`}
    preserveAspectRatio={phone ? 'none' : 'xMidYMid meet'}
    onPointerDown={event => { event.currentTarget.setPointerCapture(event.pointerId); jump(event) }}
    onPointerMove={event => { if (event.currentTarget.hasPointerCapture(event.pointerId)) jump(event) }}>
    {plan.areas.map(area => <rect key={area.name} x={area.x} y={area.y} width={area.width} height={area.height} rx={35} fill="#353643"/>)}
    {nodes.map(node => {
      const point = plan.positions.get(node.id)!
      const color = node.visits.some(v => v.failure) ? '#ff536b' : node.visits.some(v => v.changes.length) ? '#ffbe52' : ''
      return <circle key={node.id} cx={point.x + cardWidth / 2} cy={point.y + height / 2}
        r={color ? 74 : 30} fill={color || '#777887'}/>
    })}
    <rect x={-x / scale} y={-y / scale} width={size.width / scale} height={size.height / scale}
      fill="#b9a5ff14" stroke="var(--accent)" strokeWidth={1.5} vectorEffect="non-scaling-stroke"/>
  </svg>
}

export default function MapCanvas({ cacheKey, nodes, edges, pinned, failing, phone, select, show }: Props) {
  const viewport = useRef<HTMLDivElement>(null)
  const pointers = useRef(new Map<number, Point>())
  const dragging = useRef(false)
  const [size, setSize] = useState<Size>({ width: 0, height: 0 })
  const [hover, setHover] = useState('')
  const [minimapOpen, setMinimapOpen] = useState(false)
  const [jumping, setJumping] = useState(false)
  const { plan, height, fit, initial } = useMemo(() => journeyLayout(nodes, edges, size, !phone), [nodes, edges, size, phone])
  const [camera, setCamera] = useState<Camera>({ scale: .2, x: 0, y: 0 })
  const { x, y, scale } = camera
  const tier = scale < .42 ? 'macro' : scale < .72 ? 'mid' : 'detail'
  const min = Math.min(fit, .1)
  const center = { x: size.width / 2, y: size.height / 2 }
  const target = pinned?.screenId && plan.positions.get(pinned.screenId)
  const focus = target ? fitCamera(nodeBounds([target], height), size, 1) : undefined
  const key = `${cacheKey}:${size.width}x${size.height}`

  useLayoutEffect(() => {
    const box = viewport.current!
    const resize = () => setSize({ width: box.clientWidth, height: box.clientHeight })
    const observer = new ResizeObserver(resize)
    resize()
    observer.observe(box)
    return () => observer.disconnect()
  }, [])
  useLayoutEffect(() => {
    if (!size.width) return
    setCamera(focus || viewports.get(key) || initial)
  }, [key, pinned?.index, focus?.x, focus?.y, focus?.scale, initial.x, initial.y, initial.scale])

  function pan(next: Camera, animate = false) {
    setJumping(animate)
    const clamp = (offset: number, world: number, screen: number) =>
      Math.min(screen - 44, Math.max(44 - world * next.scale, offset))
    const camera = { ...next, x: clamp(next.x, plan.width, size.width), y: clamp(next.y, plan.height, size.height) }
    setCamera(camera)
    if (pinned) return
    viewports.delete(key)
    viewports.set(key, camera)
    if (viewports.size > 12) viewports.delete(viewports.keys().next().value!)
  }
  const latest = useRef({ camera, min, pan })
  useLayoutEffect(() => { latest.current = { camera, min, pan } })
  useLayoutEffect(() => {
    const box = viewport.current!
    function wheel(event: WheelEvent) {
      event.preventDefault()
      const { camera, min, pan } = latest.current
      const rect = box.getBoundingClientRect()
      const factor = Math.exp(-event.deltaY * (event.ctrlKey || event.metaKey ? .009 : .002))
      pan(zoomAt(camera, factor, { x: event.clientX - rect.left, y: event.clientY - rect.top }, min))
    }
    box.addEventListener('wheel', wheel, { passive: false })
    return () => box.removeEventListener('wheel', wheel)
  }, [])

  function move(event: PointerEvent<HTMLDivElement>) {
    const points = pointers.current
    const prior = points.get(event.pointerId)
    if (!prior) return
    const peer = Array.from(points.values()).find(p => p !== prior)
    const dx = event.clientX - prior.x, dy = event.clientY - prior.y
    if (!peer && !dragging.current && Math.hypot(dx, dy) < 4) return
    dragging.current = true
    event.currentTarget.setPointerCapture(event.pointerId)
    points.set(event.pointerId, { x: event.clientX, y: event.clientY })
    if (!peer) return pan({ scale, x: x + dx, y: y + dy })
    const rect = event.currentTarget.getBoundingClientRect()
    const distance = Math.hypot(peer.x - prior.x, peer.y - prior.y)
    const ratio = Math.hypot(peer.x - event.clientX, peer.y - event.clientY) / Math.max(distance, 1)
    pan(zoomAt(camera, ratio, { x: peer.x - rect.left, y: peer.y - rect.top }, min))
  }

  const paths = useMemo(() => observedPaths(nodes, edges), [nodes, edges])
  const active = new Set(paths.filter(path => path.some(v => pinned ? v.index === pinned.index : failing && v.failure))
    .flatMap(path => path.map(v => v.index)))
  const lit = plan.lines.map(({ edge, actions }) => hover === edge.from || hover === edge.to ||
    actions.some(e => e.visits.some(v => active.has(v.index))))
  const bugs = nodes.filter(n => n.visits.some(v => v.failure))
  const zoom = (factor: number) => pan(zoomAt(camera, factor, center, min))
  function reveal(point: Point) {
    const left = x + point.x * scale, top = y + point.y * scale
    if (left < 0 || top < 0 || left + cardWidth * scale > size.width || top + height * scale > size.height)
      pan({ scale, x: center.x - (point.x + cardWidth / 2) * scale, y: center.y - (point.y + height / 2) * scale })
  }
  return <div className="map-canvas">
    <div className="map-scroll" ref={viewport} tabIndex={0} role="region" aria-label="Screen graph"
      onKeyDown={e => {
        const directions: Record<string, [number, number]> = { ArrowLeft: [96, 0], ArrowRight: [-96, 0], ArrowUp: [0, 96], ArrowDown: [0, -96] }
        const offset = directions[e.key]
        if (offset) pan({ scale, x: x + offset[0], y: y + offset[1] })
        else if (e.key === '+' || e.key === '=') zoom(1.3)
        else if (e.key === '-') zoom(1 / 1.3)
        else return
        e.preventDefault()
      }}
      onClickCapture={e => { if (dragging.current && e.detail) e.stopPropagation() }}
      onPointerDown={e => {
        if (e.button) return
        if (!pointers.current.size) dragging.current = false
        pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
      }}
      onPointerMove={move} onPointerLeave={e => pointers.current.delete(e.pointerId)}
      onPointerCancel={e => pointers.current.delete(e.pointerId)} onPointerUp={e => pointers.current.delete(e.pointerId)}>
      <div className="map-plane" data-tier={tier} data-jump={jumping}
        onTransitionEnd={() => setJumping(false)} style={{
        width: plan.width, height: plan.height, transform: `translate(${x}px,${y}px) scale(${scale})`,
        '--pixel': `${1 / scale}px`,
      } as CSSProperties}>
        {plan.areas.map(area => <div key={area.name} className="map-area"
          style={{ left: area.x, top: area.y, width: area.width, height: area.height }}>
          <strong>{areaName(area.name)}</strong> · {area.nodes.length} {area.nodes.length === 1 ? 'screen' : 'screens'}
          {!!area.bugs && <span> · {area.bugs} {area.bugs === 1 ? 'bug' : 'bugs'}</span>}
        </div>)}
        <svg width={plan.width} height={plan.height} aria-hidden="true">
          <defs><marker id="map-arrow" markerWidth="7" markerHeight="7" refX="5" refY="3.5" orient="auto">
            <path d="M0 0 L6 3.5 L0 7" fill="var(--accent)"/>
          </marker></defs>
          {plan.lines.map(({ path, actions, cross }, i) => {
            return <g key={i} className={`map-line${cross ? ' cross' : ''}${lit[i] ? ' lit' : ''}`}
              onClick={() => select(edgeVisitIndex(actions, 'to', pinned?.index, active))}>
              <title>{actions.map(e => e.action || 'Observed').join(' · ')}</title>
              <path d={path} markerEnd="url(#map-arrow)"/>
              <path d={path} stroke="transparent" strokeWidth={12} vectorEffect="non-scaling-stroke"/>
            </g>
          })}
        </svg>
        {nodes.map(node => {
          const point = plan.positions.get(node.id)!
          const current = pinned?.screenId === node.id ? pinned : undefined
          const preview = nodeVisit(node, current)
          const visits = current ? [current] : node.visits
          const bug = node.visits.find(v => v.failure)
          const changed = node.visits.some(v => v.changes.length)
          const left = x + point.x * scale, top = y + point.y * scale
          const nearby = left + cardWidth * scale > 0 && left < size.width && top + height * scale > 0 && top < size.height
          const label = preview.title || node.label
          return <div key={node.id} className="map-card" data-bug={!!bug} data-changed={changed}
            data-active={node.visits.some(v => active.has(v.index))} data-selected={!!current}
            style={{ left: point.x, top: point.y, width: cardWidth, height }}
            onMouseEnter={() => setHover(node.id)} onMouseLeave={() => setHover('')}
            onFocus={e => { if (e.target.matches(':focus-visible')) reveal(point) }}>
            <button className="map-node" aria-pressed={!!current} title={`Inspect ${label}`}
              aria-description={visits.length > 1 ? `${preview.flow} · Attempt ${preview.attempt} · Step ${preview.index + 1}` : undefined}
              data-map-focus={`node:${node.id}`} onClick={() => select(preview.index)}>
              <span className="map-name"><strong>{label}</strong><Status visits={visits}/></span>
              {tier !== 'macro' && !!nearby && <Thumbnail visit={preview}/>}
            </button>
            {bug && <button className="map-beacon" aria-label={`Inspect bug: ${bug.title} · Step ${bug.index + 1}`}
              data-map-focus={`bug:${bug.index}`} onClick={() => select(bug.index)}>!</button>}
            {tier === 'detail' && preview.screenshot && <button className="map-expand" aria-label={`View ${label} screenshot`}
              aria-haspopup="dialog" onClick={() => show(preview.index)}><Scan size={14}/>Fullscreen</button>}
          </div>
        })}
        {plan.lines.map(({ actions, x, y }, i) => <div className={`map-actions${lit[i] ? ' lit' : ''}`} key={i} style={{ left: x, top: y }}>
          {actions.map((edge, j) => <button key={j} className="map-edge"
            title={`${edge.action || 'Observed'} · ${edge.runCount} runs`}
            data-map-focus={`edge:${i}:${j}`} onFocus={e => { if (e.target.matches(':focus-visible')) reveal({ x, y }) }}
            onClick={() => select(edgeVisitIndex(edge, 'to', pinned?.index, active))}>
            {edge.action || 'Observed'}
          </button>)}
        </div>)}
      </div>
    </div>
    {nodes.length > 10 && (!phone || minimapOpen) && <Minimap {...{ nodes, height, plan, camera, size, pan, phone }}/>}
    <div className="map-controls">
      {phone && nodes.length > 10 && <button aria-label="Toggle minimap" aria-expanded={minimapOpen}
        onClick={() => setMinimapOpen(open => !open)}><MapIcon size={17}/></button>}
      <button aria-label="Zoom out" onClick={() => zoom(1 / 1.4)} disabled={scale <= min}><Minus size={16}/></button>
      <span>{Math.round(scale * 100)}%</span>
      <button aria-label="Zoom in" onClick={() => zoom(1.4)} disabled={scale >= 2}><Plus size={16}/></button>
      {!!bugs.length && <button onClick={() => pan(fitCamera(nodeBounds(bugs.map(n => plan.positions.get(n.id)!), height), size))}>Fit bugs</button>}
      <button onClick={() => pan(fitCamera(plan, size))}><Maximize size={15}/>Fit all</button>
    </div>
  </div>
}
