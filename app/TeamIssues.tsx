'use client'

import {
  createContext, useCallback, useContext, useEffect, useRef, useState,
  type FormEvent, type ReactNode,
} from 'react'
import { ArrowUpRight, Bug, CheckCircle, Plus, RefreshCw, UserRound } from 'lucide-react'
import type { Issue } from '../shared/board'
import type { TeamBoardData, TeamBoardResponse, TeamCard, TeamOccurrence } from '../shared/team-board'
import { Assignment, BoardLanes, CardFields, cardLink } from '../src/Board'
import { PhoneBack, usePhone } from '../src/Phone'
import {
  useWorkspace, type TeamBoardProps, type TeamIssueActionProps, type TeamIssuesProviderProps, type TeamScope,
} from '../src/Workspace'

export async function readBoard(scope: TeamScope, signal: AbortSignal, revision?: string) {
  const path = revision ? `/board?revision=${encodeURIComponent(revision)}` : '/board'
  const response = await scope.request(path, { cache: 'no-store', signal })
  if (response.status === 401 || response.status === 403) return 'denied'
  if (!response.ok) throw new Error('Board unavailable')
  const next: TeamBoardResponse = await response.json()
  if ('unchanged' in next) {
    if (!revision || next.unchanged !== true || next.revision !== revision) throw new Error('Board revision mismatch')
    return
  }
  if (!next.revision || typeof next.revision !== 'string' || !Array.isArray(next.cards) || !Array.isArray(next.members))
    throw new Error('Board unavailable')
  return next
}

function useProjectBoard(scope: TeamScope) {
  const [data, setData] = useState<TeamBoardData>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const reading = useRef<AbortController | null>(null)
  const revision = useRef<string | undefined>(undefined)
  const saving = useRef(false)
  const history = useWorkspace()!.history
  const current = history.data?.runs[0]?.id
  const delivery = history.summaries.find(item => item.id === current)?.delivery
  const onBoard = history.route.split('?')[0] === '#board'
  const wasOnBoard = useRef(false)
  // A fresh detail can arrive before the Board response that includes its automatic issue.
  const snapshot = current && JSON.stringify([current, delivery, history.latestId])
  const [checked, setChecked] = useState<string>()

  const denied = useCallback(() => {
    revision.current = undefined
    setChecked(undefined)
    setData(undefined)
    setError('Board access is no longer available.')
  }, [])

  const refresh = useCallback(async () => {
    if (saving.current || reading.current) return
    const controller = new AbortController()
    reading.current = controller
    try {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)])
      const next = await readBoard(scope, signal, revision.current)
      if (controller.signal.aborted) return
      if (next === 'denied') return denied()
      if (next) {
        revision.current = next.revision
        setData(next)
      }
      setChecked(snapshot)
      setError('')
    } catch {
      if (!controller.signal.aborted) setError('Board unavailable. Refresh to check the latest status.')
    } finally {
      if (reading.current === controller) reading.current = null
    }
  }, [scope, denied, snapshot])

  useEffect(() => {
    const check = () => {
      if (!document.hidden) void refresh()
    }
    const timer = window.setInterval(() => {
      if (location.hash.split('?')[0] === '#board') check()
    }, 15_000)
    window.addEventListener('focus', check)
    document.addEventListener('visibilitychange', check)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', check)
      document.removeEventListener('visibilitychange', check)
      reading.current?.abort()
      reading.current = null
    }
  }, [refresh])

  useEffect(() => {
    const entered = onBoard && !wasOnBoard.current
    wasOnBoard.current = onBoard
    if (busy) return
    if ((snapshot && checked !== snapshot) || (onBoard && !history.loading && (entered || !data))) void refresh()
  }, [refresh, snapshot, checked, onBoard, history.loading, data, busy])

  async function write(command: object) {
    if (saving.current || scope.role === 'viewer') return
    saving.current = true
    reading.current?.abort()
    reading.current = null
    setBusy(true)
    let conflict = false
    try {
      const response = await scope.request('/board', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(command),
      })
      if (!response.ok) {
        if (response.status === 401 || response.status === 403) return denied()
        conflict = response.status === 409
        const body = await response.json().catch(() => null)
        throw new Error(conflict ? 'Card changed. Review the latest evidence and ownership before continuing.' :
          body?.error || 'Could not save the card. Refresh and try again.')
      }
      const { card }: { card: TeamCard } = await response.json()
      setData(previous => previous && { ...previous, cards: [card, ...previous.cards.filter(c => c.id !== card.id)] })
      setError('')
      return card
    } finally {
      saving.current = false
      setBusy(false)
      if (conflict) await refresh()
    }
  }
  return { data, scope, busy, error, refresh, write, checking: checked !== snapshot }
}

