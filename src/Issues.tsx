import { ArrowLeft, ArrowUpRight, ChevronDown, ChevronLeft, ChevronRight, CircleAlert, CircleDashed, CircleX, FileText, Image, Search, SlidersHorizontal } from 'lucide-react'
import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import type { Run } from '../shared/schema'
import { failureSummary, failureTitle } from './failure'
import { PhoneBack, usePhone } from './Phone'
import { matchesTargetFilter, runLabel, runPlatformLabel, runVerdict, targetFilterOptions, type Entry } from './review'
import { asset, useViewer, type ViewerItem } from './Viewer'
import { captureItem } from './Visual'
import { useWorkspace } from './Workspace'

type Row = { run: Run; entry: Entry; steps: Entry[]; index: number }
type Props = {
  rows: Row[]
  runs: Run[]
  allRuns?: Run[]
  baseline?: Run
  params: URLSearchParams
  detail: (row: Row, params: URLSearchParams) => ReactNode
}

const kinds = ['Failed', 'Changed', 'Findings', 'Visual', 'Motion', 'Brand']
const evidence = (name: string) => name === 'Visual' || name === 'Motion' || name === 'Brand'

export function issueLink(id: string, index: number, view?: string, filters?: URLSearchParams) {
  const params = new URLSearchParams({ run: id, step: String(index) })
  if (view) params.set('view', view)
  for (const key of ['flow', 'flowId', 'kind', 'platform', 'q', 'scope']) {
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

export default function Issues({ rows, runs, allRuns, baseline, params, detail }: Props) {
  const team = useWorkspace()?.history
  const phone = usePhone()
  const sheet = useRef<HTMLDialogElement>(null)
  const open = useViewer()
  const list = useRef<HTMLElement>(null)
  const [origin, setOrigin] = useState<{ filters: string; hash: string }>()
  const back = useRef<HTMLAnchorElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const last = useRef<HTMLAnchorElement | null>(null)
  const runId = !team && params.get('scope') === 'all' ? '' : params.get('run') || runs[0]?.id || ''
  const platform = params.get('platform') || ''
  const targetOptions = targetFilterOptions(team ? team.summaries : runs)
  const multiPlatform = targetOptions.length > 0
  const scoped = runId ? runs.filter(run => run.id === runId) : (platform ? runs.filter(run => matchesTargetFilter(run, platform)) : runs)
  const run = runId ? scoped[0] : undefined
  const runVerdictInfo = run ? runVerdict(run) : undefined
  const flow = params.get('flow') || ''
  const flowId = params.get('flowId') || ''
  const choices = flowOptions(scoped)
  const choice = (name: string, id: string) => id ? JSON.stringify([name, id]) : name
  const kind = params.get('kind') || ''
  const query = params.get('q') || ''
  const search = query.trim().toLowerCase()
  const expanded = params.has('step')
  const filterCount = [search, kind, platform, flow || flowId].filter(Boolean).length
  const filtered = filterCount > 0
  const filters = new URLSearchParams(runId ? { run: runId } : { scope: 'all' })
  const base = listLink(filters)
  if (flow) filters.set('flow', flow)
  if (flowId) filters.set('flowId', flowId)
  if (kind) filters.set('kind', kind)
  if (platform) filters.set('platform', platform)
  if (query) filters.set('q', query)
  const listHref = listLink(filters)
  const visible = rows.filter(({ entry, run }) => {
    const source = run.flows[entry.flowIndex]
    const flowScope = { target: source.target ?? run.target, browser: run.browser }
    const findingText = entry.findings.map(f => `${f.severity} ${f.category} ${f.title} ${f.detail}`).join(' ')
    return (!runId || run.id === runId) && (!platform || matchesTargetFilter(flowScope, platform)) &&
      (!flow || source.name === flow) && (!flowId || source.id === flowId) &&
      (!kind || (kind === 'Failed' ? entry.failure : kind === 'Changed' ? entry.changes.length :
        kind === 'Findings' ? entry.findings.length : entry.changes.some(view => view === kind))) &&
      (!search || `${entry.flow} / ${entry.title} ${failureTitle(entry.title, entry.failure)} ${entry.failure || ''} ${findingText} ${run.project} ${run.id}`.toLowerCase().includes(search))
  })
  const failures = visible.filter(row => row.entry.failure)
  const changed = visible.filter(row => row.entry.changes.length)
  const findingRows = visible.filter(row => row.entry.findings.length > 0)
  const changedOnlyCount = visible.filter(row => !row.entry.failure && row.entry.changes.length > 0).length
  const findingsOnlyStart = failures.length + changedOnlyCount
  const overlap = failures.length + changed.length - visible.length
  const selected = expanded ? visible.find(row =>
    row.run.id === params.get('run') && String(row.index) === params.get('step')) : phone ? undefined : visible[0]
  const selectedBaseline = (selected?.entry.baselineId && (allRuns ?? runs).find(r => r.id === selected.entry.baselineId)) || baseline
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
    const field = input.current
    if (field && field.value !== query) field.value = query
  }, [query, phone])

  useLayoutEffect(() => {
    if (phone) {
      if (expanded) {
        sheet.current?.close()
        list.current?.parentElement?.querySelector<HTMLAnchorElement>('.issueBack')?.focus({ preventScroll: true })
      }
      return
    }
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
  }, [phone, expanded, selected?.index, selected?.run.id])

  function filter(values: Record<string, string>) {
    // A second change can arrive before React receives the previous hashchange.
    const next = new URLSearchParams(location.hash.split('?')[1])
    next.delete('step')
    next.delete('view')
    if (team) next.delete('scope')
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
    if (!phone && !back.current?.offsetWidth) location.replace(anchor.hash)
  }

  const controls = <div className="issueFilters">
    <div className="issueSearch">
      <Search size={16}/>
      <input ref={input} type="search" aria-label="Search issues" defaultValue={query}
        placeholder={!phone && filtered ? 'Search' : 'Search steps or failures'}
        onChange={e => filter({ q: e.target.value })}/>
      {!phone && filtered && <button onClick={() => location.replace(base)}>Clear filters</button>}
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
      {multiPlatform && <select aria-label="Filter by platform or device" value={platform} onChange={e => {
        const next = e.target.value
        if (team) {
          const match = next ? team.summaries.find(item => matchesTargetFilter(item, next)) : undefined
          filter({ platform: next, ...(match ? { run: match.id } : {}) })
        } else {
          filter({ platform: next, ...(next ? { scope: 'all', run: '' } : {}) })
        }
      }}>
        <option value="">All platforms</option>
        {targetOptions.map(opt => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
      </select>}
    </div>
  </div>

  return <div className="issueWorkspace" data-open={expanded} data-phone-location={phone && !expanded ? listHref : undefined}>
    <div className="issueHeading">
      <h1>Issues</h1>
      {phone && <>
        <button className="action issueFilterButton" aria-haspopup="dialog" onClick={() => sheet.current?.showModal()}>
          <SlidersHorizontal size={16}/>Filters{filtered && ` (${filterCount})`}
        </button>
        <dialog className="issueFilterSheet" ref={sheet} aria-labelledby="issue-filter-title">
          <div className="section">
            <h2 id="issue-filter-title">Filter issues</h2>
            <button onClick={() => sheet.current?.close()}>Close</button>
          </div>
          {controls}
          <div className="row">
            <button disabled={!filtered} onClick={() => location.replace(base)}>Clear filters</button>
            <button className="action primary" onClick={() => sheet.current?.close()}>
              Show {visible.length} {visible.length === 1 ? 'step' : 'steps'}
            </button>
          </div>
        </dialog>
      </>}
      <label className="issueRun" title={run && runLabel(run)}>
        {run ? <>
          <strong>{phone ? run.project : run.id === (team ? team.latestId : runs[0]?.id) ? 'Latest run' : `Run ${run.id.slice(0, 8)}`}</strong>
          {phone && <span className="mono">{run.id.slice(0, 8)}</span>}
          <span className="issueStatus" data-status={run.status}>{run.status}</span>
          <time dateTime={run.startedAt}>{new Date(run.startedAt).toISOString().slice(0, 19).replace('T', ' ')} UTC</time>
        </> : runId ? 'Run unavailable' : 'All runs'}
        <ChevronDown size={15}/>
        <select aria-label="Filter by run" value={runId} onChange={event => {
          const id = event.target.value
          filter({ run: id, scope: id ? '' : 'all', flow: '', flowId: '' })
        }}>
          {!team && <option value="">All runs</option>}
          {!scoped.length && runId && <option value={runId}>Run unavailable</option>}
          {team ? team.summaries.filter(item => !platform || matchesTargetFilter(item, platform) || item.id === runId).map(item => <option key={item.id} value={item.id}>
            {item.startedAt} · {item.status} · {runPlatformLabel(item)} · {item.id.slice(0, 8)}
          </option>) : runs.map(item => <option key={item.id} value={item.id}>{runLabel(item)} · {item.id.slice(0, 8)}</option>)}
        </select>
      </label>
      {run && <div className="issueBadges row">
        <span className="badge platform-badge">{runPlatformLabel(run)}</span>
        {runVerdictInfo && <span className="badge verdict-badge" data-verdict={runVerdictInfo.verdict}>{runVerdictInfo.label}</span>}
      </div>}
      {team && <div className="issueScope">
        {team.hasMore && <button disabled={team.loading} onClick={() => void team.loadMore()}>Load older runs</button>}
        <a href="#board">Track across runs on Board <ArrowUpRight size={14}/></a>
      </div>}
      <div className="issueCounts" role="status">
        <span><CircleX size={15}/>{failures.length} failed {failures.length === 1 ? 'step' : 'steps'}</span>
        <span><CircleDashed size={15}/>{changed.length} changed</span>
        {findingRows.length > 0 && <span className="issueFindingsCount"><CircleAlert size={15}/>{findingRows.length} visual {findingRows.length === 1 ? 'finding' : 'findings'}</span>}
        {phone && <span><strong>{visible.length} unique {visible.length === 1 ? 'step' : 'steps'}</strong>
          {overlap > 0 && ` · ${overlap} both failed and changed`}</span>}
      </div>
    </div>
    <aside className="panel issueList" ref={list} aria-label="Issue list">
      {!phone && controls}
      {!visible.length && <p className="empty">{filtered ? 'No matching issues.' : 'No failures or changes found.'}</p>}
      {visible.map((row, i) => {
        const { run, index, entry } = row
        const name = failureTitle(entry.title, entry.failure)
        const title = `${entry.flow} / ${name}`
        const shot = captureItem(run, entry, index, 'current')
        const imageIndex = gallery.length
        if (shot) gallery.push(shot)
        const findingHint = entry.findings.length ? `${entry.findings.length} ${entry.findings.length === 1 ? 'finding' : 'findings'}` : ''
        return <div key={`${run.id}:${index}`}>
          {i === 0 && failures.length > 0 && <h2 className="issueGroup"><CircleX size={15}/>Failed <span>{failures.length}</span></h2>}
          {i === failures.length && changedOnlyCount > 0 && <h2 className="issueGroup changed"><CircleDashed size={15}/>Changed only <span>{changedOnlyCount}</span></h2>}
          {i === findingsOnlyStart && visible.length > findingsOnlyStart && <h2 className="issueGroup findings"><CircleAlert size={15}/>Visual findings <span>{visible.length - findingsOnlyStart}</span></h2>}
          <div className="issueItem">
            {shot ? <button className="issueThumb" aria-label={`View screenshot: ${title}`} aria-haspopup="dialog" onClick={() => open(gallery, imageIndex)}>
              {phone ? <img src={asset(shot.hash)} alt="" loading="lazy"/> : <Image size={18}/>}
            </button> : <span className="issueText"><FileText size={19}/></span>}
            <a className="issueRow" href={href(row)} aria-current={row === selected ? 'true' : undefined}
              onClick={phone ? () => setOrigin({ filters: listHref, hash: location.hash }) : undefined}
              onKeyDown={e => navigate(e, i)} title={`${entry.flow} / ${entry.title} · ${run.id}`}>
              <div>
                <strong>{phone ? title : entry.flow}</strong>
                <p className="muted">{phone ? (entry.failure && !entry.capture ? failureSummary(entry.failure) : entry.changes.join(' · ') || findingHint || 'Failed') :
                  <>{name} · Step {index + 1}{findingHint && ` · ${findingHint}`}{!runId && ` · ${run.id.slice(0, 8)}`}</>}</p>
              </div>
              {phone ? <small>{!runId && `${run.id.slice(0, 8)} · `}Step {index + 1}</small> : <ChevronRight size={16}/>}
            </a>
          </div>
        </div>
      })}
    </aside>
    <section className="panel issueDetail detail" aria-label="Issue details"
      key={`${selected?.run.id}:${selected?.index}:${selectedBaseline?.id}`}
      onKeyDown={e => { if (e.key === 'Escape' && back.current?.offsetWidth) back.current.click() }}>
      <div className="issueContext row">
        {phone ? expanded && <PhoneBack href={origin?.filters === listHref ? origin.hash : listHref} className="issueBack">Back to issues</PhoneBack> :
          <a href={listHref} className="issueBack" aria-label="Back to issues" ref={back}><ArrowLeft size={16}/>Back<span> to issues</span></a>}
        {selected && <>
          <div className="issuePath">
            {selected.entry.failure ? <span className="badge bad"><CircleX size={15}/>Failed</span> :
              selected.entry.changes.length ? <span className="badge"><CircleDashed size={15}/>Changed</span> :
                <span className="badge"><CircleAlert size={15}/>Finding</span>}
            <strong>{selected.run.flows[selected.entry.flowIndex].name}</strong><ChevronRight size={14}/>
            <strong>{failureTitle(selected.entry.title, selected.entry.failure)}</strong>
            <span className="issueStep">
              {selected.entry.attemptIndex !== undefined && `Attempt ${selected.entry.attemptIndex + 1} · `}Step {selected.index + 1}
              {selectedBaseline && selected.entry.compare && <a href={`#runs?run=${encodeURIComponent(selectedBaseline.id)}`}
                title={runLabel(selectedBaseline)} aria-label={`View approved baseline ${selectedBaseline.id.slice(0, 8)}`}>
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
      {selected ? detail(selected, detailParams) : <p className="empty">{expanded ? 'Issue unavailable.' :
        filtered ? 'Try a different flow, evidence type or search.' : 'There are no failures or changes to review.'}</p>}
    </section>
  </div>
}
