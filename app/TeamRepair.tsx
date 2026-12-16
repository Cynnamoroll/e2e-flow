import { RefreshCw, Wrench, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { RepairRequest, RepairSetup } from '../shared/repair'
import type { TeamCard } from '../shared/team-board'
import type { TeamScope } from '../src/Workspace'
import { active, useRepairs } from './TeamRepairData'
import { TeamRepairRequest } from './TeamRepairRequest'
import { status, TeamRepairReview } from './TeamRepairReview'

type Props = { card: TeamCard; scope: TeamScope }

function Setup({ setup }: { setup: RepairSetup }) {
  return <details open={!setup.enabled}>
    <summary>{setup.enabled ? 'Repair setup · Configured' : 'Repair setup required'}</summary>
    <div className="repair-stack">
      {setup.problem && <p className="repair-warning">{setup.problem}</p>}
      {setup.enabled ? <>
        <p>GitHub · {setup.repository} · {setup.branch}</p>
        <p>Eve via Vercel AI Gateway · {setup.model}</p>
        <p>Vercel Sandbox · {setup.tests?.join(', ')}</p>
        <p>Draft publication · {setup.publish ? 'Reviewer approval required' : 'Disabled'}</p>
      </> : <>
        <p>Ask your operator to connect a GitHub repository and branch, permitted files, Eve with Vercel AI Gateway,
          Sandbox tests and spending limits for this project.</p>
        <p className="muted">Keep provider credentials on the server. Normal issue tracking and run review work without repairs.</p>
      </>}
    </div>
  </details>
}

function Panel({ scope, card, close }: Props & { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const [initialFailure, setInitialFailure] = useState<string>()
  const { data, selected, select, busy, error, uncertain, refresh } = useRepairs(scope, card.id)
  const canStart = scope.role !== 'viewer' && data?.setup.enabled
  const attempt = data?.attempts.find(item => item.id === selected)
  const disabled = busy || !!error || !!uncertain

  useEffect(() => {
    const node = dialog.current!
    node.showModal()
    return () => node.close()
  }, [])

  function submit(command: RepairRequest) {
    void refresh(command)
    heading.current?.focus()
  }

  function choose(value: string) {
    setInitialFailure(value === 'new' && attempt?.mode === 'repair' && attempt.blocksNewRepair === false
      ? `${attempt.run}:${attempt.step}` : undefined)
    select(value)
  }

  return <dialog className="team-repair" aria-label={`Repairs for ${card.title}`} ref={dialog}
    onCancel={event => { event.preventDefault(); close() }}>
    <div className="repair-toolbar">
      <strong>Repairs</strong>
      <button className="action" disabled={busy} onClick={() => void refresh()} aria-label="Refresh repairs"><RefreshCw size={17}/></button>
      <button className="action" onClick={close} aria-label="Close repairs"><X size={20}/></button>
    </div>
    <div className="repair-body repair-stack">
      <div>
        <p className="muted">{scope.project} · {scope.role === 'viewer' ? 'Read only' : scope.role}</p>
        <h2 ref={heading} tabIndex={-1}>{card.title}</h2>
      </div>
      {busy && <p role="status">Sending request…</p>}
      {error && <div className="bad message" role="alert">
        {error} {data && 'Showing last known details.'}
        <button className="action" disabled={busy} onClick={() => void refresh()}>Refresh and review</button>
      </div>}
      {uncertain && <div className="repair-stack repair-box" role="alert">
        <strong>Could not confirm “{uncertain.action}”.</strong>
        <p>Refresh to inspect saved attempts. Resending the same request ID checks for a previous result or completes the original action.</p>
        <button className="action" disabled={busy} onClick={() => submit(uncertain)}>Resend same request</button>
      </div>}
      {!data && !error && <p role="status">Loading repairs…</p>}
      {data && <>
        <Setup setup={data.setup}/>
        {data.attempts.length > 0 ? <select aria-label="Repair attempt" value={selected} disabled={busy}
          onChange={event => choose(event.target.value)}>
          {data.attempts.map((item, index) => <option value={item.id} key={item.id}>
            #{data.attempts.length - index} · {item.mode === 'repair' ? 'Eve' : 'Retest'} · {status[item.state]} · @{item.owner}
          </option>)}
          {canStart && <option value="new">New request</option>}
        </select> : !canStart && <p>No saved attempts for this issue.</p>}
        {attempt && <TeamRepairReview key={attempt.id} scope={scope} setup={data.setup} attempt={attempt}
          testAttempt={card.issue?.occurrences.find(item => item.run === attempt.run && item.step === attempt.step)?.attempt}
          disabled={disabled} submit={submit}/>}
        {canStart && (selected === 'new'
          ? <TeamRepairRequest key={data.setup.policy} scope={scope} card={card} data={data} initialFailure={initialFailure}
            disabled={disabled || data.attempts.some(active)} submit={submit}/>
          : <button className="action" disabled={disabled || data.attempts.some(active)}
            onClick={() => { choose('new'); heading.current?.focus() }}>New repair or manual retest</button>)}
      </>}
    </div>
  </dialog>
}

export function TeamRepair(props: Props) {
  const [open, setOpen] = useState(false)
  const launcher = useRef<HTMLButtonElement>(null)
  function close() {
    setOpen(false)
    requestAnimationFrame(() => launcher.current?.focus({ preventScroll: true }))
  }
  if (!props.card.issue) return null
  return <>
    <button className="action" aria-haspopup="dialog" ref={launcher} onClick={() => setOpen(true)}><Wrench size={15}/>Repairs</button>
    {open && createPortal(<Panel {...props} close={close}/>, document.body)}
  </>
}
