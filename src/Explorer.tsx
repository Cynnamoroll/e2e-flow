import { ArrowLeft, ArrowUpRight, BadgeCheck, Bug, Check, ChevronLeft, ChevronRight, Circle, CircleAlert, CircleCheck, CircleX, Film, Image, Network, Palette } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'react'
import type { Attempt, Run } from '../shared/schema'
import type { Issue } from '../shared/board'
import { distinctFlowScopes, hasComparisonScope, isMixedTargetRun } from '../shared/scope.ts'
import { runScope, scopeKey } from '../shared/team-history.ts'
import Approval, { approvalUnavailable } from './Approval'
import Issues, { issueLink } from './Issues'
import { Brand, Motion } from './Observations'
import Visual, { FindingsPanel } from './Visual'
import { asset, useViewer, type ViewerItem } from './Viewer'
import { bugDraft, failureSummary, failureTitle } from './failure'
import { failureIndices, isDistinctChange, isRunFullyApproved, precedingCheckpoint, resolveBaselineId, review, reviewRun, scopedBaselinesMap, type Entry } from './review'
import { RunSelector } from './RunSelector'
import { PhoneBack, usePhone } from './Phone'
import { guest } from './source'
import { useWorkspace } from './Workspace'

type Props = {
  runs: Run[]
  baselineId: string | null
  baselinesByScope?: Record<string, string>
  route: string
  mapHref?: string
  busy: boolean
  refresh: () => Promise<void>
  report: (issue: Issue) => void
}

const views = { Visual: Image, Motion: Film, Brand: Palette }
type View = keyof typeof views

function link(id: string, index?: number, view?: View, scope?: URLSearchParams) {
  const params = new URLSearchParams({ run: id })
  if (index !== undefined) params.set('step', String(index))
  if (view) params.set('view', view)
  if (view && scope?.get('return')?.startsWith('#map?')) params.set('return', scope.get('return')!)
  for (const key of ['flow', 'flowId']) {
    const value = scope?.get(key)
    if (value) params.set(key, value)
  }
  return `#runs?${params}`
}

function mapLink(run: Run, entry: Entry, index: number, view: View) {
  const flow = run.flows[entry.flowIndex]
  const params = new URLSearchParams({ run: run.id, flow: flow.name })
  if (run.flows.some(item => item !== flow && item.name === flow.name)) params.set('flowId', flow.id)
  if (entry.capture?.screenId) {
    params.set('node', entry.capture.screenId)
    params.set('visit', String(index))
    if (entry.failure) params.set('review', '1')
  } else if (entry.failure || entry.expectedError) params.set('step', String(index))
  else params.set('review', '0')
  if (entry.capture?.screenId || entry.failure || entry.expectedError) params.set('view', view)
  return `#map?${params}`
}

function Marker({ entry, changed }: { entry: Entry; changed: boolean }) {
  if (entry.failure) return <CircleX size={15} color="var(--danger)" aria-label="Failed"/>
  if (changed) return <CircleAlert size={15} color="var(--warning)" aria-label="Changed"/>
  if (entry.passed) return <CircleCheck size={15} color="var(--accent)"/>
  return <Circle size={15} color="var(--muted)"/>
}

type Trace = { run: Run; entries: Entry[]; index: number; params: URLSearchParams }

type NativeRow = { label: string; api?: string; parent?: number; depth: number; probe: boolean }

function nativeRows(run: Run, entries: Entry[]) {
  const rows = new Map<number, NativeRow>()
  const positions = new Map<number, { position: number; depth: number }>()
  let group: Attempt | undefined
  entries.forEach(({ flowIndex, attemptIndex, stepIndex, capture, title }, i) => {
    if (attemptIndex === undefined || stepIndex === undefined) return
    const attempt = run.flows[flowIndex].attempts[attemptIndex]
    if (attempt !== group) {
      group = attempt
      positions.clear()
    }
    const native = attempt.steps[stepIndex].native
    if (!native) return
    // Native parent indexes restart on retries and are not dashboard step numbers.
    const parent = native.parent === undefined ? undefined : positions.get(native.parent)
    const depth = parent ? parent.depth + 1 : 0
    const assertion = native.kind === 'assertion' || native.api === 'agent.assert'
    const label = capture ? 'Checkpoint' : native.kind === 'step' ? 'Chapter' : assertion ? 'Assertion' : 'Action'
    // A checkpoint's verify callback can add real assertions alongside its two capture helpers.
    const probe = label === 'Action' && !!parent && !!entries[parent.position].capture &&
      (title === 'browser.evaluate' || title === 'flow-checkpoint')
    rows.set(i, { label, api: native.api, parent: parent?.position, depth, probe })
    if (!positions.has(native.index)) positions.set(native.index, { position: i, depth })
  })
  return rows
}

