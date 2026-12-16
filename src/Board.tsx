import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { ArrowRight, ArrowUpRight, Bug, ChevronRight, CircleCheck, Plus, RefreshCw, UserRound } from 'lucide-react'
import { channel, handle, states, type BoardData, type Card, type Issue } from '../shared/board'
import { PhoneBack, usePhone } from './Phone'

async function request<T>(body?: object, signal?: AbortSignal): Promise<T> {
  const response = await fetch('/api/board', body ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  } : { cache: 'no-store', signal })
  const data = await response.json().catch(() => null)
  if (!response.ok || !data) throw new Error(data?.error || 'Unable to reach Board. Refresh to retry.')
  return data
}

function FactoryOptIn() {
  const hint = useId()
  return <div className="flow-opt-in">
    <label><input type="checkbox" name="factoryOptIn" aria-describedby={hint} />Sync with Factory</label>
    <small id={hint}>Share the title, task references, status and assignment. The orchestrator can claim this card on its next active turn.</small>
  </div>
}

const factoryState = {
  pending: 'Pending sync',
  claimed: 'Claimed · pending verification',
  synced: 'Synced',
  conflict: 'Conflict · review both tasks',
}

function FactoryStatus({ card }: { card: Card }) {
  const link = card.factory
  if (!link) return null
  return <div className="flow-factory" data-state={link.state}>
    <strong>Factory · {factoryState[link.state]}</strong>
    {link.taskId && <code>{link.taskId}</code>}
    {link.workstreamId && <span>Orchestrator · <code>{link.workstreamId}</code></span>}
  </div>
}

function selectedCard() {
  return new URLSearchParams(location.hash.split('?')[1]).get('card')
}

export function cardLink(id: string) {
  return `#board?card=${encodeURIComponent(id)}`
}

export function BoardLanes<T extends Card>({ cards, selected, children }: {
  cards: T[]; selected: string | null; children: (card: T) => ReactNode
}) {
  const phone = usePhone()
  // Polling can prepend cards. Keep the initial selection until the user picks a different record.
  const [initial, setInitial] = useState(cards[0]?.id)
  const current = cards.find(card => card.id === (selected || initial)) ?? (!selected ? cards[0] : undefined)
  const list = useRef<HTMLElement>(null)
  useEffect(() => {
    if (!selected && current) setInitial(current.id)
  }, [selected, current?.id])
  useEffect(() => {
    const link = list.current?.querySelector<HTMLAnchorElement>('[aria-current]')
    if (!link || !list.current) return
    const rect = link.getBoundingClientRect()
    const bounds = list.current.getBoundingClientRect()
    if (rect.top < bounds.top || rect.bottom > bounds.bottom) list.current.scrollTop += rect.top - bounds.top - 12
  }, [current?.id, current?.status, phone])

  if (!cards.length && !selected) return <p className="flow-empty">No cards yet.</p>
  return <div className="flow-lanes">
    {(!phone || !selected) && <nav ref={list} aria-label="Cards by status">
      {states.map(state => {
        const lane = cards.filter(card => card.status === state)
        if (!lane.length) return null
        return <section key={state} data-state={state} aria-label={phone ? state : undefined}>
          <h3><i/>{state}<span>{lane.length}</span></h3>
          {lane.map(card => {
            const active = !phone && card === current
            return <a className="flow-card-link" key={card.id} href={cardLink(card.id)} aria-current={active || undefined}>
              <span>
                <strong>{card.title}</strong>
                <small>{card.kind} #{card.id.slice(0, 8)}{!active && ` · ${card.assignee ? `@${card.assignee}` : 'Unassigned'}`}</small>
              </span>
              <ChevronRight size={18}/>
            </a>
          })}
        </section>
      })}
    </nav>}
    {current && (!phone || selected) && <section className="flow-selected" aria-label={current.status}>
      <h3><i/>{current.status}</h3>
      {children(current)}
    </section>}
  </div>
}

function EvidenceLink({ href }: { href: string }) {
  const url = new URL(href, location.origin)
  if (url.origin === location.origin && url.pathname === '/' && /^#(map|issues|runs)(\?|$)/.test(url.hash)) {
    return <a href={href}>Open evidence <ArrowRight size={14}/></a>
  }
  return <a href={href} rel="noreferrer" target="_blank">Open link <ArrowUpRight size={14}/></a>
}

