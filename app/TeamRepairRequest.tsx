import { useMemo, useState } from 'react'
import type { RepairAttempt, RepairConsent, RepairRequest, RepairResponse, RepairSetup } from '../shared/repair'
import type { TeamCard } from '../shared/team-board'
import type { TeamScope } from '../src/Workspace'
import { review } from '../src/review'
import { ConsentSummary, matchesReference, Operation, usePreview } from './TeamRepairConsent'
import { active, useRepairRun } from './TeamRepairData'

export function Disclosures({ setup, consent }: { setup: RepairSetup; consent?: RepairConsent }) {
  const { limits } = setup
  const manual = !consent
  return <div className="repair-stack repair-box">
    <h3>What you authorize</h3>
    <p>Read from GitHub: <strong>{setup.repository} · {setup.branch}</strong></p>
    {manual ? <p>No model request or code change.</p> : <>
      <p><strong>Eve via Vercel AI Gateway</strong> · {setup.model}</p>
      <p>Files sent for editing: <code>{setup.editable?.join(', ')}</code></p>
      <ConsentSummary consent={consent}/>
      <p className="muted">No raw logs, comments, screenshots or credentials sent to the model.</p>
    </>}
    <p><strong>Vercel Sandbox</strong> · Independently test {manual ? 'the selected revision' : 'the proposed patch'} with these files:
      {' '}<code>{setup.files?.join(', ')}</code></p>
    <p>Tests: {setup.tests?.join(', ')}</p>
    {limits && <p className="muted">Provider charges may apply. Project limit: {limits.jobsPerDay} jobs per 24 hours · {limits.seconds}s timeout
      {!manual && ` · ${limits.inputTokens} input / ${limits.outputTokens} output tokens per request`}.</p>}
    <p>No push or publication. This does not resolve the issue or change its baseline.</p>
  </div>
}

type Props = {
  scope: TeamScope
  card: TeamCard
  data: RepairResponse
  initialFailure?: string
  disabled: boolean
  submit: (command: RepairRequest) => void
}

const pinned = /^[a-f0-9]{40}$/

export function blockingRepair(attempts: RepairAttempt[], run: string, step: number, base: string) {
  return attempts.find(item => item.mode === 'repair' && item.run === run && item.step === step && item.base === base &&
    (item.blocksNewRepair !== false || item.state === 'unknown' || item.state === 'published' || active(item)))
}

function previewKey(setup: RepairSetup) {
  return `${setup.policy}:${setup.reference?.runId}:${setup.reference?.version}`
}

type EveProps = Pick<Props, 'scope' | 'disabled' | 'submit'> & {
  setup: RepairSetup; issue: string; run: string; step: number; base: string; previous?: RepairAttempt
  test: { testId?: string; targetId?: string }
}

function EveRequest({ scope, setup, issue, run, step, base, previous, disabled, submit, test }: EveProps) {
  const { preview, reload } = usePreview(scope, { issue, run, step, previous: previous?.id }, setup)
  const candidate = preview?.consent
  const consent = candidate && candidate.testId === test.testId && candidate.targetId === test.targetId &&
    (!previous || candidate.operation === previous.consent?.operation) ? candidate : undefined
  function request() {
    if (!consent || disabled || consent.policy !== setup.policy || !matchesReference(setup.reference, consent.reference)) return
    const binding = { issue, requestId: crypto.randomUUID(), policy: consent.policy, consent: consent.digest }
    submit(previous
      ? { ...binding, action: 'revise', id: previous.id, revision: previous.revision }
      : { ...binding, action: 'repair', run, step, base })
  }
  return <>
    {!preview ? <p role="status">Checking approved context…</p> : consent
      ? <Disclosures setup={setup} consent={consent}/>
      : <div className="repair-stack repair-box">
        <p role="alert" className="repair-warning">{preview.problem ?? 'Test mapping changed. Refresh repairs to review it again.'}</p>
        {test.testId && <p>{test.testId} · {test.targetId}</p>}
        {preview.operation && <Operation value={preview.operation}/>}
        <p>Manual retest does not require Eve.</p>
        <button className="action" onClick={reload}>Retry context</button>
      </div>}
    <button className={`action${previous ? '' : ' primary'}`} disabled={disabled || !consent} onClick={request}>
      {previous ? 'Request new Eve attempt' : 'Request Eve repair'}
    </button>
  </>
}

