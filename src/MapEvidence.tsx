import { Activity, ArrowUpRight, ChevronDown, ChevronLeft, ChevronRight, CircleCheck, CircleX, Image, Palette, Plus, SquareSplitHorizontal, X } from 'lucide-react'
import { useState } from 'react'
import type { Issue } from '../shared/board'
import type { Run } from '../shared/schema'
import { bugDraft, failureSummary, failureTitle } from './failure'
import type { FlowScope } from './graph'
import { Brand, Motion } from './Observations'
import type { Entry } from './review'
import { guest } from './source'
import { asset, useViewer } from './Viewer'
import { diffGallery, drawDiff, journeyGallery } from './Visual'

type Props = {
  run: Run
  baseline?: Run
  entries: Entry[]
  index: number
  failures: number[]
  onSelect: (index: number) => void
  onClose: () => void
  report: (issue: Issue) => void
  view?: string
  scope?: FlowScope
}

const views = { Visual: Image, Motion: Activity, Brand: Palette }
type Gallery = ReturnType<typeof journeyGallery>

function Preview({ gallery, index, time }: { gallery: Gallery; index: number; time?: string }) {
  const open = useViewer()
  const [missing, setMissing] = useState(false)
  const { label, hash, role, failure, approvedLabel } = gallery.items[index]
  const source = role === 'approved' && approvedLabel
  return <button className="me-shot" aria-label={`View ${label}`} aria-haspopup="dialog"
    disabled={missing} onClick={() => open(gallery.items, index)}>
    <span>
      {role === 'current' && failure ? <CircleX size={15} color="var(--danger)"/> : <CircleCheck size={15} color="var(--success)"/>}
      {source || label}
      {!source && time && <time dateTime={time}>· {new Date(time).toLocaleTimeString('en-US', { timeZone: 'UTC' })}</time>}
      <ArrowUpRight size={14}/>
    </span>
    {missing ? <span role="alert">Screenshot unavailable.</span> :
      <img src={asset(hash)} alt={`${label} screenshot`} onError={() => setMissing(true)}/>}
  </button>
}

function OpenDiff({ gallery, before, after }: { gallery: Gallery; before: string; after: string }) {
  const open = useViewer()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function compare(button: HTMLButtonElement) {
    if (busy) return
    setBusy(true)
    setError('')
    const canvas = document.createElement('canvas')
    canvas.width = 0
    const summary = await drawDiff(canvas, before, after)
    if (!button.isConnected) return
    setBusy(false)
    if (!canvas.width) return setError(summary)
    const { items, index } = diffGallery(gallery, canvas, summary)
    open(items, index)
  }
  return <>
    <button className="me-primary" aria-haspopup="dialog" aria-busy={busy} onClick={e => compare(e.currentTarget)}>
      <SquareSplitHorizontal size={17}/>{busy ? 'Comparing…' : 'Open diff'}<ArrowUpRight size={14}/>
    </button>
    {error && <span role="alert">{error}</span>}
  </>
}

function Summary({ error }: { error: string }) {
  const summary = failureSummary(error)
  const text = /^Expected (.+), saw (.+)$/.exec(summary)
  return <p>{text ? <>Expected <strong>{text[1]}</strong>, observed <strong>{text[2]}</strong>.</> : summary}</p>
}

export default function MapEvidence({ run, baseline, entries, index, failures, onSelect, onClose, report, view, scope }: Props) {
  const entry = entries[index]
  const flow = run.flows[entry.flowIndex]
  const position = failures.indexOf(index)
  const { before, after, failure, attemptIndex, motion, brand } = entry
  const locator = failure?.match(/^locator: (.+)$/m)?.[1]
  const title = failureTitle(entry.title, failure)
  const gallery = journeyGallery({ run, entries, index })
  const available = (Object.keys(views) as (keyof typeof views)[]).filter(name =>
    name === 'Visual' ? gallery.count : name === 'Motion' ? motion.length : brand.length)
  const active = available.find(name => name === view) ?? available[0]
  const params = new URLSearchParams({ run: run.id, step: String(index) })
  if (active) params.set('view', active)
  if (scope?.flow) params.set('flow', scope.flow)
  if (scope?.flowId) params.set('flowId', scope.flowId)
  const href = `#runs?${params}`

  function selectView(name: string) {
    const search = new URLSearchParams(params)
    if (entry.capture?.screenId) {
      search.delete('step')
      search.set('node', entry.capture.screenId)
      search.set('visit', String(index))
      search.set('review', '1')
    }
    search.set('view', name)
    location.hash = `#map?${search}`
  }

  return <section className={`map-evidence${active ? '' : ' me-plain'}`} aria-label="Failure evidence">
    <div className="me-nav">
      <label>
        <CircleX size={15}/>Failed step {position + 1} of {failures.length}<ChevronDown size={14}/>
        <select aria-label="Choose failed step" value={index} onChange={e => onSelect(Number(e.target.value))}>
          {failures.map(i => <option key={i} value={i}>
            {entries[i].flow} · Step {i + 1} · {failureTitle(entries[i].title, entries[i].failure)}
          </option>)}
        </select>
      </label>
      <button aria-label="Previous failure" disabled={failures.length < 2}
        onClick={() => onSelect(failures[(position + failures.length - 1) % failures.length])}><ChevronLeft size={18}/></button>
      <button aria-label="Next failure" disabled={failures.length < 2}
        onClick={() => onSelect(failures[(position + 1) % failures.length])}><ChevronRight size={18}/></button>
      <button aria-label="Close failure review" onClick={onClose}><X size={17}/></button>
    </div>
    <div className="me-summary" aria-live="polite">
      <h2><a href={href} title={`View step: ${flow.name} · ${title}`}>
        <span>{flow.name}</span><ChevronRight size={20}/><span>{title}</span>
      </a></h2>
      <div>{attemptIndex !== undefined && <>Attempt {attemptIndex + 1} · </>}Step {index + 1}
        {locator && <> · <code>{locator}</code></>}
      </div>
      {failure && <Summary error={failure}/>}
    </div>
    {active && <div className="me-media">
      {available.length > 1 && <div className="me-tabs" role="group" aria-label="Evidence">
        {available.map(name => {
          const Icon = views[name]
          return <button key={name} aria-pressed={name === active} onClick={() => selectView(name)}>
            <Icon size={15}/>{name}
          </button>
        })}
      </div>}
      {active === 'Visual' ? <div className="me-pair">
        {gallery.items.slice(gallery.first, gallery.first + gallery.count).map((item, offset) =>
          <Preview key={item.label + item.hash} gallery={gallery} index={gallery.first + offset}
            time={item.role === 'approved' ? baseline?.startedAt : run.startedAt}/>)}
      </div> : <div className="me-data" key={index + active} tabIndex={0}>
        {active === 'Motion' ? <Motion pairs={motion} compare={entry.compare}/> : <Brand pairs={brand} compare={entry.compare}/>}
      </div>}
    </div>}
    <div className="me-actions">
      {before && after && <OpenDiff key={`${index}:${before}:${after}`} gallery={gallery} before={before} after={after}/>}
      {!guest && <button onClick={() => report(bugDraft(run.id, index, entry, active))}><Plus size={17}/>Draft bug</button>}
      <a href={href}>View step<ChevronRight size={15}/></a>
    </div>
  </section>
}
