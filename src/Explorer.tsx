import { ArrowUpRight, BadgeCheck, Bug, Check, ChevronRight, Circle, CircleAlert, CircleCheck, CircleX, Film, Image, Palette } from 'lucide-react'
import { useLayoutEffect, useRef } from 'react'
import type { Run } from '../shared/schema'
import type { Issue } from '../shared/board'
import Approval from './Approval'
import { Brand, Motion } from './Observations'
import Visual from './Visual'
import { review, runLabel, type Entry } from './review'

type Props = {
  runs: Run[]
  baselineId: string | null
  route: string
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

function Issues({ runs, baseline }: { runs: Run[]; baseline?: Run }) {
  const entries = runs.flatMap(run => review(run, baseline).flatMap((entry, index) =>
    entry.failure || entry.changes.length ? [{ run, entry, index }] : []))
  return <>
    <div className="section">
      <div>
        <h1>Issues <span className="muted">{entries.length}</span></h1>
        <p className="muted">Failed steps and observed changes across all runs</p>
      </div>
      <span className="meta">{baseline ? `Compared with ${baseline.id}` : 'No approved reference available'}</span>
    </div>
    <div className="panel">
      {!entries.length && <p className="empty">No failures or changes found.</p>}
      {entries.map(({ run, entry, index }) => <a className="issueRow" href={link(run.id, index, entry.changes[0])} key={`${run.id}:${index}`}>
        <Marker entry={entry}/>
        <div>
          <strong>{entry.flow} / {entry.title}</strong>
          <p className="muted">{entry.failure || `${entry.changes.join(', ')} changed`}</p>
        </div>
        <span className="meta">{run.id}</span>
        <ArrowUpRight size={17}/>
      </a>)}
    </div>
  </>
}

export default function Explorer({ runs, baselineId, route, busy, refresh, report }: Props) {
  const baseline = runs.find(run => run.id === baselineId)
  if (route === '#issues') return <Issues runs={runs} baseline={baseline}/>
  const params = new URLSearchParams(route.split('?')[1])
  const run = params.has('run') ? runs.find(r => r.id === params.get('run')) : runs[0]
  if (!run) return <p className="empty">Run not found. <a href="#runs">See latest run</a></p>
  const entries = review(run, baseline)
  const firstFailure = entries.findIndex(entry => entry.failure)
  const index = params.has('step') ? Number(params.get('step')) : firstFailure >= 0
    ? firstFailure : Math.max(0, entries.findIndex(entry => entry.changes.length))
  const entry = entries[index]
  const plain = entry?.failure && !entry.after && !entry.before && !entry.capture
  const checkpoint = entry?.failure && entry.after && !entry.before
    ? entries.slice(0, index).findLastIndex(item => item.flow === entry.flow && item.capture && item.before && item.after)
    : -1
  const requested = params.get('view')
  const view: View = requested === 'Motion' || requested === 'Brand' || requested === 'Visual'
    ? requested : entry?.changes[0] || 'Visual'
  const failed = entries.filter(item => item.failure).length
  const changed = entries.filter(item => item.changes.length).length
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
      </div>
      <div className="row">
        {baselineId && baselineId !== run.id && <a className="reference" href={link(baselineId)}>
          <BadgeCheck size={15}/>Baseline: {baselineId}
        </a>}
        <Approval key={run.id} {...{ runId: run.id, baselineId, busy, refresh }}/>
      </div>
    </div>
    <div className="workspace">
      <Journey entries={entries} index={index} id={run.id}/>
      {entry ? <section className="panel detail" key={`${run.id}:${index}:${baselineId}`}>
        <div className={`detailHead${plain ? ' plain' : ''}`}>
          <div className="section">
            <div>
              <div className="label">{entry.flow} / Step {String(index + 1).padStart(2, '0')}</div>
              <h1>{entry.title}</h1>
            </div>
            <button className="action" onClick={() => report({
              title: `${entry.flow}: ${entry.title}`.replace(/\s+/g, ' ').slice(0, 160),
              description: `Run ${run.id}, step ${index + 1}. ${entry.failure ? 'Test failed. ' : ''}${entry.changes.length ? `Changed: ${entry.changes.join(', ')}.` : ''}`,
              url: `/${link(run.id, index, view)}`,
            })}><Bug size={15}/>Create bug</button>
          </div>
          {entry.failure && <p role="alert" className="bad message">{entry.failure}</p>}
          {entry.note && <p className="muted note">{entry.note}</p>}
          {checkpoint >= 0 && <a className="reference" href={link(run.id, checkpoint)}>
            Compare preceding checkpoint: {entries[checkpoint].title}<ChevronRight size={14}/>
          </a>}
          {!plain && <nav className="tabs" aria-label="Evidence">
            {(Object.keys(views) as View[]).map(name => {
              const Icon = views[name]
              return <a key={name} href={link(run.id, index, name)} aria-current={view === name ? 'page' : undefined}>
                <Icon size={16}/>{name}{entry.changes.includes(name) && <i className="dot" title="Changed" aria-label="Changed"/>}
              </a>
            })}
          </nav>}
        </div>
        {!plain && <div className="evidence">
          {view === 'Visual' ? <Visual before={entry.before} after={entry.after}/> :
            view === 'Motion' ? <Motion pairs={entry.motion} compare={entry.compare}/> :
              <Brand pairs={entry.brand} compare={entry.compare}/>}
        </div>}
      </section> : <div className="panel empty">{entries.length ? 'Step not found. Select a step.' : 'No steps recorded.'}</div>}
    </div>
  </>
}
