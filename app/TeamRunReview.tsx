'use client'

import { BadgeCheck, GitBranch, History } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { hasComparisonScope, historyLimits, runScope, scopeKey, type BaselineConflict, type BaselineEvent, type BaselineRecord,
  type BaselineRequest, type BaselineResponse } from '../shared/team-history'
import type { TeamRunReviewProps } from '../src/Workspace'
import './team-history.css'

const runLink = (id: string) => `#runs?${new URLSearchParams({ run: id })}`

function Attribution({ record }: { record: BaselineEvent | BaselineRecord }) {
  return <>by <strong>@{record.approvedBy}</strong> · <time dateTime={record.approvedAt}>
    {new Date(record.approvedAt).toLocaleString()}
  </time></>
}

function ApprovalHistory({ scope, run, history }: TeamRunReviewProps) {
  const [events, setEvents] = useState<BaselineEvent[]>()
  const [error, setError] = useState(false)
  const [retry, setRetry] = useState(0)
  const key = scopeKey(runScope(run))
  useEffect(() => {
    const controller = new AbortController()
    async function load() {
      setError(false)
      setEvents(undefined)
      try {
        const response = await scope.request(`/baseline?${new URLSearchParams({ scope: key })}`, {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]),
        })
        if (!response.ok) throw Error()
        const result: BaselineResponse = await response.json()
        if (!controller.signal.aborted) setEvents(result.events.filter(event => event.scopeKey === key))
      } catch {
        if (!controller.signal.aborted) setError(true)
      }
    }
    void load()
    return () => controller.abort()
  }, [scope, key, history.baseline?.version, retry])
  if (error) return <p role="alert">Approval history unavailable. <button className="action" onClick={() => setRetry(n => n + 1)}>Retry</button></p>
  if (!events) return <p role="status">Loading approvals…</p>
  if (!events.length) return <p>No approvals for this browser and viewport.</p>
  return <>
    {events.length === historyLimits.events && <p>Showing the latest {events.length} approvals.</p>}
    <ol>{events.map(event => <li key={event.version}>
      <a href={runLink(event.runId)}>{event.runId}</a> <Attribution record={event}/>
      {event.previousRunId && <> · Replaced <a href={runLink(event.previousRunId)}>{event.previousRunId}</a></>}
    </li>)}</ol>
  </>
}

export function TeamRunReview(props: TeamRunReviewProps) {
  const { scope, run, history } = props
  const { baseline } = history
  const summary = history.summaries.find(item => item.id === run.id)
  const attempts = run.flows.reduce((total, flow) => total + flow.attempts.length, 0)
  const environment = `${run.browser ?? 'Browser not recorded'} · ${run.viewport
    ? `${run.viewport.width} × ${run.viewport.height}` : 'Viewport not recorded'}`
  const dialog = useRef<HTMLDialogElement>(null)
  const [open, setOpen] = useState(false)
  const [reviewed, setReviewed] = useState<BaselineRecord | null>(null)
  const [saving, setSaving] = useState(false)
  const [conflict, setConflict] = useState<BaselineConflict>()
  const [error, setError] = useState(false)
  const approved = baseline?.runId === run.id
  const comparable = hasComparisonScope(run)
  const canApprove = comparable && scope.role === 'reviewer'

  function propose() {
    history.inspect()
    setReviewed(baseline)
    setConflict(undefined)
    setError(false)
    dialog.current?.showModal()
  }

  async function confirm() {
    if (saving || !canApprove || conflict || error) return
    setSaving(true)
    // Use the version shown when the reviewer opened the dialog, never a later poll.
    const body: BaselineRequest = { runId: run.id, expectedVersion: reviewed?.version ?? 0 }
    try {
      const response = await scope.request('/baseline', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body), signal: AbortSignal.timeout(15_000),
      })
      if (response.status === 409) setConflict(await response.json())
      else if (!response.ok) setError(true)
      else dialog.current?.close()
    } catch {
      setError(true)
    } finally {
      await history.refresh()
      setSaving(false)
    }
  }

  return <section className="team-run-review" aria-label="Run and baseline">
    {summary?.delivery === 'pending' && <p className="team-pending">Board delivery pending</p>}
    <details>
      <summary>{!comparable ? 'Comparison unavailable' : approved ? 'Approved baseline' :
        baseline ? 'Review baseline' : canApprove ? 'Set a baseline' : 'No approved baseline'}</summary>
      <div className="team-run-meta">
        <strong>{run.status}</strong>
        <span>{attempts} {attempts === 1 ? 'attempt' : 'attempts'}</span>
        <span>{environment}</span>
        {run.branch && <span><GitBranch size={13}/> Branch: {run.branch}</span>}
        {run.commit && <span>Commit: <code>{run.commit}</code></span>}
        {run.job && <span>Job: {run.job}</span>}
        {summary && summary.delivery !== 'pending' && <span>Delivered to Board</span>}
      </div>
      {!comparable ? <p className="team-pending">
        Baseline comparison and approval require a known browser and viewport. Set <code>browser</code> and <code>viewport</code> in
        {' '}<code>flowReporter</code> or pass <code>--browser</code> and <code>--viewport</code> when importing.
      </p> : <div className="team-run-meta">
        {baseline ? <span>
          {approved ? <strong>Approved baseline</strong> : <>Baseline: <a href={runLink(baseline.runId)}>{baseline.runId}</a></>}
          {' '}<Attribution record={baseline}/>
        </span> : <span>No approved baseline for this browser and viewport</span>}
        <button type="button" className="action" aria-expanded={open} onClick={() => {
          history.inspect()
          setOpen(!open)
        }}><History size={15}/>Approval history</button>
        {canApprove && !approved && <button type="button" className="action primary"
          disabled={saving || history.loading || !!history.error} onClick={propose}>
          <BadgeCheck size={16}/>Approve as baseline
        </button>}
      </div>}
      {comparable && open && <ApprovalHistory {...props}/>}
    </details>
    {canApprove && <dialog className="approval" ref={dialog} aria-labelledby="team-approval-title"
      onCancel={event => { if (saving) event.preventDefault() }}>
      <h2 id="team-approval-title">{reviewed ? 'Replace the baseline?' : 'Set the baseline?'}</h2>
      <p>{scope.project} · {environment}</p>
      <p>Proposed: <strong>{run.id}</strong><br/>
        Current: {reviewed ? <><strong>{reviewed.runId}</strong> <Attribution record={reviewed}/></> : 'None'}</p>
      {conflict && <p role="alert" className="bad message">
        Another reviewer changed this baseline. {conflict.current && <>
          The new reference is {conflict.current.runId} <Attribution record={conflict.current}/>.
        </>} Your approval was not applied.
      </p>}
      {error && <p role="alert" className="bad message">Could not confirm approval. Check the current baseline before trying again.</p>}
      <div className="row">
        {conflict || error ? <button type="button" className="action primary" disabled={saving}
          onClick={() => dialog.current?.close()}>Compare again</button> : <>
          <button type="button" className="action" disabled={saving} onClick={() => dialog.current?.close()}>Cancel</button>
          <button type="button" className="action primary" disabled={saving} onClick={confirm}>
            {saving ? 'Approving…' : 'Confirm approval'}
          </button>
        </>}
      </div>
    </dialog>}
  </section>
}
