import { ChevronLeft, ChevronRight, Expand, X } from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import type { RepairCheck } from '../shared/repair'
import type { Run } from '../shared/schema'
import { Brand, Motion } from '../src/Observations'
import { reviewRun, type Entry } from '../src/review'

function Screenshot({ url, label }: { url: string; label: string }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [missing, setMissing] = useState(false)
  const [zoom, setZoom] = useState(false)
  return missing ? <p className="message bad" role="alert">{label} screenshot unavailable.</p> : <>
    <button className="repair-frame" onClick={() => dialog.current?.showModal()} aria-label={`Expand ${label} screenshot`}>
      <img src={url} alt={`${label} screenshot`} onError={() => setMissing(true)}/>
      <Expand size={18}/>
    </button>
    <dialog ref={dialog} className="repair-image" aria-label={`${label} screenshot`}>
      <div className="row">
        <strong>{label}</strong>
        <button className="action" onClick={() => setZoom(!zoom)}>{zoom ? 'Fit' : 'Actual size'}</button>
        <button className="action" aria-label="Close screenshot" onClick={() => dialog.current?.close()}><X size={18}/></button>
      </div>
      <div tabIndex={0}>
        <img src={url} alt={`${label} screenshot`} className={zoom ? '' : 'fit'}/>
      </div>
    </dialog>
  </>
}

function Observations({ entry }: { entry: Entry }) {
  const changedBrand = entry.brand.filter(pair => pair.before !== pair.after)
  const sameBrand = entry.brand.filter(pair => pair.before === pair.after)
  const sameMotion = entry.compare && entry.motion.length > 0 && !entry.changes.includes('Motion') &&
    entry.motion.every(({ before, after }) => before && after && before.start === after.start)
  return <>
    {entry.motion.length > 0 && !sameMotion && <Motion pairs={entry.motion} compare={entry.compare}/>}
    {changedBrand.length > 0 && <Brand pairs={changedBrand} compare={entry.compare}/>}
    {(sameMotion || sameBrand.length > 0) && <details>
      <summary>Unchanged details</summary>
      {sameMotion && <Motion pairs={entry.motion} compare/>}
      {sameBrand.length > 0 && <Brand pairs={sameBrand} compare/>}
    </details>}
  </>
}

function Comparison({ entry, root, attempt }: { entry: Entry; root: string; attempt: string }) {
  const views = [
    { label: 'Retest', hash: entry.after, path: `${root}/repairs/${attempt}` },
    { label: entry.approvedLabel ?? 'Approved', hash: entry.before, path: root },
    { label: entry.referenceImage?.legacy ? 'Source unverified' : 'Project reference',
      hash: entry.referenceImage?.hash, path: `${root}/repairs/${attempt}` },
  ].filter(view => view.hash)
  const [index, pick] = useState(0)
  const view = views[index]
  return <>
    {entry.failure && <p className="bad message">{entry.failure}</p>}
    {entry.changes.length > 0 && <strong className="repair-warning">{entry.changes.join(', ')} changed</strong>}
    {entry.note && <p className="muted">{entry.note}</p>}
    {view ? <>
      <div className="row" role="group" aria-label="Screenshot">
        {views.map(({ label }, i) => <button key={i} className="action" aria-pressed={i === index}
          onClick={() => pick(i)}>{label}</button>)}
        {entry.before && entry.after && <span className="muted">{entry.before === entry.after ? 'Identical images' : 'Different images'}</span>}
      </div>
      <Screenshot key={index} label={view.label} url={`${view.path}/asset?hash=${encodeURIComponent(view.hash!)}`}/>
    </> : <p className="muted">No screenshot recorded for this step.</p>}
    <Observations entry={entry}/>
  </>
}

export function CheckStatus({ check }: { check: RepairCheck }) {
  return <div className="row">
    <span className={`badge ${check.functional === 'passed' ? 'good' : 'bad'}`}>Functional · {check.functional}</span>
    <span className={`badge ${check.visual === 'passed' ? 'good' : 'bad'}`}>Visual · {check.visual}</span>
    {check.failures > 0 && <span>{check.failures} {check.failures === 1 ? 'failure' : 'failures'}</span>}
  </div>
}

export function TeamRepairEvidence({ run, baseline, attempt }: { run: Run; baseline?: Run; attempt: string }) {
  const { entries, missing } = useMemo(() => reviewRun(run, baseline), [run, baseline])
  const [selected, pick] = useState<number>()
  const priority = entries.findIndex(entry => entry.failure || entry.changes.length)
  const firstImage = entries.findIndex(entry => entry.after)
  const index = selected ?? (priority >= 0 ? priority : Math.max(0, firstImage))
  const entry = entries[index]
  return <div className="repair-stack">
    <div className="row">
      <h3>Retest evidence</h3>
      <p className="muted">{run.browser} {run.viewport && `${run.viewport.width} × ${run.viewport.height}`}</p>
    </div>
    {!baseline && <p className="muted">No approved comparison available.</p>}
    {missing.map(item => <p key={item.index} className="repair-warning">Missing: {item.flow} · {item.title}</p>)}
    {!entry ? <p>No test steps available.</p> : <>
      <div aria-live="polite">
        <p className="muted">{entry.flow} · {entry.status}</p>
        <h3>{entry.title}</h3>
      </div>
      <div className="repair-pager">
        <button className="action" disabled={!index} aria-label="Previous step" onClick={() => pick(index - 1)}><ChevronLeft size={16}/></button>
        <select aria-label="Retest step" value={index} onChange={event => pick(Number(event.target.value))}>
          {entries.map((item, i) => <option key={i} value={i}>
            {i === index ? `Step ${i + 1} of ${entries.length}` :
              `${i + 1} · ${item.failure ? 'Failed' : item.changes.join(', ') || item.status} · ${item.flow} · ${item.title}`}
          </option>)}
        </select>
        <button className="action" disabled={index === entries.length - 1} aria-label="Next step" onClick={() => pick(index + 1)}><ChevronRight size={16}/></button>
      </div>
      <Comparison key={index} entry={entry} root={`/api/p/${run.project}`} attempt={attempt}/>
    </>}
  </div>
}
