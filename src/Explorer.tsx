import { ArrowLeft, ArrowUpRight, BadgeCheck, Bug, Check, ChevronRight, Circle, CircleAlert, CircleCheck, CircleX, Film, Image, Palette } from 'lucide-react'
import { useLayoutEffect, useRef } from 'react'
import type { Run } from '../shared/schema'
import type { Issue } from '../shared/board'
import Approval from './Approval'
import Issues, { issueLink } from './Issues'
import { Brand, Motion } from './Observations'
import Visual from './Visual'
import { review, reviewRun, runLabel, type Entry } from './review'

type Props = {
  runs: Run[]
  baselineId: string | null
  route: string
  mapHref?: string
  busy: boolean
  refresh: () => Promise<void>
  report: (issue: Issue) => void
}

const views = { Visual: Image, Motion: Film, Brand: Palette }
type View = keyof typeof views

function link(id: string, index?: number, view?: View) {
  const params = new URLSearchParams({ run: id })
  if (index !== undefined) params.set('step', String(index))
  if (view) params.set('view', view)
  return `#runs?${params}`
}

function Marker({ entry }: { entry: Entry }) {
  if (entry.failure) return <CircleX size={16} color="var(--danger)"/>
  if (entry.changes.length) return <CircleAlert size={16} color="var(--warning)"/>
  if (entry.passed) return <CircleCheck size={16} color="var(--accent)"/>
  return <Circle size={16} color="var(--muted)"/>
}

function Journey({ entries, index, id }: { entries: Entry[]; index: number; id: string }) {
  const selected = useRef<HTMLAnchorElement>(null)
  useLayoutEffect(() => {
    const step = selected.current
    const rail = step?.closest('aside')
    if (!step || !rail) return
    const rect = step.getBoundingClientRect()
    const bounds = rail.getBoundingClientRect()
    if (rect.top < bounds.top || rect.bottom > bounds.bottom)
      rail.scrollTop += rect.top - bounds.top - bounds.height / 2
  }, [index, id])
  return <aside className="panel rail">
    <div className="railhead label">Journey <span>{entries.length} steps</span></div>
    {entries.map((item, i) => <div key={i}>
      {entries[i - 1]?.flow !== item.flow && <h3>{item.flow}</h3>}
      <a ref={index === i ? selected : undefined} className="step" href={link(id, i)} aria-current={index === i ? 'step' : undefined}>
        <Marker entry={item}/>
        <span>{item.title}<small>{item.status}</small></span>
        {index === i && <ChevronRight size={15}/>}
      </a>
    </div>)}
  </aside>
}

function precedingCheckpoint(entries: Entry[], index: number) {
  const { flowIndex, attemptIndex } = entries[index]
  for (let i = index - 1; i >= 0; i--) {
    const item = entries[i]
    if (item.flowIndex !== flowIndex || item.attemptIndex !== attemptIndex) break
    if (item.capture && item.before && item.after) return i
  }
  return -1
}

function isDistinctChange(entry: Entry, index: number, steps: Entry[]) {
  if (!entry.changes.length) return false
  // The runner reports the checkpoint's screenshot again as a child step.
  if (entry.title === 'flow-checkpoint' && entry.passed && !entry.failure && !entry.capture) {
    const parent = steps[precedingCheckpoint(steps, index)]
    if (parent && parent.before === entry.before && parent.after === entry.after) return false
  }
  return true
}

type DetailProps = {
  run: Run
  entries: Entry[]
  index: number
  params: URLSearchParams
  report: Props['report']
  inIssues?: boolean
}