function Journey({ run, entries, index, params, indices, native }: Trace & { indices: number[]; native: Map<number, NativeRow> }) {
  const selected = useRef<HTMLAnchorElement>(null)
  useLayoutEffect(() => {
    const step = selected.current
    const rail = step?.closest('aside')
    if (!step || !rail) return
    const rect = step.getBoundingClientRect()
    const bounds = rail.getBoundingClientRect()
    if (rect.top < bounds.top || rect.bottom > bounds.bottom)
      rail.scrollTop += rect.top - bounds.top - bounds.height / 2
    if (document.activeElement === step && window.matchMedia('(max-width: 880px)').matches) {
      const detail = rail.parentElement?.querySelector<HTMLElement>('.detail')
      detail?.focus({ preventScroll: true })
      detail?.scrollIntoView({ block: 'start' })
    }
  }, [index, run.id])

  function step(i: number) {
    const entry = entries[i]
    const row = native.get(i)
    return <a key={i} ref={index === i ? selected : undefined} className="step" href={link(run.id, i, undefined, params)}
      aria-current={index === i ? 'step' : undefined} data-kind={row?.label}
      style={row && { marginInlineStart: Math.min(row.depth, 4) * 12 }}>
      <Marker entry={entry} changed={isDistinctChange(entry, i, entries)}/>
      <span>{failureTitle(entry.title, entry.failure)}
        <small>{row && <><b>{row.label}</b> · </>}{entry.status}</small>
      </span>
      <span className="step-number">{i + 1}</span>
      {index === i && <ChevronRight size={14}/>}
    </a>
  }

  const rows = []
  let routine: number[] = []
  function flush() {
    if (!routine.length) return
    rows.push(<details key={`trace-${routine[0]}`} className="trace-steps" open={routine.includes(index)}>
      <summary>{routine.length} runner step{routine.length === 1 ? '' : 's'}</summary>
      {routine.map(step)}
    </details>)
    routine = []
  }
  for (const i of indices) {
    const item = entries[i]
    const prior = entries[i - 1]
    if (prior?.flowIndex !== item.flowIndex || prior.attemptIndex !== item.attemptIndex) {
      flush()
      rows.push(<h3 key={`group-${i}`}>{item.flow}</h3>)
    }
    if (native.get(i)?.probe === false || item.capture || item.failure || !item.passed || item.stepIndex === undefined ||
        item.findings.length > 0 || isDistinctChange(item, i, entries) || (item.after && item.title !== 'flow-checkpoint')) {
      flush()
      rows.push(step(i))
    } else routine.push(i)
  }
  flush()
  return <aside className="panel rail" aria-label="Journey">
    <div className="railhead">Journey <span>{indices.length} steps</span></div>
    {rows}
  </aside>
}

function Summary({ entry, flow }: { entry: Entry; flow: string }) {
  const title = failureTitle(entry.title, entry.failure)
  if (!entry.failure || entry.assertionIndex !== undefined) return <h1>{title}</h1>
  const summary = failureSummary(entry.failure)
  const text = entry.failure.startsWith('expect.toHaveText failed') && /^Expected (.+), saw (.+)$/.exec(summary)
  if (text) return <h1 role="alert">{flow}: expected {text[1]}, saw <span className="observed">{text[2]}</span></h1>
  return <h1>{title}: <span role="alert">{summary}</span></h1>
}

function evidenceHint(entry: Entry, name: View) {
  if (!entry.changes.includes(name)) return
  if (name === 'Motion') {
    const timing = entry.motion.find(({ before, after }) => before && after && before.duration !== after.duration)
    if (timing) return `${timing.before!.duration} → ${timing.after!.duration} ms`
  }
  if (name === 'Brand') {
    const count = entry.brand.filter(({ before, after }) => before !== after).length
    return `${count} change${count === 1 ? '' : 's'}`
  }
}

function FailurePager({ run, index, params, failures }: Omit<Trace, 'entries'> & { failures: number[] }) {
  const current = failures.indexOf(index)
  if (current < 0 || failures.length < 2) return null
  function sibling(offset: number) {
    location.hash = link(run.id, failures[current + offset], undefined, params)
  }
  return <nav aria-label="Failed steps" className="failure-pager">
    <button aria-label="Previous failure" disabled={current === 0} onClick={() => sibling(-1)}><ChevronLeft size={15}/></button>
    Failure {current + 1} of {failures.length}
    <button aria-label="Next failure" disabled={current === failures.length - 1} onClick={() => sibling(1)}><ChevronRight size={15}/></button>
  </nav>
}

