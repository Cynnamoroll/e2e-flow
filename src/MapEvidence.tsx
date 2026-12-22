import { Activity, ArrowRight, Bug, ChevronDown, ChevronRight, CircleCheck, CircleX, Expand, ListOrdered, Route } from 'lucide-react'
import { useState } from 'react'
import type { Issue } from '../shared/board'
import type { Run } from '../shared/schema'
import { bugDraft, failureSummary, failureTitle, failureValues } from './failure'
import type { mapSelection } from './mapSelection'
import { Brand, Motion } from './Observations'
import { guest } from './source'
import { useWorkspace } from './Workspace'
import { asset, useViewer } from './Viewer'
import { FindingOverlay, FindingsPanel, findingsForScreenshot, journeyGallery, OpenDiff, PhoneCapture } from './Visual'

type Selection = ReturnType<typeof mapSelection>
type Props = {
  run: Run
  baseline?: Run
  selection: Selection
  runCount: number
  phone: boolean
  report: (issue: Issue) => void
}

function Outcome({ selection }: { selection: Selection }) {
  const { entry } = selection
  if (entry.assertionIndex !== undefined) return <p>
    <a href={selection.visitLink(entry.assertionIndex)}>Review failed assertion · Step {entry.assertionIndex + 1}</a>
  </p>
  if (entry.failure === 'failed') return <p>No error message recorded for this step.</p>
  const values = entry.failure && failureValues(entry.failure)
  if (!values) return <p>{entry.failure ? failureSummary(entry.failure) : entry.status}</p>
  return <div className="me-values">
    <div>Expected<strong>{values.expected}</strong></div>
    <ArrowRight size={22}/>
    <div>Observed<strong>{values.observed}</strong></div>
  </div>
}

function Frames({ run, baseline, selection, phone }: Pick<Props, 'run' | 'baseline' | 'selection' | 'phone'>) {
  const { entries, entry, index } = selection
  const { before, after } = entry
  const gallery = journeyGallery({ run, entries, index })
  const open = useViewer()
  const [sizes, setSizes] = useState<Record<string, string>>({})
  const [dims, setDims] = useState<Record<string, { width: number; height: number }>>({})
  const broken = Object.values(sizes).includes('')
  const mismatch = before && after && sizes[before] && sizes[after] && sizes[before] !== sizes[after]
  const attempt = entry.attemptIndex === undefined ? undefined : run.flows[entry.flowIndex].attempts[entry.attemptIndex]
  const native = entry.stepIndex === undefined ? undefined : attempt?.steps[entry.stepIndex].native
  return <>
    <div className="me-result">
      <Outcome selection={selection}/>
      {!phone && before && after && !broken && !mismatch && <OpenDiff {...{ gallery, before, after }}/>}
    </div>
    {entry.expectedError && <p className="me-note">{entry.expectedError}</p>}
    {phone && gallery.count > 0 ? <PhoneCapture {...{ run, entries, index }}
      approved={selection.params.get('frame') === 'approved'} onSwap={approved => {
        const next = new URLSearchParams(selection.params)
        if (approved) next.set('frame', 'approved')
        else next.delete('frame')
        location.replace(`#map?${next}`)
      }}/> : gallery.count > 0 ? <div className="me-pair">
      {gallery.items.slice(gallery.first, gallery.first + gallery.count).map((item, offset) => {
        const { hash, role } = item
        const label = role === 'approved' && item.approvedLabel || item.label
        const started = role === 'approved' ? baseline?.startedAt : run.startedAt
        const missing = sizes[hash] === ''
        return <button key={role} className="me-shot" aria-label={`View ${label}`} aria-haspopup="dialog"
          disabled={missing} onClick={() => open(gallery.items, gallery.first + offset)}>
          <span>
            {role === 'current' && item.failure ? <CircleX size={18} color="var(--danger)"/> :
              <CircleCheck size={18} color="var(--success)"/>}
            {label}
            {started && !item.approvedLabel && <time dateTime={started} title={`Run started ${new Date(started).toUTCString()}`}>
              {new Date(started).toISOString().slice(11, 19)} UTC
            </time>}
            {!missing && <small>Fullscreen<Expand size={16}/></small>}
          </span>
          {missing ? <span role="alert">{label} screenshot unavailable.</span> :
            <span className="frame-media">
              <img src={asset(hash)} alt={`${label} screenshot`} onLoad={event => {
                const { naturalWidth, naturalHeight } = event.currentTarget
                setSizes(prev => ({ ...prev, [hash]: `${naturalWidth} × ${naturalHeight}` }))
                if (naturalWidth > 0 && naturalHeight > 0) setDims(prev => ({ ...prev, [hash]: { width: naturalWidth, height: naturalHeight } }))
              }} onError={() => setSizes(prev => ({ ...prev, [hash]: '' }))}/>
              {role === 'current' && <FindingOverlay findings={findingsForScreenshot(entry.findings, hash)} naturalSize={entry.viewport ?? run.viewport ?? dims[hash]}/>}
            </span>}
        </button>
      })}
    </div> : <section className="me-log">
      <h2>{native?.api || 'Runner details'}</h2>
      <p>{entry.title} · {entry.status}</p>
      {entry.failure && entry.failure !== 'failed' && <pre>{entry.failure}</pre>}
      <p>{entry.referenceImage ? 'No verified current screenshot.' : 'No screenshot recorded for this step.'}</p>
    </section>}
    {before && after && mismatch && <p role="alert">Incompatible dimensions: {sizes[before]} vs {sizes[after]}.</p>}
    {!phone && before && !after && !entry.referenceImage && <p className="me-note">No current screenshot recorded.</p>}
    {!phone && after && !before && !entry.note && <p className="me-note">No approved screenshot recorded.</p>}
    {!phone && entry.findings.length > 0 && <FindingsPanel findings={entry.findings}/>}
    {entry.note && <p className="me-note">{entry.note}</p>}
  </>
}