export function Assignment({ members, card, requirePass = false, membersOnly = false }: {
  members: string[]; card?: Card; requirePass?: boolean; membersOnly?: boolean
}) {
  return <div className="flow-assignment">
    <label>Assignee
      {members.length || membersOnly ? <select name="assignee" defaultValue={card?.assignee || ''}>
        <option value="">Unassigned</option>
        {membersOnly && card?.assignee && !members.includes(card.assignee) &&
          <option value={card.assignee} disabled>@{card.assignee} (no longer a member)</option>}
        {members.map(member => <option key={member} value={member}>@{member}</option>)}
      </select> : <input name="assignee" placeholder="Unassigned" pattern={handle.source}
        title="Team handle without @" maxLength={39} defaultValue={card?.assignee} />}
    </label>
    <label>Status
      <select name="status" defaultValue={card?.status}>
        {states.map(state => <option key={state} disabled={requirePass && state === 'Done' && card?.status !== 'Done'}>{state}</option>)}
      </select>
    </label>
  </div>
}

export function CardFields({ draft, placeholder }: { draft?: Issue | null; placeholder: string }) {
  return <>
    <div className="flow-pair">
      <label>Type<select name="kind" defaultValue={draft ? 'Bug' : 'Task'}>
        <option>Task</option><option>Bug</option>
      </select></label>
      <label>Title<input name="title" required maxLength={160} defaultValue={draft?.title} /></label>
    </div>
    <label>Description<textarea name="description" maxLength={3000} rows={3} defaultValue={draft?.description} /></label>
    <label>Issue or run link<input name="url" maxLength={2048} placeholder={placeholder} defaultValue={draft?.url} /></label>
  </>
}