function AttemptGallery({ run, entry }: { run: Run; entry: Entry }) {
  const open = useViewer()
  if (entry.attemptIndex === undefined) return null
  const flow = run.flows[entry.flowIndex]
  const { observations } = flow.attempts[entry.attemptIndex]
  if (!observations?.length) return null
  const attempt = entry.attemptIndex + 1
  const items: ViewerItem[] = []
  const cards = observations.map(({ action, screenshot, error }, i) => {
    const label = `${i + 1} · ${action}`
    if (!screenshot) return <div key={i} className="observation-missing">
      <span>{error || 'No screenshot'}</span>
      <strong>{label}</strong>
    </div>
    const position = items.length
    items.push({ hash: screenshot, label, detail: `Attempt ${attempt} observation · ${flow.name}` })
    return <button key={i} type="button" aria-label={`Expand observation ${i + 1}: ${action}`}
      onClick={() => open(items, position)}>
      <img loading="lazy" src={asset(screenshot)} alt={label}/>
      <strong>{label}</strong>
    </button>
  })
  return <section className="attempt-gallery" aria-label={`Attempt ${attempt} observations`}>
    <h2><Image size={16}/>Attempt {attempt} observations</h2>
    <p>Captured across this attempt, not linked to individual steps.</p>
    <div className="observation-strip">{cards}</div>
  </section>
}

function StepDetail({ run, entries, index, params, report, failures, native }: Trace & {
  report: Props['report']; failures?: number[]; native?: NativeRow
}) {
  const team = useWorkspace()
  const entry = entries[index]
  const flow = run.flows[entry.flowIndex]
  const diagnostic = entry.failure ?? entry.expectedError
  const plain = (diagnostic || native) && !entry.after && !entry.before && !entry.capture
  const checkpoint = !entry.capture && entry.failure && entry.after ? precedingCheckpoint(entries, index) : -1
  const previous = entries[checkpoint]
  const related = previous?.changes.filter(name => name !== 'Visual')
  const requested = params.get('view')
  const view: View = requested === 'Motion' || requested === 'Brand' || requested === 'Visual'
    ? requested : entry.changes[0] || 'Visual'
  const inIssues = !failures
  const [showLog, setShowLog] = useState(() => !!entry.expectedError || !!params.get('return')?.startsWith('#map?'))
  const draft = () => report(bugDraft(run.id, index, entry, view))
  return <div className="step-review">
    {failures && <div className="review-context">
      <Marker entry={entry} changed={isDistinctChange(entry, index, entries)}/>
      <strong>{flow.name}</strong>
      {entry.failure && <><ChevronRight size={14}/><strong>{failureTitle(entry.title, entry.failure)}</strong></>}
      {entry.attemptIndex !== undefined && <span className="muted">Attempt {entry.attemptIndex + 1}</span>}
      <span className="muted">Step {index + 1}</span>
      <FailurePager {...{ run, index, params, failures }}/>
    </div>}
    <div className={`detailHead${plain ? ' plain' : ''}`}>
      <div className="review-heading">
        <Summary entry={entry} flow={flow.name}/>
        {!guest && (team ? <team.IssueAction run={run} index={index} attempt={entry.attemptIndex} draft={draft}/> :
          <button className="action primary" onClick={draft}><Bug size={15}/>Draft bug</button>)}
      </div>
      {native && <div className="native-context">
        <strong>{native.label}</strong>
        {native.api && <code>{native.api}</code>}
        <span>{entry.status}</span>
        {native.parent !== undefined && <a href={link(run.id, native.parent, undefined, params)}>
          Inside {entries[native.parent].title}
        </a>}
      </div>}
      {entry.note && <p className="muted note">{entry.note}</p>}
      {entry.assertionIndex !== undefined && <a className="reference" href={link(run.id, entry.assertionIndex, undefined, params)}>
        Review failed assertion · Step {entry.assertionIndex + 1}<ChevronRight size={14}/>
      </a>}
      {previous && (related?.length || (!entry.before && previous.before && previous.after)) ?
        <div className="row review-related">
          Preceding checkpoint
          {related?.map(name => <a key={name} className="reference" href={link(run.id, checkpoint, name, params)}>
            {previous.title} · {name}<ChevronRight size={14}/>
          </a>)}
          {!entry.before && previous.before && previous.after && <a className="reference" href={link(run.id, checkpoint, undefined, params)}>
            Compare preceding checkpoint: {previous.title}<ChevronRight size={14}/>
          </a>}
        </div> : null}
      {!plain && <nav className="tabs" aria-label="Evidence">
        {(Object.keys(views) as View[]).map(name => {
          const Icon = views[name]
          const hint = evidenceHint(entry, name)
          return <a key={name} aria-label={name} href={inIssues ? issueLink(run.id, index, name, params) : link(run.id, index, name, params)}
            aria-current={view === name ? 'page' : undefined}>
            <Icon size={15}/>{name}{hint ? <small>{hint}</small> : entry.changes.includes(name) && <i className="dot" title="Changed"/>}
          </a>
        })}
      </nav>}
    </div>
    {!plain && <div className="evidence">
      {view === 'Visual' ? <Visual run={run} entries={entries} index={index}/> :
        view === 'Motion' ? <Motion pairs={entry.motion} compare={entry.compare}/> :
          <Brand pairs={entry.brand} compare={entry.compare}/>}
    </div>}
    {plain && entry.findings.length > 0 && <div className="evidence"><FindingsPanel findings={entry.findings}/></div>}
    <div className="review-footer">
      <details className="runner-details" open={showLog} onToggle={event => setShowLog(event.currentTarget.open)}>
        <summary>Runner details</summary>
        {showLog && <p>{entry.title} · {entry.status}</p>}
        {showLog && diagnostic && diagnostic !== 'failed' && <pre>{diagnostic}</pre>}
      </details>
      <div className="review-main-actions">
        <a className="action" href={mapLink(run, entry, index, view)}><Network size={14}/>
          {entry.capture?.screenId || diagnostic ? 'Show on Map' : 'View flow'}
        </a>
        {inIssues && <a className="action" href={link(run.id, index, view, params)}>
          Open in Runs<ArrowUpRight size={14}/>
        </a>}
      </div>
    </div>
  </div>
}

