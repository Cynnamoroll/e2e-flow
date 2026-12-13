import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { ArrowRight, ArrowUpRight, Bug, CircleCheck, Plus, RefreshCw, UserRound } from 'lucide-react'
import { channel, handle, states, type BoardData, type Card, type Issue } from '../shared/board'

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

function EvidenceLink({ href }: { href: string }) {
  const url = new URL(href, location.origin)
  if (url.origin === location.origin && url.pathname === '/' && /^#(map|issues|runs)(\?|$)/.test(url.hash)) {
    return <a href={href}>Open evidence <ArrowRight size={14}/></a>
  }
  return <a href={href} rel="noreferrer" target="_blank">Open link <ArrowUpRight size={14}/></a>
}

function Assignment({ members, card }: { members: string[]; card?: Card }) {
  return <div className="flow-assignment">
    <label>Assignee
      {members.length ? <select name="assignee" defaultValue={card?.assignee || ''}>
        <option value="">Unassigned</option>
        {members.map(member => <option key={member} value={member}>@{member}</option>)}
      </select> : <input name="assignee" placeholder="Unassigned" pattern={handle.source}
        title="Team handle without @" maxLength={39} defaultValue={card?.assignee} />}
    </label>
    <label>Status
      <select name="status" defaultValue={card?.status}>
        {states.map(state => <option key={state}>{state}</option>)}
      </select>
    </label>
  </div>
}

export default function Board({ issue, returnTo }: { issue?: Issue; returnTo?: string }) {
  const [data, setData] = useState<BoardData>()
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const [draft, setDraft] = useState<Issue | null | undefined>(issue)
  const [editing, setEditing] = useState<Card>()
  const [notice, setNotice] = useState('')
  const [offline, setOffline] = useState('')
  const [selected, setSelected] = useState(selectedCard)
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
    target.current?.scrollIntoView({ block: 'center' })
  }, [found, selected])
  useEffect(() => { if (editing) editor.current?.focus() }, [editing])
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
    } catch (e) {
      setError((e as Error).message)
    } finally {
      saving.current = false
      setBusy(false)
    }
  }

  return <section className="flow-board" aria-label="Team board">
    <div className="section flow-head">
      <div>
        <h1>Team board</h1>
        <p className="flow-source">{data && <span>{data.source === 'Local' ? 'Local only' : 'Vercel Board'}</span>}<code>{channel}</code></p>
      </div>
      <div className="row">
        <button className="action" disabled={busy} onClick={() => refresh()}><RefreshCw size={15} /> Refresh</button>
        <button className="action primary" disabled={!data || busy || draft !== undefined || !!editing}
          onClick={() => setDraft(null)}><Plus size={16} /> New card</button>
      </div>
    </div>
    <p className="flow-sync-note">Refreshes every 15 seconds. Factory syncs opted-in cards only while the orchestrator is active.</p>
    {offline && <p className="flow-error" role="alert">{offline} {data && 'Showing last known values.'}</p>}
    {data && selected && !found && <p className="flow-error">Linked card not found on this board.</p>}
    {error && <p className="flow-error" role="alert">{error}</p>}
    <p role="status">{busy ? (data ? 'Updating board…' : 'Loading board…') : notice}</p>
    {data && draft !== undefined && <form className="flow-create" key={JSON.stringify(draft)} onSubmit={e => save(e)}>
      {draft && <div className="flow-draft">
        <h2>Draft bug</h2>
        <p>This draft hasn’t been posted. Creating a card adds a separate bug.</p>
      </div>}
      <div className="flow-pair">
        <label>Type<select name="kind" defaultValue={draft ? 'Bug' : 'Task'}>
          <option>Task</option><option>Bug</option>
        </select></label>
        <label>Title<input name="title" required maxLength={160} defaultValue={draft?.title} /></label>
      </div>
      <label>Description<textarea name="description" maxLength={3000} rows={3} defaultValue={draft?.description} /></label>
      <label>Issue or run link<input name="url" maxLength={2048} placeholder="https://… or /#runs?run=…" defaultValue={draft?.url} /></label>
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
    {data && <div className="flow-lanes">
      {states.map(state => {
        const cards = data.cards.filter(card => card.status === state)
        return <section key={state} aria-label={state}>
          <h3><i />{state} <span>{cards.length}</span></h3>
          {!cards.length && <p className="flow-empty">No cards</p>}
          {cards.map(card => <article key={card.id} ref={selected === card.id ? target : undefined}
            tabIndex={-1} aria-current={selected === card.id ? 'true' : undefined}>
            <div className="flow-type" data-kind={card.kind}>
              {card.kind === 'Bug' ? <Bug size={15}/> : <CircleCheck size={15}/>}
              {card.kind} <code title={card.id}>#{card.id}</code>
            </div>
            <h4>{card.title}</h4>
            {card.description && <p>{card.description}</p>}
            {card.url && <EvidenceLink href={card.url}/>}
            <FactoryStatus card={card} />
            <footer>
              <span><UserRound size={14}/>{card.assignee ? `@${card.assignee}` : 'Unassigned'}</span>
              <button className="action" disabled={busy || !!editing || draft !== undefined} aria-label={`Edit ${card.title}`}
                onClick={() => setEditing(card)}>Edit</button>
            </footer>
          </article>)}
        </section>
      })}
    </div>}
  </section>
}