export default function Board({ issue, returnTo }: { issue?: Issue; returnTo?: string }) {
  const phone = usePhone()
  const [data, setData] = useState<BoardData>()
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const [draft, setDraft] = useState<Issue | null | undefined>(issue)
  const [editing, setEditing] = useState<Card>()
  const [notice, setNotice] = useState('')
  const [offline, setOffline] = useState('')
  const [selected, setSelected] = useState(selectedCard)
  const priorSelection = useRef(selected)
  const target = useRef<HTMLElement>(null)
  const editor = useRef<HTMLFormElement>(null)
  const reading = useRef<AbortController | null>(null)
  const saving = useRef(false)
  const found = !!selected && data?.cards.some(card => card.id === selected)
  const stale = editing && data?.cards.find(card => card.id === editing.id)?.revision !== editing.revision

  async function refresh(background = false) {
    if (saving.current || (background && (reading.current || document.hidden))) return
    reading.current?.abort()
    const controller = new AbortController()
    reading.current = controller
    if (!background) {
      setBusy(true)
      setError('')
      setNotice('')
    }
    try {
      const next = await request<BoardData>(undefined, AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)]))
      if (reading.current !== controller) return
      setData(next)
      setOffline('')
    } catch {
      if (reading.current === controller) setOffline('Board offline or access unavailable. Refresh to retry.')
    } finally {
      if (reading.current === controller) {
        reading.current = null
        setBusy(false)
      }
    }
  }

  useEffect(() => {
    void refresh()
    const poll = () => void refresh(true)
    const timer = window.setInterval(poll, 15_000)
    const navigate = () => setSelected(selectedCard())
    document.addEventListener('visibilitychange', poll)
    window.addEventListener('hashchange', navigate)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', poll)
      window.removeEventListener('hashchange', navigate)
      reading.current?.abort()
      reading.current = null
    }
  }, [])
  useEffect(() => {
    if (!found) return
    target.current?.focus({ preventScroll: true })
    if (!phone) target.current?.scrollIntoView({ block: 'center' })
  }, [found, selected, phone])
  useEffect(() => {
    if (phone && selected !== priorSelection.current) setEditing(undefined)
    else if (editing) editor.current?.focus()
    priorSelection.current = selected
  }, [editing, phone, selected])
  useEffect(() => { if (issue) setDraft(issue) }, [issue])

  function cancelDraft() {
    setDraft(undefined)
    if (draft && returnTo) location.hash = returnTo
  }

  async function save(event: FormEvent<HTMLFormElement>, original?: Card) {
    event.preventDefault()
    if (!data || busy || saving.current || (original && stale)) return
    const fields = Object.fromEntries(new FormData(event.currentTarget))
    saving.current = true
    reading.current?.abort()
    reading.current = null
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const { card } = await request<{ card: Card }>({
        ...fields, id: original?.id, revision: original?.revision,
        factoryOptIn: fields.factoryOptIn === 'on' ? true : undefined,
      })
      setData({ ...data, cards: [card, ...data.cards.filter(item => item.id !== card.id)] })
      if (!original) setDraft(undefined)
      setEditing(undefined)
      setOffline('')
      setNotice(`Saved ${card.kind.toLowerCase()} #${card.id} · ${card.status}`)
      if (!original && (phone || selected || data.cards.length)) location.hash = cardLink(card.id)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      saving.current = false
      setBusy(false)
    }
  }

  return <section className="flow-board" aria-label="Team board">
    <div className="section flow-head">
      {phone && selected ? <PhoneBack href="#board">Back to board</PhoneBack> : <div>
        <h1>Team board</h1>
        <p className="flow-source">{data && <span>{data.source === 'Local' ? 'Local only' : 'Vercel Board'}</span>}<code>{channel}</code></p>
      </div>}
      <div className="row">
        <button className="action" disabled={busy} onClick={() => refresh()}><RefreshCw size={15} /> Refresh</button>
        {(!phone || (!selected && draft === undefined)) && <button className="action primary"
          disabled={!data || busy || draft !== undefined || !!editing}
          onClick={() => setDraft(null)}><Plus size={16} /> New card</button>}
      </div>
    </div>
    {(!phone || !!selected || draft !== undefined) && <p className="flow-sync-note">Refreshes every 15 seconds. Factory syncs opted-in cards only while the orchestrator is active.</p>}
    {offline && <p className="flow-error" role="alert">{offline} {data && 'Showing last known values.'}</p>}
    {data && selected && !found && <p className="flow-error">Linked card not found on this board.</p>}
    {error && <p className="flow-error" role="alert">{error}</p>}
    <p role="status">{busy ? (data ? 'Updating board…' : 'Loading board…') : notice}</p>
    {data && draft !== undefined && <form className="flow-create" key={JSON.stringify(draft)} onSubmit={e => save(e)}>
      {phone && !draft && <h2>New card</h2>}
      {draft && <div className="flow-draft">
        <h2>Draft bug</h2>
        <p>This draft hasn’t been posted. Creating a card adds a separate bug.</p>
      </div>}
      <CardFields draft={draft} placeholder="https://… or /#runs?run=…"/>
      <Assignment members={data.members} />
      <FactoryOptIn />
      <p>For bugs, add a link or description. Keep private evidence, credentials and signed URLs out of Board.</p>
      <div className="row">
        <button className="action primary" disabled={busy}>Create card</button>
        <button type="button" className="action" disabled={busy} onClick={cancelDraft}>Cancel</button>
      </div>
    </form>}
    {data && editing && <form ref={editor} tabIndex={-1} className="flow-create" onSubmit={e => save(e, editing)}>
      <h3>Edit {editing.title}</h3>
      <Assignment members={data.members} card={editing} />
      {!editing.factory && <FactoryOptIn />}
      {stale && <p className="flow-error" role="alert">Card changed. Your draft was kept. Cancel and reopen the card to edit its latest version.</p>}
      <div className="row">
        <button className="action primary" disabled={busy || stale}>Save</button>
        <button className="action" type="button" disabled={busy} onClick={() => setEditing(undefined)}>Cancel</button>
      </div>
    </form>}
    {data && (!phone || draft === undefined) && <BoardLanes cards={data.cards} selected={selected}>
      {card => {
        const assignment = <footer>
          <span><UserRound size={14}/>{card.assignee ? `@${card.assignee}` : 'Unassigned'}</span>
          <button className="action" disabled={busy || !!editing || draft !== undefined} aria-label={`Edit ${card.title}`}
            onClick={() => setEditing(card)}>Edit</button>
        </footer>
        return <article key={card.id} ref={selected === card.id ? target : undefined}
          tabIndex={-1} aria-current={selected === card.id ? 'true' : undefined}>
          <div className="flow-type" data-kind={card.kind}>
            {card.kind === 'Bug' ? <Bug size={15}/> : <CircleCheck size={15}/>}
            {card.kind} <code title={card.id}>#{card.id}</code>
          </div>
          <h4>{card.title}</h4>
          {!phone && assignment}
          {card.description && <p>{card.description}</p>}
          {card.url && <EvidenceLink href={card.url}/>}
          <FactoryStatus card={card} />
          {phone && assignment}
        </article>
      }}
    </BoardLanes>}
  </section>
}
