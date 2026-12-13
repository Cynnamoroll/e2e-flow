import { useEffect, useState, type FormEvent } from 'react'
import { ArrowUpRight, Bug, CircleCheck, Plus, RefreshCw } from 'lucide-react'
import { channel, handle, states, type BoardData, type Card, type Issue } from '../shared/board'
import './board.css'

async function request<T>(body?: object): Promise<T> {
  const response = await fetch('/api/board', body ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  } : { cache: 'no-store' })
  const data = await response.json().catch(() => null)
  if (!response.ok || !data) throw new Error(data?.error || 'Unable to reach Board. Refresh to retry.')
  return data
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

export default function Board({ issue }: { issue?: Issue }) {
  const [data, setData] = useState<BoardData>()
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const [draft, setDraft] = useState<Issue | null | undefined>(issue)
  const [editing, setEditing] = useState('')
  const [notice, setNotice] = useState('')

  async function refresh() {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      setData(await request<BoardData>())
      setEditing('')
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => { void refresh() }, [])
  useEffect(() => { if (issue) setDraft(issue) }, [issue])

  async function save(event: FormEvent<HTMLFormElement>, original?: Card) {
    event.preventDefault()
    if (!data || busy) return
    const fields = Object.fromEntries(new FormData(event.currentTarget))
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const { card } = await request<{ card: Card }>({
        ...fields, id: original?.id, revision: original?.revision,
      })
      setData({ ...data, cards: [card, ...data.cards.filter(item => item.id !== card.id)] })
      if (!original) setDraft(undefined)
      setEditing('')
      setNotice(`Saved ${card.kind.toLowerCase()} #${card.id} · ${card.status}`)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return <section className="flow-board" aria-label="Team board">
    <div className="section">
      <div>
        <h2>Team board</h2>
        <p className="flow-source">{data && (data.source === 'Local' ? 'Local only' : 'Vercel Board')} · {channel}</p>
      </div>
      <div className="row">
        <button className="action" disabled={busy} onClick={refresh}><RefreshCw size={15} /> Refresh</button>
        <button className="action primary" disabled={!data || busy || draft !== undefined}
          onClick={() => setDraft(null)}><Plus size={16} /> New card</button>
      </div>
    </div>
    {error && <p className="flow-error" role="alert">{error}</p>}
    <p role="status">{busy ? (data ? 'Updating board…' : 'Loading board…') : notice}</p>
    {data && draft !== undefined && <form className="flow-create" key={JSON.stringify(draft)} onSubmit={e => save(e)}>
      <div className="flow-pair">
        <label>Type<select name="kind" defaultValue={draft ? 'Bug' : 'Task'}>
          <option>Task</option><option>Bug</option>
        </select></label>
        <label>Title<input name="title" required maxLength={160} defaultValue={draft?.title} /></label>
      </div>
      <label>Description<textarea name="description" maxLength={3000} rows={3} defaultValue={draft?.description} /></label>
      <label>Issue or run link<input name="url" maxLength={2048} placeholder="https://… or /?run=…" defaultValue={draft?.url} /></label>
      <Assignment members={data.members} />
      <p>For bugs, add a link or description. Keep private evidence, credentials and signed URLs out of Board.</p>
      <div className="row">
        <button className="action primary" disabled={busy}>Create card</button>
        <button type="button" className="action" disabled={busy} onClick={() => setDraft(undefined)}>Cancel</button>
      </div>
    </form>}
    {data && <div className="flow-lanes">
      {states.map(state => {
        const cards = data.cards.filter(card => card.status === state)
        return <section key={state} aria-label={state}>
          <h3><i />{state} <span>{cards.length}</span></h3>
          {!cards.length && <p className="flow-empty">No cards</p>}
          {cards.map(card => <article key={card.id}>
            <div className="flow-type">
              {card.kind === 'Bug' ? <Bug size={15} color="var(--danger)" /> : <CircleCheck size={15} />}
              {card.kind} #{card.id}
            </div>
            <h4>{card.title}</h4>
            {card.description && <p>{card.description}</p>}
            {card.url && <a href={card.url} rel="noreferrer" target="_blank">Open link <ArrowUpRight size={14} /></a>}
            {editing === card.id ? <form onSubmit={e => save(e, card)}>
              <Assignment members={data.members} card={card} />
              <div className="row">
                <button className="action primary" disabled={busy}>Save</button>
                <button className="action" type="button" disabled={busy} onClick={() => setEditing('')}>Cancel</button>
              </div>
            </form> : <footer>
              <span>{card.assignee ? `@${card.assignee}` : 'Unassigned'}</span>
              <button className="action" disabled={busy} aria-label={`Edit ${card.title}`}
                onClick={() => setEditing(card.id)}>Edit</button>
            </footer>}
          </article>)}
        </section>
      })}
    </div>}
  </section>
}
