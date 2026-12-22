import { ArrowLeft, Bug, ChevronDown, ChevronLeft, ChevronRight, DiamondMinus, Expand, Info, Minimize, Search, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Issue } from '../shared/board'
import type { Run } from '../shared/schema'
import { hasComparisonScope, sameComparisonScope } from '../shared/scope.ts'
import { areaName, buildGraph, mapStatuses, searchMap, type Visit } from './graph'
import MapCanvas, { Status } from './MapCanvas'
import MapEvidence from './MapEvidence'
import { mapSelection } from './mapSelection'
import { resolveBaselineId, runLabel, runPlatformLabel, runVerdict, targetFilterOptions } from './review'
import { PlatformFilter, RunSelector } from './RunSelector'
import { useWorkspace } from './Workspace'
import { useViewer } from './Viewer'
import { journeyGallery } from './Visual'

export type MapProps = {
  runs: Run[]
  baselineId: string | null
  baselinesByScope?: Record<string, string>
  route: string
  report: (issue: Issue) => void
}
type Selection = ReturnType<typeof mapSelection>

function FlowPicker({ run, selection }: { run: Run; selection: Selection }) {
  const { scope: { flow, flowId }, filters } = selection
  const names = new Map<string, number>()
  for (const f of run.flows) names.set(f.name, (names.get(f.name) ?? 0) + 1)
  const options = run.flows.map(f => ({
    flow: f.name, flowId: names.get(f.name)! > 1 ? f.id : '',
  }))
  // Old links filtered by display name alone, including all flows sharing that name.
  if (flow && !flowId && (names.get(flow) ?? 0) > 1) options.push({ flow, flowId: '' })
  const choice = (name: string, id: string) => id ? JSON.stringify([name, id]) : name
  function filter(option: number) {
    const next = options[option]
    const params = new URLSearchParams(filters)
    for (const key of ['flow', 'flowId', 'area']) params.delete(key)
    if (next) params.set('flow', next.flow)
    if (next?.flowId) params.set('flowId', next.flowId)
    location.hash = `#map?${params}`
  }
  return <label className="map-flow">
    <select aria-label="Filter by flow" value={choice(flow, flowId)} title={flowId ? `${flow} · ${flowId}` : flow || 'All flows'}
      onChange={e => filter(e.target.selectedIndex - 1)}>
      <option value="">All flows</option>
      {options.map((f, i) => <option key={i} value={choice(f.flow, f.flowId)}>
        {f.flow}{f.flowId ? ` · ${f.flowId}` : (names.get(f.flow) ?? 0) > 1 ? ' (all)' : ''}
      </option>)}
    </select>
    <ChevronDown size={16}/>
  </label>
}

function RunContext({ run, baseline, selection }: { run: Run; baseline?: Run; selection: Selection }) {
  const { base, nodes } = selection
  const incomplete = !hasComparisonScope(run)
  const compatible = baseline && baseline.project === run.project && sameComparisonScope(run, baseline)
  return <details className="map-context">
    <summary><Info size={18}/>Run context<ChevronDown size={16}/></summary>
    <div className="map-popover"><dl>
      <dt>Started</dt><dd>{new Date(run.startedAt).toUTCString()}</dd>
      <dt>Project</dt><dd>{run.project}</dd>
      <dt>Run · {run.status}</dt><dd>{run.id}</dd>
      {run.sourceRunId && <><dt>Source run</dt><dd>{run.sourceRunId}</dd></>}
      {run.branch && <><dt>Branch</dt><dd>{run.branch}</dd></>}
      {run.commit && <><dt>Commit</dt><dd>{run.commit}</dd></>}
      {run.job && <><dt>Job</dt><dd>{run.job}</dd></>}
      <dt>Environment</dt><dd>{run.browser || 'Browser not recorded'} · {run.viewport ?
        `${run.viewport.width} × ${run.viewport.height}` : 'Viewport not recorded'}</dd>
      <dt>Approved baseline</dt><dd>{baseline && compatible ?
        <a href={`#runs?run=${encodeURIComponent(baseline.id)}`}>{baseline.id} · {new Date(baseline.startedAt).toUTCString()}</a> :
        incomplete ? 'Comparison unavailable. Browser and viewport required.' : 'No compatible baseline'}</dd>
    </dl>
    <a href={`#runs?${base}`}>{nodes.length ? 'All steps and attempts' : 'Review native steps'}</a>
  </div>
  </details>
}