function StepDetail({ run, entries, index, params, report, inIssues }: DetailProps) {
  const entry = entries[index]
  const plain = entry.failure && !entry.after && !entry.before && !entry.capture
  const checkpoint = entry.failure && entry.after ? precedingCheckpoint(entries, index) : -1
  const related = !entry.capture && entries[checkpoint]?.changes.filter(name => name !== 'Visual')
  const requested = params.get('view')
  const view: View = requested === 'Motion' || requested === 'Brand' || requested === 'Visual'
    ? requested : entry.changes[0] || 'Visual'
  return <>
    <div className={`detailHead${plain ? ' plain' : ''}`}>
      <div className="section">
        <div>
          <div className="label">{entry.flow} / Step {String(index + 1).padStart(2, '0')}</div>
          <h1>{entry.title}</h1>
        </div>
        <div className="row">
          {inIssues && <a className="action" href={link(run.id, index, view)}>
            Open in Runs<ArrowUpRight size={15}/>
          </a>}
          <button className="action" onClick={() => report({
            title: `${entry.flow}: ${entry.title}`.replace(/\s+/g, ' ').slice(0, 160),
            description: `Run ${run.id}, step ${index + 1}. ${entry.failure ? 'Test failed. ' : ''}${entry.changes.length ? `Changed: ${entry.changes.join(', ')}.` : ''}`,
            url: `/${link(run.id, index, view)}`,
          })}><Bug size={15}/>Create bug</button>
        </div>
      </div>
      {entry.failure && <p role="alert" className="bad message">{entry.failure}</p>}
      {entry.note && <p className="muted note">{entry.note}</p>}
      {related && related.length > 0 && <div className="row">
        {related.map(name => <a key={name} className="reference" href={link(run.id, checkpoint, name)}>
          {entries[checkpoint].title} · {name}<ChevronRight size={14}/>
        </a>)}
      </div>}
      {checkpoint >= 0 && !entry.before && <a className="reference" href={link(run.id, checkpoint)}>
        Compare preceding checkpoint: {entries[checkpoint].title}<ChevronRight size={14}/>
      </a>}
      {!plain && <nav className="tabs" aria-label="Evidence">
        {(Object.keys(views) as View[]).map(name => {
          const Icon = views[name]
          return <a key={name} href={inIssues ? issueLink(run.id, index, name) : link(run.id, index, name)} aria-current={view === name ? 'page' : undefined}>
            <Icon size={16}/>{name}{entry.changes.includes(name) && <i className="dot" title="Changed" aria-label="Changed"/>}
          </a>
        })}
      </nav>}
    </div>
    {!plain && <div className="evidence">
      {view === 'Visual' ? <Visual run={run} entries={entries} index={index}/> :
        view === 'Motion' ? <Motion pairs={entry.motion} compare={entry.compare}/> :
          <Brand pairs={entry.brand} compare={entry.compare}/>}
    </div>}
  </>
}

export default function Explorer({ runs, baselineId, route, mapHref, busy, refresh, report }: Props) {
  const baseline = runs.find(run => run.id === baselineId)
  const params = new URLSearchParams(route.split('?')[1])
  if (route.split('?')[0] === '#issues') {
    const rows = runs.flatMap(run => review(run, baseline).flatMap((entry, index, steps) =>
      entry.failure || isDistinctChange(entry, index, steps) ? [{ run, entry, index, steps }] : []))
    rows.sort((a, b) => Number(!!b.entry.failure) - Number(!!a.entry.failure))
    return <Issues rows={rows} baseline={baseline} params={params} detail={({ run, index, steps }) =>
      <StepDetail run={run} entries={steps} index={index} params={params} report={report} inIssues/>}/>
  }
  const run = params.has('run') ? runs.find(r => r.id === params.get('run')) : runs[0]
  if (!run) return <p className="empty">Run not found. <a href="#runs">See latest run</a></p>
  const map = mapHref ?? `#map?run=${encodeURIComponent(run.id)}`
  const { entries, missing } = reviewRun(run, baseline)
  const firstFailure = entries.findIndex(entry => entry.failure)
  const index = params.has('step') ? Number(params.get('step')) : firstFailure >= 0
    ? firstFailure : Math.max(0, entries.findIndex(isDistinctChange))
  const entry = entries[index]
  const failed = entries.filter(item => item.failure).length
  const changed = entries.filter(isDistinctChange).length
  return <>
    <div className="section overview">
      <div>
        <div className="row">
          <select aria-label="Choose run" value={run.id} onChange={e => { location.hash = link(e.target.value) }}>
            {runs.map(item => <option key={item.id} value={item.id}>{runLabel(item)}</option>)}
          </select>
          <span className={`badge ${failed ? 'bad' : 'good'}`}>{failed ? <CircleX size={14}/> : <Check size={14}/>}{failed} failed</span>
          <span className="muted">{changed} changed</span>
        </div>
        <p className="meta">{run.id}</p>
        {baseline && missing.length > 0 && <details key={`${run.id}:${baseline.id}`} className="meta">
          <summary>Missing evidence: {missing.length} baseline checkpoint{missing.length === 1 ? '' : 's'}</summary>
          {missing.map(item => <a className="reference" key={item.index} href={link(baseline.id, item.index)}>
            {item.flow} / {item.title}<ArrowUpRight size={14}/>
          </a>)}
        </details>}
      </div>
      <div className="row">
        <a className="action" href={map}><ArrowLeft size={15}/>Back to map</a>
        {baselineId && baselineId !== run.id && <a className="reference" href={link(baselineId)}>
          <BadgeCheck size={15}/>Baseline: {baselineId}
        </a>}
        <Approval key={run.id} {...{ runId: run.id, baselineId, busy, refresh }}/>
      </div>
    </div>
    <div className="workspace">
      <Journey entries={entries} index={index} id={run.id}/>
      {entry ? <section className="panel detail" key={`${run.id}:${index}:${baselineId}`}>
        <StepDetail {...{ run, entries, index, params, report }}/>
      </section> : <div className="panel empty">{entries.length ? 'Step not found. Select a step.' : 'No steps recorded.'}</div>}
    </div>
  </>
}
