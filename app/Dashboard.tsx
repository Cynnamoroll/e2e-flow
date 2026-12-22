'use client'

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, ArrowRight, ArrowUpRight, ChevronDown, CircleAlert, Columns3, Download, Ellipsis, History as RunsIcon, RefreshCw, Workflow } from 'lucide-react'
import type { Issue } from '../shared/board'
import { ViewerProvider } from '../src/Viewer'
import LocalBoard from '../src/Board'
import Explorer from '../src/Explorer'
import MapView from '../src/Map'
import { PhoneBack, usePhone, usePhonePositions } from '../src/Phone'
import { isDistinctChange, resolveBaselineId, review, scopedBaselinesMap } from '../src/review'
import { guest } from '../src/source'
import { useWorkspace, type TeamHistory } from '../src/Workspace'
import { historyView, useRunHistory, type History } from './useRunHistory'

type Props = { initialHistory: History | null; samplePicker?: ReactNode; sampleTools?: ReactNode }
const pages = [['Map', Workflow], ['Runs', RunsIcon], ['Issues', CircleAlert], ['Board', Columns3]] as const
const tabs = guest ? pages.filter(([name]) => name !== 'Board') : pages
type Page = typeof tabs[number][0]
type Places = Partial<Record<Page, string>>

function currentRoute() {
  if (guest && location.hash.split('?')[0] === '#board') history.replaceState(history.state, '', '#map')
  return location.hash
}

function pageOf(hash: string): Page {
  const section = hash.split('?')[0]
  return tabs.find(([name]) => section === `#${name.toLowerCase()}`)?.[0] ?? 'Map'
}

const query = (hash: string) => new URLSearchParams(hash.split('?')[1])
const stepOf = (params: URLSearchParams) => params.get('step') ?? params.get('visit')

function workspace(route: string, data: History | null, places: Places, phone: boolean) {
  const params = query(route)
  const run = params.has('run') ? data?.runs.find(item => item.id === params.get('run')) : data?.runs[0]
  let step = stepOf(params)
  const entries = run && (step !== null || params.has('node'))
    ? review(
      run,
      data?.runs.find(item => item.id === resolveBaselineId(run, data.baselineId, data.baselinesByScope)),
      data ? scopedBaselinesMap(data.runs, data.baselinesByScope) : undefined,
    ) : []
  if (run && step === null && params.has('node')) {
    const visits = entries.flatMap((entry, index) => {
      const flow = run.flows[entry.flowIndex]
      return entry.capture?.screenId === params.get('node') &&
        (!params.has('flow') || params.get('flow') === flow.name) &&
        (!params.has('flowId') || params.get('flowId') === flow.id) ? [index] : []
    })
    if (visits.length === 1) step = String(visits[0])
  }
  const entry = step !== null ? entries[Number(step)] : undefined
  const screen = entry?.capture?.screenId

  function href(target: Page) {
    const section = `#${target.toLowerCase()}`
    if (target === 'Board') return section
    if (pageOf(route) === target && !(phone && (target === 'Runs' || target === 'Issues') && params.has('step')))
      return route || section
    if (!run || !params.size) return section

    const previous = places[target]
    const saved = query(previous ?? '')
    if (phone && (target === 'Runs' || target === 'Issues')) {
      const list = new URLSearchParams({ run: run.id })
      const source = saved.get('run') === run.id && pageOf(route) !== target ? saved : params
      for (const key of target === 'Issues' ? ['flow', 'flowId', 'kind', 'q', 'scope'] : ['flow', 'flowId']) {
        if (source.has(key)) list.set(key, source.get(key)!)
      }
      if (list.get('scope') === 'all') list.delete('run')
      return `${section}?${list}`
    }
    const sameFlow = ['flow', 'flowId'].every(key => params.get(key) === saved.get(key))
    if (previous && saved.get('run') === run.id) {
      if (stepOf(saved) === step && (step !== null || sameFlow)) return previous
      if (target === 'Map' && sameFlow && screen && saved.get('node') === screen && !saved.has('visit')) return previous
    }

    const next = new URLSearchParams({ run: run.id })
    for (const key of ['flow', 'flowId']) if (params.has(key)) next.set(key, params.get(key)!)
    if (entry && step !== null) {
      if (target === 'Map' && screen) {
        next.set('node', screen)
        next.set('visit', step)
        if (entry.failure) next.set('review', '1')
      } else if (target === 'Runs' || entry.failure || (target === 'Issues' && (isDistinctChange(entry, Number(step), entries) || entry.findings.length > 0))) {
        next.set('step', step)
      }
      if (params.has('view') && (next.has('step') || next.has('visit'))) next.set('view', params.get('view')!)
    }
    return `${section}?${next}`
  }
  return { run, href }
}

