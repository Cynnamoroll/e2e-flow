'use client'

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, ArrowUpRight, ChevronDown, CircleAlert, Columns3, Download, Ellipsis, History as RunsIcon, RefreshCw, Workflow } from 'lucide-react'
import type { Issue } from '../shared/board'
import { ViewerProvider } from '../src/Viewer'
import Board from '../src/Board'
import Explorer from '../src/Explorer'
import MapView from '../src/Map'
import { isDistinctChange, review } from '../src/review'
import { guest } from '../src/source'
import { historyView, useRunHistory, type History } from './useRunHistory'

type Props = { initialHistory: History | null }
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

function workspace(route: string, data: History | null, places: Places) {
  const params = query(route)
  const run = params.has('run') ? data?.runs.find(item => item.id === params.get('run')) : data?.runs[0]
  let step = stepOf(params)
  const entries = run && (step !== null || params.has('node'))
    ? review(run, data?.runs.find(item => item.id === data.baselineId)) : []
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
    if (pageOf(route) === target) return route || section
    if (!run || !params.size) return section

    const previous = places[target]
    const saved = query(previous ?? '')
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
      } else if (target === 'Runs' || entry.failure || (target === 'Issues' && isDistinctChange(entry, Number(step), entries))) {
        next.set('step', step)
      }
      if (params.has('view') && (next.has('step') || next.has('visit'))) next.set('view', params.get('view')!)
    }
    return `${section}?${next}`
  }
  return { run, href }
}

function Tools({ refresh, loading }: { refresh: () => void; loading: boolean }) {
  const menu = useRef<HTMLDivElement>(null)
  const actions = <>
    <button title="Refresh runs" aria-label="Refresh runs" disabled={loading} onClick={refresh}>
      <RefreshCw size={15}/><span>Refresh runs</span>
    </button>
    <a href="/api/export" download><Download size={15}/>Export</a>
  </>
  return <div className="shell-tools">
    {actions}
    <button className="shell-more" popoverTarget="run-actions" aria-label="Run actions"><Ellipsis size={18}/></button>
    <div id="run-actions" className="shell-menu" popover="auto" ref={menu}
      onClick={() => menu.current?.hidePopover()}>{actions}</div>
  </div>
}

function scrollPosition(route: string) {
  const panes = ['.rail', '.issueList', '.issueDetail', '.map-details'].flatMap(selector => {
    const element = document.querySelector(selector)
    return element ? [{ selector, top: element.scrollTop }] : []
  })
  return { route, top: window.scrollY, panes }
}

function App({ initialHistory }: Props) {
  const { state, error, loading, refresh, inspect, resume } = useRunHistory(initialHistory)
  const [hash, setHash] = useState('')
  const { data, route } = historyView(state, hash)
  const latestId = state.latest?.runs[0]?.id
  const [seenId, setSeenId] = useState(latestId)
  const [places, setPlaces] = useState<Places>({})
  const [back, setBack] = useState('')
  const [ticket, setTicket] = useState<Issue>()
  const page = pageOf(route)
  const positions = useRef<Partial<Record<Page, ReturnType<typeof scrollPosition>>>>({})
  const { run, href } = workspace(page === 'Board' ? back : route, data, places)
  const projects = [...new Set(data?.runs.map(item => item.project))]

  useEffect(() => { setHash(currentRoute()) }, [])
  useEffect(() => {
    function navigate() {
      const next = currentRoute()
      const destination = pageOf(next)
      if (destination !== page && page !== 'Board') {
        const previous = route || '#map'
        positions.current[page] = scrollPosition(previous)
        setPlaces(saved => ({ ...saved, [page]: previous }))
        if (destination === 'Board') {
          const context = query(previous)
          if (run && !context.has('run')) {
            context.set('run', run.id)
            setBack(`${previous.split('?')[0]}?${context}`)
          } else setBack(previous)
        }
      }
      resume()
      setHash(next)
      if (destination !== 'Board') setTicket(undefined)
    }
    window.addEventListener('hashchange', navigate)
    return () => window.removeEventListener('hashchange', navigate)
  }, [resume, route, page, run])

  useLayoutEffect(() => {
    const saved = positions.current[page]
    if (saved && saved.route === route) {
      for (const { selector, top } of saved.panes) document.querySelector(selector)?.scrollTo(0, top)
      window.scrollTo(0, saved.top)
    } else window.scrollTo(0, 0)
  }, [page])

  function report(issue: Issue) {
    if (guest) return
    setTicket(issue)
    location.hash = 'board'
  }
  const newer = !!run && latestId !== run.id
  useEffect(() => {
    if (!newer || !seenId) setSeenId(latestId)
  }, [latestId, newer, seenId])

  return <>
    <title>{`${page} | e2e flow`}</title>
    <header className={guest ? 'top shell shell-demo' : 'top shell'}>
      <a className="shell-brand" href="#map" onClick={resume} aria-label="e2e flow">
        <img src="/flow-mark.svg" width="28" height="28" alt=""/><span>e2e flow</span>
      </a>
      {page !== 'Board' && run && (!guest || projects.length > 1) && <>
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
        {tabs.map(([name, Icon]) => <a key={name} href={href(name)} aria-current={page === name ? 'page' : undefined}>
          <Icon size={16}/>{name}
        </a>)}
      </nav>
      {guest ? <div className="sample-tools">
        <div className="sample-label"><strong>Synthetic sample</strong><span>Read-only</span></div>
        <a href="https://github.com/Cynnamoroll/e2e-flow#run-locally" target="_blank" rel="noopener noreferrer">
          Run locally<ArrowUpRight size={15}/>
        </a>
      </div> : page !== 'Board' && <Tools refresh={refresh} loading={loading}/>}
    </header>
    <main className={`wrap content${page === 'Map' && data?.runs.length ? ' shell-map' : ''}`}
      onChangeCapture={() => { if (page === 'Issues') inspect() }}
      onClickCapture={event => {
        if ((event.target as Element).closest('button[aria-pressed], .map-controls')) inspect()
      }}>
      {!guest && page === 'Board' ? <>
        {back && <a className="shell-back" href={back}><ArrowLeft size={15}/>Back to {pageOf(back)}</a>}
        <Board issue={ticket} returnTo={back}/>
      </> : <>
        {!guest && newer && seenId && seenId !== latestId && <div className="live-history" role="status">
          <a href={page === 'Map' ? '#map' : '#runs'} onClick={resume}>
            New run available <ArrowRight size={15}/>
          </a>
        </div>}
        {error && <p className="message bad" role="alert">
          Run history unavailable. {data && 'Showing the last known runs. '}Retrying automatically.
        </p>}
        {!data && loading && <p className="empty" role="status">Loading run history…</p>}
        {data && (data.runs.length ? page === 'Map' ? <MapView {...data} route={route} report={report}/> :
          <Explorer {...data} route={route} mapHref={href('Map')} busy={loading || error} refresh={refresh} report={report}/> :
          <div className="panel empty">No runs yet. Synced runs will appear here automatically.</div>)}
      </>}
    </main>
  </>
}

export default function Dashboard(props: Props) {
  return <ViewerProvider><App {...props}/></ViewerProvider>
}