function MapSearch({ selection }: { selection: Selection }) {
  const [query, setQuery] = useState('')
  const hits = searchMap(selection.visible, query)
  const [active, setActive] = useState(0)
  const clear = () => { setQuery(''); setActive(0) }
  return <div className="map-search" onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) clear() }}>
    <Search size={17}/>
    <input type="search" value={query} placeholder="Search map" aria-label="Search screens, areas, flows or errors"
      role="combobox" aria-controls="map-results" aria-expanded={!!query.trim()}
      aria-activedescendant={hits[active] ? `result-${hits[active].index}` : undefined}
      onChange={e => { setQuery(e.target.value); setActive(0) }}
      onKeyDown={e => {
        if (e.key === 'Escape' && query) { e.preventDefault(); clear() }
        if (!hits.length) return
        if (e.key === 'Enter') {
          location.hash = selection.visitLink(hits[active].index)
          e.currentTarget.blur()
        }
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
        e.preventDefault()
        const i = (active + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) % hits.length
        setActive(i)
        document.getElementById(`result-${hits[i].index}`)?.scrollIntoView({ block: 'nearest' })
      }}/>
    <div id="map-results" role="listbox" hidden={!query.trim()}>
      {hits.map((visit, i) => <a key={visit.index} id={`result-${visit.index}`} role="option" aria-selected={active === i}
        href={selection.visitLink(visit.index)} onClick={clear} tabIndex={-1}>
        <strong>{visit.title}</strong><small>{visit.flow} · Step {visit.index + 1}</small>
      </a>)}
      {!hits.length && <p>No matching screens or steps</p>}
    </div>
  </div>
}

function BugJumper({ selection }: { selection: Selection }) {
  const { failures, position, bugLink } = selection
  if (!failures.length) return null
  return <nav className="map-bugs" aria-label="Bug navigation">
    <a href={bugLink()}><Bug size={16}/>Bug {Math.max(1, position + 1)} of {failures.length}</a>
    {failures.length > 1 && <>
      <a href={bugLink(-1)} aria-label="Previous bug" title="Previous bug"><ChevronLeft size={18}/></a>
      <a href={bugLink(1)} aria-label="Next bug" title="Next bug"><ChevronRight size={18}/></a>
    </>}
  </nav>
}

function Toolbar({ run, runs, baseline, selection, targetFilter, onTargetFilterChange }: {
  run: Run
  runs: Run[]
  baseline?: Run
  selection: Selection
  targetFilter: string
  onTargetFilterChange: (value: string) => void
}) {
  const team = useWorkspace()
  const latest = run.id === (team ? team.history.latestId : runs[0].id)
  const { base, filters, visible, area, status, changed, failureScope } = selection
  const areas = Array.from(new Set(selection.nodes.map(n => n.area).filter((a): a is string => !!a)))
  const runHref = (id: string) => `#map?run=${encodeURIComponent(id)}`
  const hasPlatformFilter = targetFilterOptions(team ? team.history.summaries : runs).length > 0
  const verdict = runVerdict(run)
  function filter(key: string, value: string) {
    const next = new URLSearchParams(filters)
    if (value) next.set(key, value)
    else next.delete(key)
    return `#map?${next}`
  }
  return <header className="map-toolbar">
    <div className="map-caption">
      <h1 tabIndex={-1}>Flow map</h1>
      <div className="map-run-controls">
        {hasPlatformFilter && <label className="map-flow map-platform-control">
          <PlatformFilter run={run} runs={runs} link={runHref} value={targetFilter} onChange={onTargetFilterChange} className="map-platform-select"/>
          <ChevronDown size={16}/>
        </label>}
        <label className="map-run" title={runLabel(run)}>
          {latest ? 'Latest run' : 'Switch run'}<ChevronDown size={16}/>
          <RunSelector run={run} runs={runs} link={runHref} targetFilter={targetFilter} showFilter={false} showBadges={false}/>
        </label>
        <span className="badge platform-badge">{runPlatformLabel(run)}</span>
        <span className="badge verdict-badge" data-verdict={verdict.verdict}>{verdict.label}</span>
      </div>
      <span className="map-count">
        {visible.nodes.length} {visible.nodes.length === 1 ? 'screen' : 'screens'} · {visible.edges.length} {visible.edges.length === 1 ? 'transition' : 'transitions'}
      </span>
      {changed > 0 && <a className="map-changed" href={`#issues?${base}&kind=Changed`}>
        <DiamondMinus size={16}/>{changed} changed {changed === 1 ? 'step' : 'steps'}
      </a>}
      <RunContext {...{ run, baseline, selection }}/>
      {!selection.drawer && <BugJumper selection={selection}/>}
    </div>
    <div className="map-filters">
      <MapSearch key={selection.overview} selection={selection}/>
      {selection.query && <a className="map-query" href={filter('q', '')} aria-label="Clear map search filter">
        <span>{selection.query}</span><X size={15}/>
      </a>}
      <nav aria-label="Filter by status" className="map-statuses">
        {mapStatuses.map(value => <a key={value} aria-current={status === value ? 'true' : undefined}
          href={filter('status', value === 'All' ? '' : value)}>{value}</a>)}
      </nav>
      <FlowPicker {...{ run, selection }}/>
      {!!areas.length && <label className="map-flow">
        <select aria-label="Filter by area" value={area} onChange={e => { location.hash = filter('area', e.target.value) }}>
          <option value="">All areas</option>
          {areas.map(a => <option key={a} value={a}>{areaName(a)}</option>)}
        </select><ChevronDown size={16}/>
      </label>}
    </div>
    {failureScope && <p className="map-scope">{failureScope}</p>}
  </header>
}