function Tools({ refresh, loading, exportHref = '/api/export' }: {
  refresh: () => void; loading: boolean; exportHref?: string
}) {
  const menu = useRef<HTMLDivElement>(null)
  const actions = <>
    <button title="Refresh runs" aria-label="Refresh runs" disabled={loading} onClick={() => refresh()}>
      <RefreshCw size={15}/><span>Refresh runs</span>
    </button>
    <a href={exportHref} download><Download size={15}/>Export</a>
  </>
  return <div className="shell-tools">
    {actions}
    <button className="shell-more" popoverTarget="run-actions" aria-label="Run actions"><Ellipsis size={18}/></button>
    <div id="run-actions" className="shell-menu" popover="auto" ref={menu}
      onClick={() => menu.current?.hidePopover()}>{actions}</div>
  </div>
}

function scrollPosition(route: string) {
  const panes = ['.rail', '.issueList', '.issueDetail', '.map-drawer'].flatMap(selector => {
    const element = document.querySelector(selector)
    return element ? [{ selector, top: element.scrollTop }] : []
  })
  const active = document.activeElement
  const focus = active instanceof HTMLAnchorElement ? active.hash : active?.getAttribute('data-map-focus')
  const canonical = document.querySelector<HTMLElement>('[data-map-location]')?.dataset.mapLocation
  return { route, top: window.scrollY, panes, focus, canonical }
}

type ShellProps = Pick<TeamHistory, 'data' | 'route' | 'latestId' | 'loading' | 'refresh' | 'inspect' | 'resume'> & {
  error: string | null
  setHash: (hash: string) => void
  samplePicker?: ReactNode
  sampleTools?: ReactNode
  account?: ReactNode
  empty?: ReactNode
  exportHref?: string
}

