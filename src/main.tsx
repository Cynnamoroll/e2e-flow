import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Bug, Columns3, Download, GitPullRequestArrow, ListVideo, RefreshCw } from 'lucide-react'
import './style.css'
import Board from './Board'
import Explorer from './Explorer'
import type { Run } from '../shared/schema'

type History = { runs: Run[]; baselineId: string | null }
type Ticket = { title: string; description: string; url?: string }

function App() {
  const [data, setData] = useState<History>()
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [route, setRoute] = useState(location.hash)
  const [ticket, setTicket] = useState<Ticket>()
  const request = useRef<AbortController | null>(null)
  const page = route === '#board' ? 'Board' : route === '#issues' ? 'Issues' : 'Runs'

  async function refresh() {
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    setLoading(true)
    setError('')
    try {
      const response = await fetch('/api/runs', { signal: controller.signal, cache: 'no-store' })
      if (!response.ok) throw Error()
      const record: History = await response.json()
      if (!Array.isArray(record.runs)) throw Error()
      if (!controller.signal.aborted) setData(record)
    } catch {
      if (!controller.signal.aborted) setError('Run history unavailable. Check access and refresh.')
    } finally {
      if (!controller.signal.aborted) setLoading(false)
    }
  }

  useEffect(() => {
    void refresh()
    function navigate() {
      setRoute(location.hash)
      if (location.hash !== '#board') setTicket(undefined)
    }
    window.addEventListener('hashchange', navigate)
    return () => {
      request.current?.abort()
      window.removeEventListener('hashchange', navigate)
    }
  }, [])
  useEffect(() => { document.title = `${page} | e2e flow` }, [page])

  return <>
    <header className="top">
      <div className="wrap">
        <div className="wordmark"><GitPullRequestArrow className="mark" size={34}/>e2e flow</div>
        <nav className="tabs" aria-label="Workspace">
          {([['Runs', ListVideo], ['Issues', Bug], ['Board', Columns3]] as const).map(([name, Icon]) =>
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
    <main className="wrap content">
      {page === 'Board' ? <Board issue={ticket}/> : <>
        {error && <p className="message bad" role="alert">{error}</p>}
        {!data && loading && <p className="empty" role="status">Loading run history…</p>}
        {data && (data.runs.length ?
          <Explorer {...data} route={route} busy={loading || !!error} refresh={refresh}
            report={issue => { setTicket(issue); location.hash = 'board' }}/> :
          <div className="panel empty">No runs yet. Sync a web run, then refresh to inspect it.</div>)}
      </>}
    </main>
  </>
}

createRoot(document.getElementById('root')!).render(<App/>)
