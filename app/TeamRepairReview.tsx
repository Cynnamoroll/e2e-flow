import { Download, ExternalLink } from 'lucide-react'
import { useState } from 'react'
import type { RepairAttempt, RepairCheck, RepairRequest, RepairSetup, RepairState } from '../shared/repair'
import type { TeamScope } from '../src/Workspace'
import { ConsentSummary, matchesReference } from './TeamRepairConsent'
import { useRepairRun } from './TeamRepairData'
import { CheckStatus, TeamRepairEvidence } from './TeamRepairEvidence'
import { Revision } from './TeamRepairRequest'

export const status: Record<RepairState, string> = {
  queued: 'Queued', generating: 'Eve is preparing a patch', testing: 'Retesting in Sandbox',
  blocked: 'Blocked', review: 'Review required', approved: 'Approved for a draft',
  publishing: 'Checking draft publication', published: 'Draft published', cancelled: 'Cancelled',
  unknown: 'Outcome unconfirmed', stale: 'Out of date',
}

type Props = {
  scope: TeamScope
  setup: RepairSetup
  attempt: RepairAttempt
  disabled: boolean
  submit: (command: RepairRequest) => void
}

export function RepairDecision({ attempt, setup, scope, submit, disabled }: Props) {
  const [confirmed, confirm] = useState(false)
  const { issue, id, revision, base, actions, check, patch, state } = attempt
  if (scope.role !== 'reviewer' || !setup.publish || attempt.mode !== 'repair' ||
    !attempt.consent || attempt.consent.policy !== setup.policy || attempt.blocksNewRepair === false ||
    (attempt.consent.reference && !matchesReference(setup.reference, attempt.consent.reference)) ||
    !patch || !check?.baselineId || check.functional !== 'passed' || check.visual !== 'passed' || check.failures) return null
  const publish = state === 'approved' && actions.includes('publish')
  if (!publish && !(state === 'review' && actions.includes('approve'))) return null
  return <div className="repair-stack repair-box">
    <h3>{publish ? 'Publish a draft' : 'Reviewer decision'}</h3>
    <p>{attempt.repository} · {attempt.branch}<br/><code>{base}</code></p>
    <p>{publish
      ? 'GitHub will receive a new branch and draft pull request. This may trigger CI. It does not merge or resolve the issue.'
      : 'Approval applies only to this patch and retest. Publishing requires a separate action in this session.'}</p>
    <label className="repair-confirm">
      <input type="checkbox" checked={confirmed} onChange={event => confirm(event.target.checked)}/>
      {publish ? 'I authorize this GitHub draft and possible CI runs.' : 'I reviewed the exact patch and retest evidence.'}
    </label>
    <button className="action primary" disabled={disabled || !confirmed} onClick={() => submit({
      requestId: crypto.randomUUID(), issue, id, revision, base, action: publish ? 'publish' : 'approve',
      patch: patch.digest, evidence: check.digest,
    })}>{publish ? 'Publish draft PR' : 'Approve for draft PR'}</button>
  </div>
}

function blockedReason(check: RepairCheck) {
  if (check.functional === 'failed' || check.failures) return 'The retest failed. Review the failing steps below.'
  if (check.functional === 'incomplete') return 'The retest did not verify all required checks.'
  if (check.visual === 'changed') return 'The tests passed, but the result differs from the approved baseline.'
  if (!check.baselineId) return 'No approved baseline was available for this environment.'
  if (check.visual === 'incomplete') return 'The tests passed, but visual evidence is incomplete.'
}