export default function Explorer({ runs, baselineId, baselinesByScope, route, mapHref, busy, refresh, report }: Props) {
  const team = useWorkspace()
  const phone = usePhone()
  const [listOrigin, setListOrigin] = useState<{ list: string; hash: string }>()
  const params = new URLSearchParams(route.split('?')[1])
  const scopedBaselines = scopedBaselinesMap(runs, baselinesByScope)
  if (route.split('?')[0] === '#issues') {
    const selected = team ? runs.slice(0, 1) : runs
    const rows = selected.flatMap(run => {
      const runBaseline = runs.find(item => item.id === resolveBaselineId(run, baselineId, baselinesByScope))
      const steps = review(run, runBaseline, scopedBaselines)
      const failed = failureIndices(steps)
      const failedSet = new Set(failed)
      const changedOnly = steps.flatMap((entry, index) =>
        !failedSet.has(index) && !entry.failure && isDistinctChange(entry, index, steps) ? [index] : [])
      const included = new Set([...failedSet, ...changedOnly])
      const findingsOnly = steps.flatMap((entry, index) =>
        !included.has(index) && entry.findings.length > 0 ? [index] : [])
      return [...failed, ...changedOnly, ...findingsOnly].map(index => ({ run, entry: steps[index], index, steps }))
    })
    rows.sort((a, b) => {
      const rank = (e: Entry) => e.failure ? 0 : e.changes.length ? 1 : 2
      return rank(a.entry) - rank(b.entry)
    })
    const activeRun = (params.get('run') && selected.find(r => r.id === params.get('run'))) || selected[0]
    const activeBaseline = activeRun ? runs.find(item => item.id === resolveBaselineId(activeRun, baselineId, baselinesByScope)) : undefined
    return <Issues rows={rows} runs={selected} allRuns={runs} baseline={activeBaseline} params={params} detail={({ run, index, steps }, detailParams) =>
      <StepDetail run={run} entries={steps} index={index} params={detailParams} report={report}/>}/>
  }
  const run = params.has('run') ? runs.find(r => r.id === params.get('run')) : runs[0]
  if (!run) return <p className="empty">Run not found. <a href="#runs">See latest run</a></p>
  const activeBaselineId = resolveBaselineId(run, baselineId, baselinesByScope)
  const baseline = runs.find(item => item.id === activeBaselineId)
  const map = mapHref ?? `#map?run=${encodeURIComponent(run.id)}`
  const { entries, missing } = reviewRun(run, baseline, scopedBaselines)
  const flow = params.get('flow')
  const flowId = params.get('flowId')
  const indices = entries.flatMap((entry, i) => {
    const item = run.flows[entry.flowIndex]
    return (flowId ? flowId === item.id : !flow || flow === item.name) ? [i] : []
  })
  const failures = failureIndices(entries, indices)
  const changes = indices.filter(i => isDistinctChange(entries[i], i, entries))
  const index = params.has('step') ? Number(params.get('step')) : failures[0] ?? changes[0] ?? indices[0]
  const entry = indices.includes(index) && entries[index]
  const native = nativeRows(run, entries)
  const detail = params.has('step')
  const list = link(run.id, undefined, undefined, params)
  const origin = params.get('return')
  const fromMap = origin && origin.startsWith('#map?') && new URLSearchParams(origin.slice(5)).get('run') === run.id
  const latest = team ? team.history.latestId : runs[0]?.id
  const back = listOrigin?.list === list && (latest === run.id || listOrigin.hash.includes('run=')) ? listOrigin.hash : list
  const identity = <>
    <p className="meta run-identity">
      <time dateTime={run.startedAt}>{new Date(run.startedAt).toISOString().slice(0, 19).replace('T', ' ')} UTC</time>
      <span>{run.id}</span>
    </p>
    {missing.length > 0 && <details key={`${run.id}:${activeBaselineId ?? 'scoped'}`} className="meta">
      <summary>Missing evidence: {missing.length} baseline checkpoint{missing.length === 1 ? '' : 's'}</summary>
      {missing.map(item => <a className="reference" key={`${item.baselineId}:${item.index}`} href={link(item.baselineId, item.index)}>
        {item.flow} / {item.title}<ArrowUpRight size={14}/>
      </a>)}
    </details>}
  </>
  const fullyApproved = isRunFullyApproved(run, baselineId, baselinesByScope)
  const stepBaselineId = (entry && entry.baselineId && entry.baselineId !== run.id ? entry.baselineId : null) ??
    (!fullyApproved && !isMixedTargetRun(run) && activeBaselineId && activeBaselineId !== run.id ? activeBaselineId : null)
  const replacedBaselineId = fullyApproved ? run.id : (
    stepBaselineId ??
    (baselinesByScope && isMixedTargetRun(run)
      ? distinctFlowScopes(run)
          .map(scope => baselinesByScope[scopeKey(runScope(scope))])
          .find(id => id && id !== run.id) ?? null
      : activeBaselineId && activeBaselineId !== run.id ? activeBaselineId : null)
  )
  const actions = <div className="row">
    <a className="action" href={fromMap ? origin : map}><ArrowLeft size={15}/>Back to map</a>
    {!team && stepBaselineId && <a className="reference" href={link(stepBaselineId)}>
      <BadgeCheck size={15}/>Baseline: {stepBaselineId}
    </a>}
    {guest ? fullyApproved && <span className="badge good"><BadgeCheck size={16}/>Approved baseline</span> : !team &&
      (hasComparisonScope(run) ? <Approval key={run.id} {...{ runId: run.id, baselineId: replacedBaselineId, approved: fullyApproved, busy, refresh }}/> :
        <><button className="action" disabled>Approve as baseline</button><span className="muted">{approvalUnavailable}</span></>)}
  </div>
  return <>
    {phone && detail ? <PhoneBack href={fromMap ? origin : back}>{fromMap ? 'Back to map' : 'Back to steps'}</PhoneBack> : <>
    <div className="section overview run-overview" data-phone-location={phone ? list : undefined}>
      <div>
        <div className="row">
          <strong className="run-label">Runs</strong>
          <RunSelector run={run} runs={runs} link={link}/>
          <span className={`badge ${failures.length ? 'bad' : 'good'}`}>{failures.length ? <CircleX size={14}/> : <Check size={14}/>}{failures.length} failed</span>
          <span className="muted">{changes.length} changed</span>
          {(flow || flowId) && <a className="reference" href={link(run.id)}>All flows</a>}
        </div>
        <details className="phone-run-info">
          <summary>Run information</summary>
          {identity}{actions}
        </details>
      </div>
    </div>
    {team && <team.RunReview key={run.id} run={run} scope={team.scope} history={team.history}/>}
    </>}
    <div className="workspace run-review" onClickCapture={phone && !detail ? event => {
      if ((event.target as Element).closest('a.step')) setListOrigin({ list, hash: location.hash })
    } : undefined}>
      {(!phone || !detail) && <Journey key={run.id} {...{ run, entries, index, params, indices, native }}/>}
      {(!phone || detail || !indices.length) && (entry ? <section className="panel detail" tabIndex={-1} key={`${run.id}:${index}:${entry.baselineId ?? activeBaselineId}`}>
        <StepDetail {...{ run, entries, index, params, report, failures }} native={native.get(index)}/>
        <AttemptGallery run={run} entry={entry}/>
      </section> : <div className="panel empty">{entries.length ? 'Step not found. Select a step.' : 'No steps recorded.'}</div>)}
    </div>
  </>
}
