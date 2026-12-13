import { ArrowLeft, CircleAlert, CircleX, FileText } from 'lucide-react'
import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import type { Run } from '../shared/schema'
import { runLabel, type Entry } from './review'
import { asset, useViewer, type ViewerItem } from './Viewer'
import { captureItem } from './Visual'

type Row = { run: Run; entry: Entry; steps: Entry[]; index: number }
type Props = {
  rows: Row[]
  baseline?: Run
  params: URLSearchParams
  detail: (row: Row) => ReactNode
}

export function issueLink(id: string, index: number, view?: string) {
  const params = new URLSearchParams({ run: id, step: String(index) })
  if (view) params.set('view', view)
  return `#issues?${params}`
}

export default function Issues({ rows, baseline, params, detail }: Props) {
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState('')
  const [runId, setRunId] = useState('')
  const open = useViewer()
  const list = useRef<HTMLElement>(null)
  const back = useRef<HTMLAnchorElement>(null)
  const last = useRef<HTMLAnchorElement | null>(null)
  const runs = [...new Set(rows.map(row => row.run))]
  const search = query.trim().toLowerCase()
  const visible = rows.filter(({ entry, run }) =>
    (!runId || run.id === runId) &&
    (!kind || (kind === 'Failed' ? entry.failure : kind === 'Changed' ? entry.changes.length :
      entry.changes.some(view => view === kind))) &&
    (!search || `${entry.flow} / ${entry.title} ${entry.failure || ''} ${run.project} ${run.id}`.toLowerCase().includes(search)))
  const expanded = params.has('step')
  const selected = expanded ? visible.find(row =>
    row.run.id === params.get('run') && String(row.index) === params.get('step')) : visible[0]
  const gallery: ViewerItem[] = []

  useLayoutEffect(() => {
    if (expanded) {
      const current = list.current?.querySelector<HTMLAnchorElement>('[aria-current]')
      if (current) {
        last.current = current
        if (!back.current?.offsetWidth) current.scrollIntoView({ block: 'nearest' })
      }
      if (back.current?.offsetWidth) back.current.focus({ preventScroll: true })
    } else if (last.current) {
      last.current.focus({ preventScroll: true })
      last.current = null
    }
  }, [expanded, selected?.index, selected?.run.id])

  function filtersChanged() {
    if (expanded) location.replace('#issues')
    if (list.current) list.current.scrollTop = 0
    last.current = null
  }

  function navigate(event: KeyboardEvent<HTMLAnchorElement>, index: number) {
    const target = { ArrowUp: index - 1, ArrowDown: index + 1, Home: 0, End: visible.length - 1 }[event.key]
    if (typeof target !== 'number' || event.altKey || event.ctrlKey || event.metaKey) return
    event.preventDefault()
    const anchor = list.current?.querySelectorAll<HTMLAnchorElement>('.issueRow')[target]
    if (!anchor) return
    anchor.focus({ preventScroll: true })
    anchor.scrollIntoView({ block: 'nearest' })
    if (!back.current?.offsetWidth) location.replace(anchor.hash)
  }

  return <div className="issueWorkspace" data-open={expanded}>
    <aside className="panel issueList" ref={list} aria-label="Issue list">
      <div className="issueFilters">
        <div className="section">
          <h1>Issues <span className="muted" role="status">{visible.length} of {rows.length}</span></h1>
          {query || kind || runId
            ? <button onClick={() => { setQuery(''); setKind(''); setRunId(''); filtersChanged() }}>Clear filters</button>
            : <span className="muted">Failures first</span>}
        </div>
        <input type="search" aria-label="Search issues" placeholder="Search flow, step or failure" value={query}
          onChange={e => { setQuery(e.target.value); filtersChanged() }}/>
        <div className="row">
          <select aria-label="Filter issues" value={kind} onChange={e => { setKind(e.target.value); filtersChanged() }}>
            <option value="">All issues</option>
            {['Failed', 'Changed', 'Visual', 'Motion', 'Brand'].map(name => <option key={name}>{name}</option>)}
          </select>
          <select aria-label="Filter by run" value={runId} onChange={e => { setRunId(e.target.value); filtersChanged() }}>
            <option value="">All runs</option>
            {runs.map(run => <option key={run.id} value={run.id}>{runLabel(run)} · {run.id}</option>)}
          </select>
        </div>
      </div>
      {!visible.length && <p className="empty">{rows.length ? 'No matching issues.' : 'No failures or changes found.'}</p>}
      {visible.map((row, i) => {
        const { run, index, entry } = row
        const title = `${entry.flow} / ${entry.title}`
        const shot = captureItem(run, entry, index, 'current')
        const position = gallery.length
        if (shot) gallery.push(shot)
        return <div className="issueItem" key={`${run.id}:${index}`}>
          {shot ? <button className="issueThumb" aria-label={`View screenshot: ${title}`} onClick={() => open(gallery, position)}>
            <img src={asset(shot.hash)} alt="" loading="lazy"/>
          </button> : <span className="issueText"><FileText size={18}/></span>}
          <a className="issueRow" href={issueLink(run.id, index)} aria-current={row === selected ? 'true' : undefined}
            onKeyDown={e => navigate(e, i)} title={`${title} · ${run.id}`}>
            {entry.failure ? <CircleX size={16} color="var(--danger)"/> : <CircleAlert size={16} color="var(--warning)"/>}
            <div>
              {runs.length > 1 && <small>{run.id.slice(0, 8)}</small>}
              <strong>{title}</strong>
              <p className="muted">{entry.failure || `${entry.changes.join(', ')} changed`}</p>
            </div>
          </a>
        </div>
      })}
    </aside>
    <section className="panel issueDetail detail" aria-label="Issue details"
      key={`${selected?.run.id}:${selected?.index}:${baseline?.id}`}
      onKeyDown={e => { if (e.key === 'Escape' && back.current?.offsetWidth) back.current.click() }}>
      <div className="issueContext row">
        <a href="#issues" className="issueBack" ref={back}><ArrowLeft size={14}/>Back to issues</a>
        {selected && <>
          <span className="muted" title={selected.run.id}>{runLabel(selected.run)} · {selected.run.id.slice(0, 8)}</span>
          {baseline ? <a href={`#runs?run=${encodeURIComponent(baseline.id)}`} title={baseline.id}>
            Baseline: {baseline.id.slice(0, 8)}
          </a> : <span className="muted">No approved baseline</span>}
        </>}
      </div>
      {selected ? detail(selected) : <p className="empty">{expanded ? 'Issue unavailable.' : 'No issue selected.'}</p>}
    </section>
  </div>
}