export function TeamRepairRequest({ scope, card, data, initialFailure, disabled, submit }: Props) {
  const { setup, attempts } = data
  const occurrences = card.issue!.occurrences.filter(item => item.step !== undefined)
  const key = (item: typeof occurrences[number]) => `${item.run}:${item.step}`
  const [selected, select] = useState(() => initialFailure ?? (occurrences[0] && key(occurrences[0])))
  const occurrence = occurrences.find(item => key(item) === selected)
  const { run, failed, reload } = useRepairRun(scope, occurrence?.run)
  const step = occurrence?.step
  const entry = useMemo(() => run && step !== undefined ? review(run)[step] : undefined, [run, step])
  const [manual, setManual] = useState(false)
  const [sha, setSha] = useState('')
  const base = manual ? sha : run?.commit ?? ''
  const existing = !manual && run && step !== undefined ? blockingRepair(attempts, run.id, step, base) : undefined
  const wrongBranch = !manual && !!run?.branch && run.branch !== setup.branch
  const ready = !!entry?.failure && pinned.test(base) && !wrongBranch && !existing
  if (!occurrences.length) return <p>No exact failure step recorded. Import a run with step evidence to request a repair.</p>
  return <div className="repair-stack">
    <label>Failure occurrence
      <select value={selected} onChange={event => { select(event.target.value); setSha('') }}>
        {!occurrence && <option value={selected}>Choose a recorded failure</option>}
        {occurrences.map(item => <option value={key(item)} key={key(item)}>
          Step {item.step! + 1}{item.attempt !== undefined && ` · Attempt ${item.attempt + 1}`} · {new Date(item.startedAt).toLocaleString()}
        </option>)}
      </select>
    </label>
    {failed ? <div role="alert" className="row">Failure unavailable. <button className="action" onClick={reload}>Retry</button></div>
      : !run ? <p role="status">{occurrence ? 'Loading failure…' : 'Select a failure to continue.'}</p>
      : !entry?.failure ? <p role="alert">No failure at the recorded step. Choose another occurrence.</p> : <>
        <div>
          <p className="muted">{entry.flow} · Step {step! + 1}</p>
          <h3>{entry.title}</h3>
        </div>
        <p className="message bad">{entry.failure}</p>
        <div>
          <p>Recorded source · {run.branch ?? 'No branch'}<br/><code>{run.commit ?? 'No commit recorded'}</code></p>
          <details><summary>Original run ID</summary><code>{run.id}</code></details>
        </div>
        <div className="row" role="group" aria-label="Request type">
          <button className="action" aria-pressed={!manual} onClick={() => setManual(false)}>Eve repair</button>
          <button className="action" aria-pressed={manual} onClick={() => setManual(true)}>Manual retest</button>
        </div>
        {manual ? <label>GitHub commit to test (full 40-character SHA)
          <input value={sha} spellCheck={false} autoCapitalize="none" autoComplete="off" placeholder="Commit SHA"
            aria-invalid={!!sha && !pinned.test(sha)} onChange={event => setSha(event.target.value.trim().toLowerCase())}/>
          {sha && !pinned.test(sha) && <span className="repair-warning">Enter all 40 hexadecimal characters.</span>}
        </label> : existing
          ? <p className="repair-warning">Already requested. Open the saved attempt to review it
            {existing.actions.includes('revise') && ' or request a revision'}.</p>
          : (wrongBranch || !pinned.test(base)) && <p className="repair-warning">
            Eve requires the full commit on {setup.branch}. Choose another occurrence or retest a pinned revision manually.
          </p>}
        {manual ? <>
          <Disclosures setup={setup}/>
          <button className="action primary" disabled={disabled || !ready || !setup.policy}
            onClick={() => submit({
              requestId: crypto.randomUUID(), issue: card.id, action: 'retest',
              run: run.id, step: step!, base, policy: setup.policy!,
            })}>Run manual retest</button>
        </> : !existing && <EveRequest key={`${selected}:${previewKey(setup)}`} scope={scope} setup={setup} issue={card.id}
          test={run.flows[entry.flowIndex]}
          run={run.id} step={step!} base={base} disabled={disabled || !ready} submit={submit}/>}
      </>}
  </div>
}

export function Revision({ attempt, setup, submit, disabled, scope }: Pick<Props, 'scope' | 'disabled' | 'submit'> & {
  attempt: RepairAttempt; setup: RepairSetup
}) {
  const [open, setOpen] = useState(false)
  if (!attempt.actions.includes('revise') || !attempt.consent || attempt.consent.policy !== setup.policy ||
    attempt.blocksNewRepair === false || attempt.state === 'stale') return null
  return <details onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Request revision</summary>
    {open && <div className="repair-stack">
      <p>Start a new Eve attempt for this failure at <code>{attempt.base}</code>. The previous attempt stays in history but cannot be published.</p>
      <EveRequest key={`${attempt.id}:${attempt.revision}:${previewKey(setup)}`} scope={scope} setup={setup}
        issue={attempt.issue} run={attempt.run} step={attempt.step} base={attempt.base} previous={attempt}
        test={attempt.consent} disabled={disabled} submit={submit}/>
    </div>}
  </details>
}