export function TeamRepairReview(props: Props & { testAttempt?: number }) {
  const { attempt, setup, scope, disabled, submit } = props
  const { id, mode, issue, revision, actions, state, events, patch, check, usage, draft, approval } = attempt
  const evidence = useRepairRun(scope, check?.runId, id)
  const approved = useRepairRun(scope, check?.baselineId ?? undefined)
  const history = events.slice().reverse()
  const editable = scope.role !== 'viewer'
  const reason = state === 'blocked' && check ? blockedReason(check) : undefined
  function act(action: 'cancel' | 'recover') {
    submit({ requestId: crypto.randomUUID(), issue, id, revision, action })
  }
  return <div className="repair-stack">
    <div role="status">
      <h3>{mode === 'retest' && state === 'review' ? 'Manual retest passed' : status[state]}</h3>
      <p>{reason ?? history[0]?.message}</p>
    </div>
    {check && <CheckStatus check={check}/>}
    {editable && actions.includes('recover') && <button className="action" disabled={disabled}
      onClick={() => act('recover')}>Check existing job without resubmitting</button>}
    <div>
      <p>Failed step {attempt.step + 1}{props.testAttempt !== undefined && ` · Test attempt ${props.testAttempt + 1}`}</p>
      <p className="muted">{attempt.repository} · {attempt.branch} · <code>{attempt.base.slice(0, 8)}</code></p>
    </div>
    <details>
      <summary>Activity and source details</summary>
      <div className="repair-stack">
        <p>{mode === 'repair' ? 'Eve repair' : 'Manual retest'} requested by @{attempt.owner} · <code>{id}</code></p>
        <p>Original run · <code>{attempt.run}</code></p>
        <p>Base commit · <code>{attempt.base}</code></p>
        {check && <p>Retest run · <code>{check.runId}</code></p>}
        {check?.baselineId && <p>Approved baseline at verification · <code>{check.baselineId}</code></p>}
        {attempt.consent && <ConsentSummary consent={attempt.consent}/>}
        {attempt.previous && <p>Revision of · <code>{attempt.previous}</code></p>}
        {usage && <p>Tokens used · {usage.inputTokens} input / {usage.outputTokens} output</p>}
        {attempt.tree && <p>Source tree · <code>{attempt.tree}</code></p>}
        {patch && <p>Patch · <code>{patch.digest}</code></p>}
        {check && <p>Evidence · <code>{check.digest}</code></p>}
        {history.map(({ at, by, message }, i) => <div key={i}>
          <p className="muted">{new Date(at).toLocaleString()} · {by}</p>
          <p>{message}</p>
        </div>)}
      </div>
    </details>
    {draft && <a className="action" href={draft} target="_blank" rel="noreferrer">View draft PR <ExternalLink size={16}/></a>}
    {approval && <p>{state === 'approved' ? 'Approved' : 'Previously approved'} by @{approval.by} · {new Date(approval.at).toLocaleString()}</p>}
    {state === 'approved' && !actions.includes('publish') && <p>Only the approving reviewer’s active session can publish.</p>}
    {mode === 'repair' && !setup.publish && <p className="muted">Draft publication is disabled. You can download any available patch.</p>}
    {editable && mode === 'repair' && setup.enabled && attempt.blocksNewRepair === false &&
      <p className="repair-warning">This result belongs to an earlier reference or setup. A new proposal requires fresh consent and review.</p>}
    {patch && <div className="repair-stack">
      <div className="row">
        <h3>Proposed patch</h3>
        <a className="action" href={`/api/p/${scope.project}/repairs/${id}/patch`} download><Download size={16}/>Download patch</a>
      </div>
      <pre className="repair-diff" tabIndex={0} aria-label="Exact unified diff">{patch.diff.split('\n').map((line, i, lines) =>
        <span key={i} data-mark={line[0]}>{line}{i < lines.length - 1 && '\n'}</span>)}</pre>
    </div>}
    {approved.failed && <div role="alert" className="row">
      Recorded baseline unavailable. <button className="action" onClick={approved.reload}>Retry baseline</button>
    </div>}
    {check && (evidence.failed
      ? <div role="alert" className="row">
        Retest evidence unavailable. <button className="action" onClick={evidence.reload}>Retry</button>
      </div> : !evidence.run || (check.baselineId && !approved.run && !approved.failed)
        ? <p role="status">Loading verification evidence…</p>
        : <TeamRepairEvidence key={check.digest} run={evidence.run} baseline={approved.run} attempt={id}/>)}
    {evidence.run && approved.run && <RepairDecision key={revision} {...props}/>}
    {editable && actions.includes('revise') && <Revision key={setup.policy} attempt={attempt} setup={setup} scope={scope}
      disabled={disabled} submit={submit}/>}
    {editable && actions.includes('cancel') && <details>
      <summary>Cancel attempt</summary>
      <div className="repair-stack">
        <p>Stop this attempt and revoke its approval. Already dispatched work may still incur charges.</p>
        <button className="action" disabled={disabled} onClick={() => act('cancel')}>Confirm cancellation</button>
      </div>
    </details>}
  </div>
}