function RecordedVisits({ selection, runCount }: Pick<Props, 'selection' | 'runCount'>) {
  const team = useWorkspace()
  const { nodes, index, entry, edges, visitLink, entries } = selection
  const screen = nodes.find(node => node.id === entry.capture?.screenId)
  if (!screen) return null
  const neighbors = edges.flatMap(edge => edge.visits.flatMap(visit =>
    visit.fromIndex === index ? [{ index: visit.index, action: edge.action, direction: 'To' }] :
      visit.index === index ? [{ index: visit.fromIndex, action: edge.action, direction: 'From' }] : []))
  return <details className="me-more">
    <summary><Route size={19}/>Screen visits<span>{screen.visits.length} {screen.visits.length === 1 ? 'visit' : 'visits'}</span><ChevronDown size={17}/></summary>
    <div className="me-visits">
      {runCount > 0 && <p>Seen in {screen.runCount} of {runCount} {team ? 'loaded' : 'compatible'} runs</p>}
      {neighbors.map(n => <a key={n.index} href={visitLink(n.index)}>
        {n.direction} {entries[n.index].title} · {n.action || 'Observed'} · Step {n.index + 1}
      </a>)}
      {screen.visits.map(visit => <a key={visit.index} href={visitLink(visit.index)} aria-current={visit.index === index ? 'step' : undefined}>
        {visit.flow} · Attempt {visit.attempt} · Step {visit.index + 1} · {visit.action || visit.title}
      </a>)}
    </div>
  </details>
}

export default function MapEvidence({ run, baseline, selection, runCount, report, phone }: Props) {
  const team = useWorkspace()
  const { entry, index, selected, details, params } = selection
  const { failure, attemptIndex, motion, brand } = entry
  const locator = failure?.match(/^locator: (.+)$/m)?.[1]
  const view = params.get('view')
  const extra = [motion.length && 'Motion', brand.length && 'Brand'].filter(Boolean)
  const draft = () => report(bugDraft(run.id, index, entry, view || (!phone && (entry.before || entry.after) ? 'Visual' : undefined)))
  return <section className="map-evidence" aria-label={failure ? 'Failure evidence' : 'Step evidence'}>
    <div key={`${index}:${baseline?.id}`} className="me-summary" aria-live="polite">
      <h1 tabIndex={-1}>{selected.name}</h1>
      <p>{failureTitle(entry.title, failure)} · Step {index + 1}{attemptIndex !== undefined && ` · Attempt ${attemptIndex + 1}`}</p>
      <Frames {...{ run, baseline, selection, phone }}/>
    </div>
    <a href={`#runs?${details}`} className="me-details">
      <ListOrdered size={19}/>Step details<span>{locator}</span><ChevronRight size={17}/>
    </a>
    {extra.length > 0 && <details key={`${index}:${view}`} className="me-more" open={view === 'Motion' || view === 'Brand'}>
      <summary><Activity size={19}/>More evidence<span>{extra.join(', ')}</span><ChevronDown size={17}/></summary>
      <div className="me-data">
        {motion.length > 0 && <Motion pairs={motion} compare={entry.compare}/>}
        {brand.length > 0 && <Brand pairs={brand} compare={entry.compare}/>}
      </div>
    </details>}
    <RecordedVisits {...{ selection, runCount }}/>
    {!guest && <div className="me-actions">
      {team ? <team.IssueAction run={run} index={index} attempt={attemptIndex} draft={draft}/> :
        <button className="action" onClick={draft}><Bug size={16}/>Draft bug</button>}
    </div>}
  </section>
}