const BoardContext = createContext<ReturnType<typeof useProjectBoard> | null>(null)

function ProjectBoard({ scope, children }: TeamIssuesProviderProps) {
  const board = useProjectBoard(scope)
  return <BoardContext.Provider value={board}>{children}</BoardContext.Provider>
}

export function TeamIssuesProvider({ scope, children }: TeamIssuesProviderProps) {
  return <ProjectBoard key={scope.project} scope={scope}>{children}</ProjectBoard>
}

function linkedStep(project: string, url?: string) {
  if (!url?.startsWith(`/p/${project}#`)) return
  const hash = url.slice(url.indexOf('#'))
  if (!/^#(runs|issues)\?/.test(hash)) return
  const params = new URLSearchParams(hash.split('?')[1])
  return { run: params.get('run'), step: params.get('step') }
}

export function issueForStep(board: TeamBoardData, project: string, run: string, step: number, attempt?: number) {
  const matches = (item?: TeamOccurrence) => item?.run === run && (item.step === step || item.aliases?.includes(step)) &&
    (attempt === undefined || item.attempt === attempt)
  return board.cards.find(({ issue }) => issue && (
    issue.occurrences.some(matches) || matches(issue.candidate) || matches(issue.verified)
  )) ?? board.cards.find(card => {
    if (card.issue || card.kind !== 'Bug') return false
    const link = linkedStep(project, card.url)
    return link?.run === run && link.step === String(step)
  })
}

export function TeamIssueAction({ run, index, attempt, draft }: TeamIssueActionProps) {
  const { data, scope, refresh, error, busy, checking } = useContext(BoardContext)!
  const { summaries } = useWorkspace()!.history
  const pending = summaries.find(item => item.id === run.id)?.delivery === 'pending'
  const match = data && issueForStep(data, scope.project, run.id, index, attempt)
  if (match) return <button className="action primary" onClick={() => { location.hash = cardLink(match.id) }}
    title={`${match.status} · ${match.assignee ? `@${match.assignee}` : 'Unassigned'}`}>
    <Bug size={15}/>Open issue
  </button>
  if (error) return <button className="action" onClick={() => void refresh()} title={error}>Retry Board</button>
  if (scope.role === 'viewer') return null
  if (!data || checking || pending) return <button className="action" disabled>{pending ? 'Filing pending' : 'Checking Board…'}</button>
  return <button className="action primary" onClick={draft} disabled={busy}><Bug size={15}/>Draft bug</button>
}

function when(iso: string) {
  return `${new Date(iso).toISOString().slice(0, 19).replace('T', ' ')} UTC`
}

function Evidence({ item, children }: { item: TeamOccurrence; children: ReactNode }) {
  return <a href={item.url} className="team-evidence">
    <strong>{children} <ArrowUpRight size={14}/></strong>
    <span>{when(item.startedAt)}{item.attempt !== undefined && ` · Attempt ${item.attempt + 1}`}
      {item.step !== undefined && ` · Step ${item.step + 1}`}</span>
    <code>{item.run}</code>
  </a>
}

function IssueEvidence({ card, editable, verify }: {
  card: TeamCard; editable: boolean; verify: () => void
}) {
  const { issue } = card
  const [confirm, setConfirm] = useState(false)
  if (!issue) return null
  const { candidate, occurrences, verified, recurred, reliable } = issue
  return <div className="team-history">
    <strong className={recurred ? 'team-recurred' : ''}>
      {recurred && 'Recurred · '}{occurrences.length} {occurrences.length === 1 ? 'occurrence' : 'occurrences'}
    </strong>
    <Evidence item={occurrences[0]}>Latest failure</Evidence>
    {occurrences.length > 1 && <details>
      <summary>Earlier failures ({occurrences.length - 1})</summary>
      {occurrences.slice(1).map(item => <Evidence key={item.url} item={item}>Open evidence</Evidence>)}
    </details>}
    {verified && <div className="team-pass">
      <strong>{card.status === 'Done' ? 'Verified' : 'Previously verified'} by @{verified.by}</strong>
      <p>{when(verified.at)}</p>
      <Evidence item={verified}>Verified pass</Evidence>
    </div>}
    {!reliable ? <p>Step identity is ambiguous. This failure stays separate and cannot be verified against another run.</p> :
      candidate ? <div className="team-pass">
        <Evidence item={candidate}>Later matching pass</Evidence>
        {editable && (confirm ? <>
          <p>Confirm this exact step passed and mark the issue Done? This does not approve a baseline.</p>
          <div className="row">
            <button className="action primary" onClick={verify}>Confirm fix</button>
            <button className="action" onClick={() => setConfirm(false)}>Cancel</button>
          </div>
        </> : <button className="action primary" onClick={() => setConfirm(true)}>
          <CheckCircle size={15}/>Verify fix
        </button>)}
      </div> : card.status !== 'Done' && <p>Waiting for a later matching pass. A skipped step or retry is not proof of a fix.</p>}
  </div>
}

function CardEditor({ original, draft, onClose }: {
  original?: TeamCard; draft?: Issue | null; onClose: (saved?: TeamCard, cancel?: boolean) => void
}) {
  const { data, busy, error, scope, write } = useContext(BoardContext)!
  const [message, setMessage] = useState('')
  const form = useRef<HTMLFormElement>(null)
  const latest = original && data?.cards.find(item => item.id === original.id)
  const stale = original && latest?.revision !== original.revision
  const link = linkedStep(scope.project, draft?.url)
  const duplicate = data && link?.run && link.step !== null && issueForStep(data, scope.project, link.run, Number(link.step))

  useEffect(() => {
    form.current?.focus()
  }, [])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || stale || duplicate || error) return
    const fields = Object.fromEntries(new FormData(event.currentTarget))
    setMessage('')
    try {
      const saved = await write({ ...fields, id: original?.id, revision: original?.revision })
      if (saved) onClose(saved)
    } catch (e) {
      setMessage((e as Error).message)
    }
  }

  return <form className="flow-create" ref={form} tabIndex={-1} onSubmit={submit}>
    <h2>{original ? `Edit ${original.title}` : draft ? 'Draft bug' : 'New card'}</h2>
    {original ? <label>Description<textarea name="description" maxLength={3000} rows={3}
      defaultValue={original.description}/></label> :
      <CardFields draft={draft} placeholder={`/p/${scope.project}#runs?run=…`}/>}
    <Assignment members={data!.members} card={original} membersOnly requirePass={!!original?.issue}/>
    {original?.issue && <p>Use Verify fix on the card to mark this issue Done.</p>}
    {!original && <p>Bugs need a link or description. Keep credentials and signed URLs out of Board.</p>}
    {duplicate && <p role="alert">This step already has a bug. <a href={cardLink(duplicate.id)}
      onClick={() => onClose()}>Open issue</a></p>}
    {stale && <p className="flow-error" role="alert">Your draft was kept. The card changed.
      {latest && <> Latest: {latest.status} · {latest.assignee || 'Unassigned'}. {latest.description}</>}
      {' '}Copy your changes before canceling and reopening the latest version.</p>}
    {message && !stale && <p className="flow-error" role="alert">{message}</p>}
    <div className="row">
      <button className="action primary" disabled={busy || !!stale || !!duplicate || !!error}>{original ? 'Save' : 'Create card'}</button>
      <button className="action" type="button" disabled={busy} onClick={() => onClose(undefined, true)}>Cancel</button>
    </div>
  </form>
}

