'use client'

import { useEffect, useState } from 'react'
import { ArrowRight, Bug, Columns3, Download, GitPullRequestArrow, ListVideo, Network, RefreshCw } from 'lucide-react'
import { ViewerProvider } from '../src/Viewer'
import Board from '../src/Board'
import Explorer from '../src/Explorer'
import MapView from '../src/Map'
import { historyView, useRunHistory, type History } from './useRunHistory'
import './live-history.css'

type Props = { initialHistory: History | null }
type Ticket = { title: string; description: string; url?: string }

function App({ initialHistory }: Props) {
  const { state, error, loading, refresh, inspect, resume } = useRunHistory(initialHistory)
  const [hash, setHash] = useState('')
  const { data, route } = historyView(state, hash)
  const latestId = state.latest?.runs[0]?.id
  const [seenId, setSeenId] = useState(latestId)
  const [lastMap, setLastMap] = useState<string>()
  const [ticket, setTicket] = useState<Ticket>()
  const section = route.split('?')[0]
  const page = section === '#board' ? 'Board' : section === '#issues' ? 'Issues' :
    section === '#runs' ? 'Runs' : 'Map'

  useEffect(() => {
    setHash(location.hash)
    function navigate(event: HashChangeEvent) {
      const previous = new URL(event.oldURL).hash
      if (previous.split('?')[0] === '#map') setLastMap(previous)
      resume()
      setHash(location.hash)
      if (location.hash !== '#board') setTicket(undefined)
    }
    window.addEventListener('hashchange', navigate)
    return () => window.removeEventListener('hashchange', navigate)
  }, [resume])

  const selectedId = (hash: string) => new URLSearchParams(hash.split('?')[1]).get('run') ?? data?.runs[0]?.id
  const mapHref = lastMap && selectedId(lastMap) === selectedId(route) ? lastMap : undefined
  const selected = selectedId(route)
  const newer = latestId && latestId !== selected && data?.runs.some(run => run.id === selected)
  useEffect(() => {
    if (!newer || !seenId || page === 'Board') setSeenId(latestId)
  }, [latestId, newer, seenId, page])

  return <>
    <title>{`${page} | e2e flow`}</title>
    <header className="top">
      <div className="wrap">
        <div className="wordmark"><GitPullRequestArrow className="mark" size={34}/>e2e flow</div>
        <nav className="tabs" aria-label="Workspace">
          {([['Map', Network], ['Runs', ListVideo], ['Issues', Bug], ['Board', Columns3]] as const).map(([name, Icon]) =>
            <a key={name} href={`#${name.toLowerCase()}`} aria-current={page === name ? 'page' : undefined}>
              <Icon size={17}/>{name}
            </a>)}
        </nav>
        {page !== 'Board' && <div className="tools">
          <button className="action" title="Refresh runs" aria-label="Refresh runs" onClick={refresh} disabled={loading}><RefreshCw size={16}/></button>
          <a className="action" href="/api/export" download><Download size={16}/>Export</a>
        </div>}
      </div>
    </header>
    <main className="wrap content" onChangeCapture={() => { if (page === 'Issues') inspect() }}
      onClickCapture={event => {
        if ((event.target as Element).closest('button[aria-pressed], .map-controls')) inspect()
      }}>
      {page === 'Board' ? <Board issue={ticket}/> : <>
        {newer && seenId && seenId !== latestId && <div className="live-history" role="status">
          <a href={page === 'Map' ? '#map' : '#runs'} onClick={resume}>
            View latest run <ArrowRight size={15}/>
          </a>
        </div>}
        {error && <p className="message bad" role="alert">
          Run history unavailable. {data && 'Showing the last known runs. '}Retrying automatically.
        </p>}
        {!data && loading && <p className="empty" role="status">Loading run history…</p>}
        {data && (data.runs.length ? page === 'Map' ? <MapView {...data} route={route}/> :
          <Explorer {...data} route={route} mapHref={mapHref} busy={loading || !!error} refresh={refresh}
            report={issue => { setTicket(issue); location.hash = 'board' }}/> :
          <div className="panel empty">No runs yet. Synced runs will appear here automatically.</div>)}
      </>}
    </main>
  </>
}

export default function Dashboard(props: Props) {
  return <ViewerProvider><App {...props}/></ViewerProvider>
}
