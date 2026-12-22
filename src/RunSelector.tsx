import { useState } from 'react'
import type { Run } from '../shared/schema'
import { matchesTargetFilter, runLabel, runPlatformLabel, runVerdict, targetFilterOptions } from './review'
import { useWorkspace } from './Workspace'

type FilterProps = {
  run: Run
  runs: Run[]
  link: (id: string) => string
  value: string
  onChange: (value: string) => void
  className?: string
}

export function PlatformFilter({ run, runs, link, value, onChange, className = 'platform-filter' }: FilterProps) {
  const history = useWorkspace()?.history
  const source = history ? history.summaries : runs
  const options = targetFilterOptions(source)
  if (!options.length) return null
  return <select className={className} aria-label="Filter by platform or device" value={value} onChange={event => {
    const next = event.target.value
    onChange(next)
    if (next && !matchesTargetFilter(run, next)) {
      const match = source.find(item => matchesTargetFilter(item, next))
      if (match) location.hash = link(match.id)
    }
  }}>
    <option value="">All platforms</option>
    {options.map(opt => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
  </select>
}

export function RunSelector({ run, runs, link, targetFilter: controlledFilter, showFilter = true, showBadges = true }: {
  run: Run
  runs: Run[]
  link: (id: string) => string
  targetFilter?: string
  showFilter?: boolean
  showBadges?: boolean
}) {
  const history = useWorkspace()?.history
  const [internalFilter, setInternalFilter] = useState('')
  const targetFilter = controlledFilter ?? internalFilter

  const filteredSummaries = history
    ? (targetFilter ? history.summaries.filter(item => matchesTargetFilter(item, targetFilter)) : history.summaries)
    : []
  const visibleSummaries = history
    ? (filteredSummaries.some(item => item.id === run.id)
      ? filteredSummaries
      : [
        ...(history.summaries.filter(item => item.id === run.id)),
        ...filteredSummaries,
      ])
    : []

  const filteredRuns = !history
    ? (targetFilter ? runs.filter(item => matchesTargetFilter(item, targetFilter)) : runs)
    : []
  const visibleRuns = !history
    ? (filteredRuns.some(item => item.id === run.id) ? filteredRuns : [run, ...filteredRuns])
    : []

  const verdict = runVerdict(run)
  const platformLabel = runPlatformLabel(run)

  const selectEl = <select className="run-picker" aria-label="Choose run" value={run.id} onChange={event => {
    const id = event.target.value
    if (id) location.hash = link(id)
    else void history?.loadMore()
  }}>
    {history ? visibleSummaries.map(item => <option key={item.id} value={item.id}>
      {new Date(item.startedAt).toISOString().slice(0, 19).replace('T', ' ')} UTC · {item.status} · {runPlatformLabel(item)} · {item.id.slice(0, 8)}
    </option>) : visibleRuns.map(item => <option key={item.id} value={item.id}>{runLabel(item)}</option>)}
    {history?.hasMore && <option value="" disabled={history.loading}>Load older runs…</option>}
  </select>

  if (!showFilter && !showBadges) return selectEl

  return <span className="run-selector">
    {showFilter && <PlatformFilter run={run} runs={runs} link={link} value={targetFilter} onChange={setInternalFilter}/>}
    {selectEl}
    {showBadges && <>
      <span className="badge platform-badge">{platformLabel}</span>
      <span className="badge verdict-badge" data-verdict={verdict.verdict}>{verdict.label}</span>
    </>}
  </span>
}