export function DashboardShell({
  data, route, latestId, loading, refresh, inspect, resume, error, setHash, samplePicker, sampleTools, account, empty, exportHref,
}: ShellProps) {
  const team = useWorkspace()
  const phone = usePhone()
  const Board = team?.Board ?? LocalBoard
  const [seenId, setSeenId] = useState(latestId)
  const [places, setPlaces] = useState<Places>({})
  const [back, setBack] = useState('')
  const [ticket, setTicket] = useState<Issue>()
  const page = pageOf(route)
  const positions = useRef(new Map<string, ReturnType<typeof scrollPosition>>())
  const { run, href } = workspace(page === 'Board' ? back : route, data, places, phone)
  function tabHref(name: Page) {
    if (name !== 'Map') return href(name)
    if (!run || !query(route).size) return '#map'
    const filters = new URLSearchParams({ run: run.id })
    const params = query(route)
    for (const key of ['flow', 'flowId', 'area', 'status']) if (params.has(key)) filters.set(key, params.get(key)!)
    return `#map?${filters}`
  }
  usePhonePositions(phone, route, !!data || page === 'Board' || !!error)
  const projects = [...new Set(data?.runs.map(item => item.project))]

  useEffect(() => { setHash(currentRoute()) }, [setHash])
  useLayoutEffect(() => {
    if (phone) return
    const previous = history.scrollRestoration
    history.scrollRestoration = 'manual'
    return () => { history.scrollRestoration = previous }
  }, [phone])
  useEffect(() => {
    function navigate() {
      const next = currentRoute()
      const destination = pageOf(next)
      const previous = route || '#map'
      if (!phone && (page === 'Map' || destination !== page)) {
        const position = scrollPosition(previous)
        for (const key of [previous, position.canonical]) {
          if (!key) continue
          positions.current.delete(key)
          positions.current.set(key, position)
          if (positions.current.size > 48) positions.current.delete(positions.current.keys().next().value!)
        }
      }
      if (destination !== page && page !== 'Board') {
        setPlaces(saved => ({ ...saved, [page]: previous }))
        if (destination === 'Board') {
          const context = query(previous)
          if (run && !context.has('run')) {
            context.set('run', run.id)
            setBack(`${previous.split('?')[0]}?${context}`)
          } else setBack(previous)
        }
      }
      if (!team || destination !== 'Board') resume()
      setHash(next)
      if (destination !== 'Board') setTicket(undefined)
    }
    window.addEventListener('hashchange', navigate)
    return () => window.removeEventListener('hashchange', navigate)
  }, [resume, route, page, run, setHash, team, phone])

  const mapRoute = page === 'Map' ? route || '#map' : ''
  const ready = !!data || page === 'Board' || !!error
  useLayoutEffect(() => {
    if (phone || !ready) return
    const saved = positions.current.get(route || '#map')
    if (page === 'Map') {
      const target = saved?.focus && Array.from(document.querySelectorAll<HTMLElement>('main a[href], [data-map-focus]'))
        .find(item => (item instanceof HTMLAnchorElement ? item.hash : item.dataset.mapFocus) === saved.focus)
      if (target) {
        const details = target.closest('details')
        if (details) details.open = true
        target.focus({ preventScroll: true })
      } else if (route && document.activeElement === document.body) {
        document.querySelector<HTMLElement>('.map-view h1')?.focus({ preventScroll: true })
      }
    }
    if (saved) {
      for (const { selector, top } of saved.panes) document.querySelector(selector)?.scrollTo(0, top)
      window.scrollTo(0, saved.top)
    } else window.scrollTo(0, 0)
  }, [page, phone, mapRoute, ready])

  function report(issue: Issue) {
    if (guest || team?.scope.role === 'viewer') return
    setTicket(team && issue.url?.startsWith('/#') ? { ...issue, url: location.pathname + issue.url.slice(1) } : issue)
    location.hash = 'board'
  }
  const newer = !!run && !!latestId && latestId !== run.id
  useEffect(() => {
    if (!newer || !seenId) setSeenId(latestId)
  }, [latestId, newer, seenId])

  return <ViewerProvider>
    <title>{`${page} | e2e flow`}</title>
    <header className={guest ? 'top shell shell-demo' : team ? 'top shell shell-team' : 'top shell'}>
      <a className="shell-brand" href={guest ? '/' : '#map'} onClick={resume} aria-label="e2e flow">
        <img src="/flow-mark.svg" width="28" height="28" alt=""/><span>e2e flow</span>
      </a>
      {guest && samplePicker}
      {team ? <a className="shell-project" href="/" aria-label="Projects" title={`Projects · ${team.scope.project}`}>
        <span>{team.scope.project}</span><ChevronDown size={14}/>
      </a> : (page !== 'Board' || phone) && run && (!guest || (!samplePicker && !phone && projects.length > 1)) && <>
        <span className="shell-separator" aria-hidden="true">/</span>
        <label className="shell-project" title={run.project}>
          <span aria-hidden="true">{run.project}</span><ChevronDown size={13}/>
          <select aria-label="Choose project" value={run.project} onChange={event => {
            const next = data?.runs.find(item => item.project === event.target.value)
            if (next) location.hash = `#${page.toLowerCase()}?${new URLSearchParams({ run: next.id })}`
          }}>
            {projects.map(project => <option key={project}>{project}</option>)}
          </select>
        </label>
      </>}
      <nav className="shell-nav" aria-label="Workspace">
        {tabs.map(([name, Icon]) => <a key={name} href={tabHref(name)} aria-current={page === name ? 'page' : undefined}>
          <Icon size={16}/>{name}
        </a>)}
      </nav>
      {guest ? sampleTools ?? <div className="sample-tools">
        <div className="sample-label"><strong>Synthetic sample</strong><span>Read-only</span></div>
        <a href="https://github.com/Cynnamoroll/e2e-flow#run-locally" target="_blank" rel="noopener noreferrer">
          Run locally<ArrowUpRight size={15}/>
        </a>
      </div> : page !== 'Board' && <Tools refresh={refresh} loading={loading} exportHref={exportHref}/>}
      {account}
    </header>
    <main className={`wrap content${page === 'Map' && data?.runs.length ? ' shell-map' : ''}`}
      onChangeCapture={() => { if (page === 'Issues') inspect() }}
      onPointerDownCapture={team || phone || page === 'Map' ? inspect : undefined}
      onKeyDownCapture={team || phone || page === 'Map' ? inspect : undefined}
      onClickCapture={event => {
        if ((event.target as Element).closest('button[aria-pressed], .map-controls')) inspect()
      }}>
      {!guest && page === 'Board' ? <>
        {back && (phone ? !query(route).has('card') && <PhoneBack href={back}>Back to {pageOf(back)}</PhoneBack> :
          <a className="shell-back" href={back}><ArrowLeft size={15}/>Back to {pageOf(back)}</a>)}
        <Board issue={ticket} returnTo={back}/>
      </> : <>
        {!guest && newer && seenId && seenId !== latestId && <div className="live-history" role="status">
          <a href={page === 'Map' ? '#map' : '#runs'} onClick={resume}>
            New run available <ArrowRight size={15}/>
          </a>
        </div>}
        {error && <p className="message bad" role="alert">{error} {team && <>
          <button className="action" disabled={loading} onClick={() => refresh()}>Retry</button>
          {!data && <a href="#runs">See latest run</a>}
        </>}</p>}
        {!data && loading && <p className="empty" role="status">Loading run history…</p>}
        {data && (data.runs.length ? page === 'Map' ? <MapView {...data} route={route} report={report}/> :
          <Explorer {...data} route={route} mapHref={href('Map')} busy={loading || !!error} refresh={refresh} report={report}/> :
          empty ?? <div className="panel empty">No runs yet. Synced runs will appear here automatically.</div>)}
      </>}
    </main>
  </ViewerProvider>
}

export default function Dashboard({ initialHistory, samplePicker, sampleTools }: Props) {
  const { state, error, loading, refresh, inspect, resume } = useRunHistory(initialHistory)
  const [hash, setHash] = useState('')
  const message = error ? `Run history unavailable. ${state.latest ? 'Showing the last known runs. ' : ''}Retrying automatically.` : null
  return <DashboardShell {...historyView(state, hash)} {...{ loading, refresh, inspect, resume, setHash, samplePicker, sampleTools }}
    latestId={state.latest?.runs[0]?.id} error={message}/>
}
