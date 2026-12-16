'use client'

import { createContext, useContext, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight, CircleCheck, CircleX, Maximize, Minus, Plus, X } from 'lucide-react'
import { assetUrl } from './source'
import { usePhone } from './Phone'

export const asset = assetUrl

type Source = 'approved' | 'current' | 'diff'
export type ViewerItem = {
  hash: string
  label: string
  detail?: string
  diff?: HTMLCanvasElement
  flow?: string
  step?: number
  title?: string
  status?: string
  failure?: string
  approvedHash?: string
  approvedLabel?: string
  currentHash?: string
  role?: Source
}
type OpenViewer = (items: ViewerItem[], index?: number) => void
const Viewer = createContext<OpenViewer>(() => {})
export const useViewer = () => useContext(Viewer)

export function ViewerProvider({ children }: { children: ReactNode }) {
  const phone = usePhone()
  type Gallery = { items: ViewerItem[]; index: number; token?: string }
  const [gallery, setGallery] = useState<Gallery>()
  const previous = useRef<Gallery | undefined>(undefined)
  const open: OpenViewer = (items, index = 0) => {
    if (!items[index]) return
    const token = phone ? crypto.randomUUID() : undefined
    const next = { items, index, token }
    if (token) {
      // Keep screenshots, including generated canvases, out of browser history.
      history.pushState({ ...history.state, flowViewer: token }, '', location.href)
      previous.current = next
    }
    setGallery(next)
  }
  useLayoutEffect(() => {
    function restore() {
      const prior = previous.current
      if (prior) setGallery(history.state?.flowViewer === prior.token ? prior : undefined)
    }
    window.addEventListener('popstate', restore)
    return () => window.removeEventListener('popstate', restore)
  }, [])
  function dismiss() {
    if (gallery?.token && history.state?.flowViewer === gallery.token) history.back()
    setGallery(undefined)
  }
  return <Viewer.Provider value={open}>
    {children}
    {gallery && <Lightbox {...gallery} dismiss={dismiss}/>}
  </Viewer.Provider>
}

function sourceOf(item: ViewerItem): Source {
  return item.role ?? (item.diff ? 'diff' : 'current')
}

function Filmstrip({ items, position, go }: { items: ViewerItem[]; position: number; go: (index: number) => void }) {
  const strip = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    const row = strip.current!
    const active = row.querySelector<HTMLElement>('[aria-current=true]')!
    // The strip has no layout until the parent opens the dialog with showModal().
    const resize = new ResizeObserver(() => {
      row.scrollLeft = active.offsetLeft - (row.clientWidth - active.offsetWidth) / 2
    })
    resize.observe(row)
    if (row.contains(document.activeElement)) active.focus({ preventScroll: true })
    return () => resize.disconnect()
  }, [position])
  return <nav className="viewer-strip" aria-label="Nearby screenshots" ref={strip}>
    {items.map((item, i) => <button key={i} type="button" aria-current={i === position}
      tabIndex={i === position ? 0 : -1} onClick={() => go(i)}
      title={[item.flow, item.step && `Step ${item.step}`, item.label].filter(Boolean).join(' · ')}>
      {item.diff ? <canvas width={90} height={60} aria-hidden="true" ref={canvas => {
        if (canvas) canvas.getContext('2d')?.drawImage(item.diff!, 0, 0, canvas.width, canvas.height)
      }}/> : <img alt="" loading="lazy" src={asset(item.hash)}/>}
      <span>
        <small>{item.step ? `Step ${item.step}` : `${i + 1} / ${items.length}`}</small>
        <strong>{item.label}</strong>
      </span>
      {item.failure && <CircleX size={14} color="var(--danger)" aria-label="Failed"/>}
    </button>)}
  </nav>
}