export function TeamBoard({ issue, returnTo, renderRepair }: TeamBoardProps & {
  renderRepair?: (card: TeamCard, scope: TeamScope) => ReactNode
}) {
  const phone = usePhone()
  const { scope, data, error, refresh, write, busy } = useContext(BoardContext)!
  const selected = new URLSearchParams(useWorkspace()!.history.route.split('?')[1]).get('card')
  const priorSelection = useRef(selected)
  const [draft, setDraft] = useState<Issue | null | undefined>(issue)
  const [editing, setEditing] = useState<TeamCard>()
  const [notice, setNotice] = useState('')
  const [failure, setFailure] = useState('')
  const target = useRef<HTMLElement>(null)
  const selectedLane = data?.cards.find(card => card.id === selected)?.status
  const canEdit = scope.role !== 'viewer'
  const editingCard = canEdit && (draft !== undefined || !!editing)

  useEffect(() => {
    if (phone && selected !== priorSelection.current) setEditing(undefined)
    priorSelection.current = selected
    if (selectedLane && !editingCard) {
      target.current?.focus({ preventScroll: true })
      if (!phone) target.current?.scrollIntoView({ block: 'nearest' })
    }
  }, [selectedLane, selected, editingCard, phone])

  function finish(card?: TeamCard, cancel = false) {
    if (cancel && draft && returnTo) location.hash = returnTo
    setDraft(undefined)
    setEditing(undefined)
    if (card) {
      setNotice(`Saved ${card.kind.toLowerCase()} · ${card.status}`)
      location.hash = cardLink(card.id)
    }
  }

  async function verify(card: TeamCard) {
    const candidate = card.issue?.candidate
    if (!candidate || !canEdit || busy) return
    setNotice('')
    setFailure('')
    try {
      const saved = await write({ action: 'verify', id: card.id, revision: card.revision, run: candidate.run })
      if (saved) finish(saved)
    } catch (e) {
      setFailure((e as Error).message)
    }
  }

  return <section className="flow-board team-board" aria-label="Team board">
    <div className="section flow-head">
      {phone && selected ? <PhoneBack href="#board">Back to board</PhoneBack> : <div>
        <h1>Team board</h1>
        <p className="flow-source">{scope.project} · {data?.cards.length ?? '…'} cards{!canEdit && ' · Read only'}</p>
      </div>}
      <div className="row">
        <button className="action" disabled={busy} onClick={() => void refresh()}><RefreshCw size={15}/>Refresh</button>
        {canEdit && (!phone || (!selected && !editingCard)) && <button className="action primary" disabled={!data || busy || !!error || editingCard}
          onClick={() => setDraft(null)}><Plus size={16}/>New card</button>}
      </div>
    </div>
    {error && <p role="alert" className="flow-error">{error} {data && 'Showing last known values.'}</p>}
    {failure && <p role="alert" className="flow-error">{failure}</p>}
    {data && selected && !selectedLane && <p className="flow-error" role="alert">Linked card not found on this board.</p>}
    <p role="status">{busy ? 'Saving…' : !data && !error ? 'Loading board…' : notice}</p>
    {data && editingCard && <CardEditor original={editing} draft={draft} onClose={finish}/>}
    {data && (!phone || draft === undefined) && <BoardLanes cards={data.cards} selected={selected}>
      {card => {
        const assignment = <footer>
          <span><UserRound size={14}/>{card.assignee ? `@${card.assignee}` : 'Unassigned'}</span>
          {canEdit && <button className="action" disabled={busy || editingCard || !!error}
            aria-label={`Edit ${card.title}`} onClick={() => setEditing(card)}>Edit</button>}
        </footer>
        return <article key={card.id} ref={selected === card.id ? target : undefined}
          tabIndex={-1} aria-current={selected === card.id || undefined}>
          <div className="flow-type" data-kind={card.kind}>
            {card.kind === 'Bug' ? <Bug size={15}/> : <CheckCircle size={15}/>}
            {card.kind} <a href={cardLink(card.id)}>#{card.id.slice(0, 8)}</a>
          </div>
          <h4>{card.title}</h4>
          {!phone && assignment}
          {card.description && <p>{card.description}</p>}
          {card.issue ? <IssueEvidence key={card.revision} card={card}
            editable={canEdit && !busy && !editingCard && !error} verify={() => void verify(card)}/> :
            card.url && (card.url.startsWith(`/p/${scope.project}#`) ?
              <a href={card.url}>Open evidence <ArrowUpRight size={14}/></a> :
              <a href={card.url} rel="noreferrer" target="_blank">Open link <ArrowUpRight size={14}/></a>)}
          {card.issue && renderRepair?.(card, scope)}
          {phone && assignment}
        </article>
      }}
    </BoardLanes>}
  </section>
}