function Drawer({ run, selection, report, baseline, runCount, phone }: React.ComponentProps<typeof MapEvidence>) {
  const [expanded, setExpanded] = useState(false)
  const panel = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    panel.current?.scrollTo(0, 0)
    panel.current?.querySelector('h1')?.focus({ preventScroll: true })
  }, [selection.index])
  useEffect(() => {
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented || event.target instanceof HTMLSelectElement ||
        document.querySelector('dialog[open], :popover-open')) return
      event.preventDefault()
      location.hash = selection.overview
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [selection.overview])
  return <aside ref={panel} className="map-drawer" aria-label="Screen details" data-expanded={expanded}
    data-phone-location={phone ? selection.here : undefined}>
    <div className="map-drawer-head">
      {phone && <a className="map-return" href={selection.overview}><ArrowLeft size={17}/>Back to map</a>}
      <BugJumper selection={selection}/>
      {!phone && <>
        <button aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? <Minimize size={17}/> : <Expand size={17}/>}{expanded ? 'Collapse' : 'Expand'}
        </button>
        <a href={selection.overview} aria-label="Close evidence" title="Back to map (Esc)"><X size={20}/></a>
      </>}
    </div>
    <MapEvidence {...{ run, baseline, selection, report, runCount, phone }}/>
  </aside>
}

export function RunMap({ run, runs, baselineId, baselinesByScope, route, report, phone = false, targetFilter: controlledFilter, onTargetFilterChange }: MapProps & {
  run: Run
  phone?: boolean
  targetFilter?: string
  onTargetFilterChange?: (value: string) => void
}) {
  const [localFilter, setLocalFilter] = useState('')
  const targetFilter = controlledFilter ?? localFilter
  const setTargetFilter = onTargetFilterChange ?? setLocalFilter
  const activeBaselineId = resolveBaselineId(run, baselineId, baselinesByScope, targetFilter)
  const open = useViewer()
  const graph = useMemo(
    () => buildGraph(run, runs, activeBaselineId, targetFilter, baselinesByScope),
    [run, runs, activeBaselineId, targetFilter, baselinesByScope],
  )
  const selection = useMemo(() => mapSelection(graph, run, route), [graph, run, route])
  const { index, entries, visible, drawer, visitLink, overview, nodes } = selection
  const baseline = runs.find(r => r.id === activeBaselineId)
  const entryBaseline = (selection.entry?.baselineId && runs.find(r => r.id === selection.entry!.baselineId)) || baseline
  const cacheKey = JSON.stringify([run.project, phone, selection.filters.toString()])
  const pinned = visible.nodes.find(n => n.id === selection.entry?.capture?.screenId)?.visits.find(v => v.index === index)
  if (selection.missing) {
    const alternatives = nodes.find(node => node.id === selection.params.get('node'))?.visits
    return <section className="empty">
      <p role="alert">This visit is unavailable in the selected run.</p>
      {!!alternatives?.length && <>
        <h2>{alternatives.length} {alternatives.length === 1 ? 'visit' : 'visits'} in this selection</h2>
        {alternatives.map(v => <p key={v.index}><a href={visitLink(v.index)}>{v.flow} · Step {v.index + 1} · {v.title}</a></p>)}
      </>}
      <a href={`#map?run=${encodeURIComponent(run.id)}`}>Show run</a>
    </section>
  }

  function row(v: Visit) {
    return <a key={v.index} href={visitLink(v.index)} aria-current={index === v.index ? 'step' : undefined}>
      <small>Step {v.index + 1}</small><strong>{v.title}</strong><Status visits={[v]}/><ChevronRight size={16}/>
    </a>
  }
  const empty = !visible.nodes.length && !visible.lanes.length && !visible.issues.length
  return <div className="map-view" data-map-location={selection.here} data-phone-location={phone && !drawer ? overview : undefined}>
    <div className="map-workspace" inert={phone && drawer}>
      <div className="map-stage" data-graph={!!visible.nodes.length}>
        <Toolbar {...{ run, runs, baseline, selection, targetFilter, onTargetFilterChange: setTargetFilter }}/>
        {!!visible.nodes.length && !(phone && drawer) && <MapCanvas key={cacheKey} nodes={visible.nodes} edges={visible.edges}
          {...{ cacheKey, pinned, phone }} failing={selection.status === 'Failing paths'}
          select={i => { location.hash = visitLink(i) }}
          show={i => {
            const { items, first, count } = journeyGallery({ run, entries, index: i })
            if (count) open(items, first + count - 1)
          }}/>}
      </div>
      {empty && <p className="empty">No observations in this selection. <a href={`#map?run=${encodeURIComponent(run.id)}`}>Show all flows</a></p>}
      {!!visible.issues.length && <section className="map-lane">
        <h2>Other recorded issues</h2>{visible.issues.map(row)}
      </section>}
      {visible.lanes.map((lane, i) => <section key={i} className="map-lane">
        <h2>{lane.flow} <span>{lane.attempt ? `Attempt ${lane.attempt}` : 'No attempts'} · {lane.status}</span></h2>
        {lane.visits.map(row)}
      </section>)}
    </div>
    {drawer && <Drawer {...{ run, baseline: entryBaseline, selection, report, phone }} runCount={graph.runCount}/>}
  </div>
}