function Lightbox({ items, index, dismiss }: { items: ViewerItem[]; index: number; dismiss: () => void }) {
  const phone = usePhone()
  const modal = useRef<HTMLDialogElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const drag = useRef<{ x: number; y: number } | null>(null)
  const [position, setPosition] = useState(index)
  const [source, setSource] = useState<Source>(sourceOf(items[index]))
  const [zoom, setZoom] = useState<number>()
  const [error, setError] = useState(false)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [bounds, setBounds] = useState({ width: 0, height: 0 })
  const item = items[position]
  const paired = !!item.approvedHash && !!item.currentHash
  const samePair = (entry: ViewerItem) => entry.step === item.step && entry.flow === item.flow &&
    entry.approvedHash === item.approvedHash && entry.currentHash === item.currentHash
  const hasDiff = paired && items.some(entry => entry.diff && samePair(entry))
  const hash = (source === 'approved' ? item.approvedHash : item.currentHash) ?? item.hash
  const diff = source === 'diff' ? item.diff : undefined
  const failed = !!item.failure || item.status?.startsWith('failed')
  const title = item.title || item.label
  const fit = size.width && size.height ? Math.min(bounds.width / size.width, bounds.height / size.height) : 1
  const scale = zoom ?? fit

  useLayoutEffect(() => {
    const dialog = modal.current!
    const pane = stage.current!
    const origin = document.activeElement
    const { scrollX, scrollY } = window
    dialog.showModal()
    const resize = new ResizeObserver(([entry]) => {
      setBounds({ width: entry.contentRect.width, height: entry.contentRect.height })
    })
    resize.observe(pane)
    const close = () => dialog.close()
    window.addEventListener('hashchange', close)
    return () => {
      resize.disconnect()
      window.removeEventListener('hashchange', close)
      if (origin instanceof HTMLElement && origin.isConnected) {
        origin.focus({ preventScroll: true })
        window.scrollTo(scrollX, scrollY)
      }
    }
  }, [])

  useLayoutEffect(() => {
    if (diff) setSize({ width: diff.width, height: diff.height })
  }, [diff])

  useLayoutEffect(() => {
    const pane = stage.current!
    pane.scrollTo((pane.scrollWidth - pane.clientWidth) / 2, (pane.scrollHeight - pane.clientHeight) / 2)
  }, [scale, position, size])

  function go(next: number, mode?: Source) {
    if (!items[next]) return
    const target = mode ?? sourceOf(items[next])
    if (position === next && source === target) return
    setPosition(next)
    setSource(target)
    setZoom(undefined)
    setSize({ width: 0, height: 0 })
    setError(false)
  }
  function compare(target: Source) {
    if (source === target) return
    const alternate = sourceOf(item) === target ? position :
      items.findIndex(entry => sourceOf(entry) === target && samePair(entry))
    go(alternate < 0 ? position : alternate, target)
  }
  function zoomBy(factor: number) {
    setZoom(Math.max(Math.min(fit, .1), Math.min(Math.max(fit, 8), scale * factor)))
  }
  function onKey(event: KeyboardEvent) {
    if (event.ctrlKey || event.metaKey || event.altKey) return
    switch (event.key) {
      case 'ArrowLeft':
      case 'ArrowRight': {
        const direction = event.key === 'ArrowLeft' ? -1 : 1
        if (event.shiftKey || items.length === 1) stage.current?.scrollBy(direction * 100, 0)
        else go(position + direction)
        break
      }
      case 'ArrowUp': stage.current?.scrollBy(0, -100); break
      case 'ArrowDown': stage.current?.scrollBy(0, 100); break
      case 'Home': go(0); break
      case 'End': go(items.length - 1); break
      case '+': case '=': zoomBy(1.25); break
      case '-': zoomBy(.8); break
      case '0': setZoom(undefined); break
      case '1': setZoom(1); break
      default: return
    }
    event.preventDefault()
  }
  const dimensions = { width: size.width * scale, height: size.height * scale }
  return <dialog className="viewer" ref={modal} aria-label="Screenshot viewer" onClose={dismiss} onKeyDown={onKey}>
    <header>
      <div className="viewer-context" aria-live="polite">
        <div className="viewer-path">
          {item.flow && <><span title={item.flow}>{item.flow}</span><ChevronRight size={14}/></>}
          {item.step && <><span>Step {item.step}</span><ChevronRight size={14}/></>}
          <strong title={title}>{title}</strong>
        </div>
        <div className="viewer-state">
          {(item.status || item.failure) && <span className={failed ? 'bad' : item.status?.startsWith('passed') ? 'good' : ''}>
            {failed ? <CircleX size={14}/> : item.status?.startsWith('passed') && <CircleCheck size={14}/>}
            {item.failure ? 'Failed' : item.status}
          </span>}
          {source === 'approved' && item.approvedLabel && <span>{item.approvedLabel}</span>}
          {item.detail && <small title={item.detail}>{item.detail}</small>}
        </div>
      </div>
      {paired ? <div className="viewer-compare" role="group" aria-label="Compare evidence">
        <button type="button" aria-pressed={source === 'approved'} onClick={() => compare('approved')}>Approved</button>
        <button type="button" aria-pressed={source === 'current'} onClick={() => compare('current')}>Current</button>
        {hasDiff && <button type="button" aria-pressed={source === 'diff'} onClick={() => compare('diff')}>Diff</button>}
      </div> : <span className="viewer-source">{source === 'approved' ? 'Approved' : source === 'diff' ? 'Diff' : 'Current'}</span>}
      <button type="button" onClick={() => modal.current?.close()} aria-label="Close screenshot" title="Close (Esc)"><X size={22}/></button>
      {item.failure && <p className="viewer-failure" role="status">{item.failure}</p>}
    </header>
    <div ref={stage} className="viewer-stage" tabIndex={0} aria-label="Screenshot area"
      onPointerDown={event => {
        if (event.pointerType !== 'mouse' || event.button !== 0) return
        const pane = event.currentTarget
        pane.setPointerCapture(event.pointerId)
        drag.current = { x: event.clientX + pane.scrollLeft, y: event.clientY + pane.scrollTop }
      }}
      onPointerMove={event => {
        if (drag.current) event.currentTarget.scrollTo(drag.current.x - event.clientX, drag.current.y - event.clientY)
      }}
      onLostPointerCapture={() => { drag.current = null }}>
      {error ? <p role="alert">Screenshot unavailable.</p> : diff ?
        <canvas key={position} aria-label={item.label} width={diff.width} height={diff.height}
          style={dimensions} ref={canvas => { if (canvas) canvas.getContext('2d')?.drawImage(diff, 0, 0) }}/> :
        <img key={`${position}-${source}`} src={asset(hash)} alt={item.label} draggable={false} style={dimensions}
          onLoad={({ currentTarget: img }) => setSize({ width: img.naturalWidth, height: img.naturalHeight })}
          onError={() => setError(true)}/>}
    </div>
    <Filmstrip {...{ items, position, go }}/>
    <footer>
      <div>
        <button type="button" disabled={position === 0} aria-label="Previous screenshot" onClick={() => go(position - 1)}><ChevronLeft/></button>
        <span className="mono">{position + 1} / {items.length}</span>
        <button type="button" disabled={position === items.length - 1} aria-label="Next screenshot" onClick={() => go(position + 1)}><ChevronRight/></button>
      </div>
      <div>
        <button type="button" aria-label="Zoom out" onClick={() => zoomBy(.8)}><Minus size={18}/></button>
        {!phone && <span className="mono">{Math.round(scale * 100)}%</span>}
        <button type="button" className="mono" aria-label="Actual size" title="Actual size (1)" onClick={() => setZoom(1)}>
          {phone ? `${Math.round(scale * 100)}%` : '1:1'}
        </button>
        <button type="button" aria-label="Zoom in" onClick={() => zoomBy(1.25)}><Plus size={18}/></button>
        <button type="button" aria-label="Fit screenshot" title="Fit (0)" onClick={() => setZoom(undefined)}><Maximize size={16}/>Fit</button>
      </div>
    </footer>
  </dialog>
}
