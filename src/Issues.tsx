import { ArrowLeft, ArrowUpRight, ChevronDown, ChevronLeft, ChevronRight, CircleDashed, CircleX, FileText, Search } from 'lucide-react'
import { useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from 'react'
import type { Run } from '../shared/schema'
import { failureSummary, failureTitle } from './failure'
import { runLabel, type Entry } from './review'
import { asset, useViewer, type ViewerItem } from './Viewer'
import { captureItem } from './Visual'

type Row = { run: Run; entry: Entry; steps: Entry[]; index: number }
type Props = {
  rows: Row[]
  runs: Run[]
  baseline?: Run
  params: URLSearchParams
  detail: (row: Row, params: URLSearchParams) => ReactNode
}

const kinds = ['Failed', 'Changed', 'Visual', 'Motion', 'Brand']
const evidence = (name: string) => name === 'Visual' || name === 'Motion' || name === 'Brand'

export function issueLink(id: string, index: number, view?: string, filters?: URLSearchParams) {
  const params = new URLSearchParams({ run: id, step: String(index) })
  if (view) params.set('view', view)
  for (const key of ['flow', 'flowId', 'kind', 'q', 'scope']) {
    const value = filters?.get(key)
    if (value) params.set(key, value)
  }
  return `#issues?${params}`
}

function listLink(filters: URLSearchParams) {
  return filters.size ? `#issues?${filters}` : '#issues'
}

function flowOptions(runs: Run[]) {
  const byName = new Map<string, Set<string>>()
  for (const run of runs) for (const { name, id } of run.flows) {
    if (!byName.has(name)) byName.set(name, new Set())
    byName.get(name)!.add(id)
  }
  return Array.from(byName).flatMap(([name, ids]) => [
    { name, id: '' },
    ...(ids.size > 1 ? Array.from(ids, id => ({ name, id })) : []),
  ])
}

export default function Issues({ rows, runs, baseline, params, detail }: Props) {
  const open = useViewer()
  const list = useRef<HTMLElement>(null)
  const back = useRef<HTMLAnchorElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const last = useRef<HTMLAnchorElement | null>(null)
  const runId = params.get('scope') === 'all' ? '' : params.get('run') || runs[0]?.id || ''
  const scoped = runId ? runs.filter(run => run.id === runId) : runs
  const run = runId ? scoped[0] : undefined
  const flow = params.get('flow') || ''
  const flowId = params.get('flowId') || ''
  const choices = flowOptions(scoped)
  const choice = (name: string, id: string) => id ? JSON.stringify([name, id]) : name
  const kind = params.get('kind') || ''
  const query = params.get('q') || ''
  const search = query.trim().toLowerCase()
  const expanded = params.has('step')
  const filtered = !!(search || kind || flow || flowId)
  const filters = new URLSearchParams(runId ? { run: runId } : { scope: 'all' })
  const base = listLink(filters)
  if (flow) filters.set('flow', flow)
  if (flowId) filters.set('flowId', flowId)
  if (kind) filters.set('kind', kind)
  if (query) filters.set('q', query)
  const listHref = listLink(filters)
  const visible = rows.filter(({ entry, run }) => {
    const source = run.flows[entry.flowIndex]
    return (!runId || run.id === runId) && (!flow || source.name === flow) && (!flowId || source.id === flowId) &&
      (!kind || (kind === 'Failed' ? entry.failure : kind === 'Changed' ? entry.changes.length :
        entry.changes.some(view => view === kind))) &&
      (!search || `${entry.flow} / ${entry.title} ${failureTitle(entry.title, entry.failure)} ${entry.failure || ''} ${run.project} ${run.id}`.toLowerCase().includes(search))
  })
  const failures = visible.filter(row => row.entry.failure)
  const changed = visible.filter(row => row.entry.changes.length)
  const overlap = failures.length + changed.length - visible.length
  const selected = expanded ? visible.find(row =>
    row.run.id === params.get('run') && String(row.index) === params.get('step')) : visible[0]
  const position = selected ? failures.indexOf(selected) : -1
  const view = evidence(kind) ? kind : undefined
  const detailParams = new URLSearchParams(params)
  if (view && !detailParams.has('view')) detailParams.set('view', view)
  const href = (row: Row) => issueLink(row.run.id, row.index, view, filters)
  const gallery: ViewerItem[] = []

  useLayoutEffect(() => {
    list.current!.scrollTop = 0
    last.current = null
  }, [listHref])

  useLayoutEffect(() => {
    const field = input.current!
    if (field.value !== query) field.value = query
  }, [query])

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

  function filter(values: Record<string, string>) {
    // A second change can arrive before React receives the previous hashchange.
    const next = new URLSearchParams(location.hash.split('?')[1])
    next.delete('step')
    next.delete('view')
    if (next.get('scope') === 'all') next.delete('run')
    else if (!next.has('run') && runId) next.set('run', runId)
    for (const [key, value] of Object.entries(values)) {
      if (value) next.set(key, value)
      else next.delete(key)
    }
    location.replace(listLink(next))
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
    <div className="issueHeading">
      <h1>Issues</h1>
      <label className="issueRun" title={run && runLabel(run)}>
        {run ? <>
          <strong>{run.project}</strong>
          <span className="mono">{run.id.slice(0, 8)}</span>
          <span className="issueStatus" data-status={run.status}>{run.status}</span>
          <time dateTime={run.startedAt}>{new Date(run.startedAt).toISOString().slice(0, 19).replace('T', ' ')} UTC</time>
        </> : runId ? 'Run unavailable' : 'All runs'}
        <ChevronDown size={15}/>
        <select aria-label="Filter by run" value={runId} onChange={event => {
          const id = event.target.value
          filter({ run: id, scope: id ? '' : 'all', flow: '', flowId: '' })
        }}>
          <option value="">All runs</option>
          {!scoped.length && runId && <option value={runId}>Run unavailable</option>}
          {runs.map(item => <option key={item.id} value={item.id}>{runLabel(item)} · {item.id.slice(0, 8)}</option>)}
        </select>
      </label>
      <div className="issueCounts" role="status">
        <span><CircleX size={15}/>{failures.length} failed {failures.length === 1 ? 'step' : 'steps'}</span>
        <span><CircleDashed size={15}/>{changed.length} changed</span>
        <span><strong>{visible.length} unique {visible.length === 1 ? 'step' : 'steps'}</strong>
          {overlap > 0 && ` · ${overlap} both failed and changed`}</span>
      </div>
    </div>
    <aside className="panel issueList" ref={list} aria-label="Issue list">
      <div className="issueFilters">
        <div className="issueSearch">
          <Search size={16}/>
          <input ref={input} type="search" aria-label="Search issues" placeholder="Search steps or failures" defaultValue={query}
            onChange={e => filter({ q: e.target.value })}/>
          {filtered && <button onClick={() => location.replace(base)}>Clear filters</button>}
        </div>
        <div className="row">
          <select aria-label="Filter by flow" value={choice(flow, flowId)} onChange={event => {
            const next = choices[event.target.selectedIndex - 1]
            filter({ flow: next?.name || '', flowId: next?.id || '' })
          }}>
            <option value="">All flows</option>
            {choices.map(({ name, id }) => <option key={choice(name, id)} value={choice(name, id)}>
              {name}{id && ` · ${id}`}
            </option>)}
          </select>
          <select aria-label="Filter issues" value={kind} onChange={e => filter({ kind: e.target.value })}>
            <option value="">All evidence</option>
            {kinds.map(name => <option key={name}>{name}</option>)}
          </select>
        </div>
      </div>
      {!visible.length && <p className="empty">{filtered ? 'No matching issues.' : 'No failures or changes found.'}</p>}
      {visible.map((row, i) => {
        const { run, index, entry } = row
        const title = `${entry.flow} / ${failureTitle(entry.title, entry.failure)}`
        const shot = captureItem(run, entry, index, 'current')
        const imageIndex = gallery.length
        if (shot) gallery.push(shot)
        return <div key={`${run.id}:${index}`}>
          {i === 0 && failures.length > 0 && <h2 className="issueGroup"><CircleX size={15}/>Failed <span>{failures.length}</span></h2>}
          {i === failures.length && <h2 className="issueGroup changed"><CircleDashed size={15}/>Changed only <span>{visible.length - failures.length}</span></h2>}
          <div className="issueItem">
            {shot ? <button className="issueThumb" aria-label={`View screenshot: ${title}`} aria-haspopup="dialog" onClick={() => open(gallery, imageIndex)}>
              <img src={asset(shot.hash)} alt="" loading="lazy"/>
            </button> : <span className="issueText"><FileText size={19}/></span>}
            <a className="issueRow" href={href(row)} aria-current={row === selected ? 'true' : undefined}
              onKeyDown={e => navigate(e, i)} title={`${entry.flow} / ${entry.title} · ${run.id}`}>
              <div>
                <strong>{title}</strong>
                <p className="muted">{entry.failure && !entry.capture ? failureSummary(entry.failure) : entry.changes.join(' · ') || 'Failed'}</p>
              </div>
              <small>{!runId && <>{run.id.slice(0, 8)}<br/></>}Step {index + 1}</small>
            </a>
          </div>
        </div>
      })}
    </aside>
    <section className="panel issueDetail detail" aria-label="Issue details"
      key={`${selected?.run.id}:${selected?.index}:${baseline?.id}`}
      onKeyDown={e => { if (e.key === 'Escape' && back.current?.offsetWidth) back.current.click() }}>
      <div className="issueContext row">
        <a href={listHref} className="issueBack" aria-label="Back to issues" ref={back}><ArrowLeft size={16}/>Back<span> to issues</span></a>
        {selected && <>
          <div className="issuePath">
            {selected.entry.failure ? <span className="badge bad"><CircleX size={15}/>Failed</span> :
              <span className="badge"><CircleDashed size={15}/>Changed</span>}
            <strong>{selected.run.flows[selected.entry.flowIndex].name}</strong><ChevronRight size={14}/>
            <strong>{failureTitle(selected.entry.title, selected.entry.failure)}</strong>
            <span className="issueStep">
              {selected.entry.attemptIndex !== undefined && `Attempt ${selected.entry.attemptIndex + 1} · `}Step {selected.index + 1}
              {baseline && selected.entry.compare && <a href={`#runs?run=${encodeURIComponent(baseline.id)}`}
                title={runLabel(baseline)} aria-label={`View approved baseline ${baseline.id.slice(0, 8)}`}>
                Baseline<ArrowUpRight size={14}/>
              </a>}
            </span>
          </div>
          {position >= 0 && <nav className="issuePager" aria-label="Failed steps">
            <button aria-label="Previous failure" disabled={position === 0} onClick={() => { location.hash = href(failures[position - 1]) }}><ChevronLeft size={17}/></button>
            Failure {position + 1} of {failures.length}
            <button aria-label="Next failure" disabled={position === failures.length - 1} onClick={() => { location.hash = href(failures[position + 1]) }}><ChevronRight size={17}/></button>
          </nav>}
        </>}
      </div>
      {selected ? detail(selected, detailParams) : <p className="empty">{expanded ? 'Issue unavailable.' : 'No issue selected.'}</p>}
    </section>
  </div>
}
