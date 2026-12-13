import { randomUUID } from 'node:crypto'
import { board, type MessageView } from '@vercel/board'
import { channel, handle, states, type Card, type State } from '../shared/board.js'

export class BoardError extends Error {
  constructor(public status: number, message: string) {
    super(message)
  }
}

function requireInput(ok: unknown, message: string): asserts ok {
  if (!ok) throw new BoardError(400, message)
}

function link(raw: unknown) {
  if (raw === '' || raw === undefined) return undefined
  if (typeof raw !== 'string' || raw.length > 2048 || /[\s\\]/.test(raw)) return
  if (/^\/(?!\/)/.test(raw)) return raw
  if (!/^https:\/\//i.test(raw) || !URL.canParse(raw)) return
  const url = new URL(raw)
  if (!url.username && !url.password) return url.href
}

function card(message: MessageView): Card {
  const { labels, text, id } = message
  if (message.channel !== channel || !message.task || message.deleted || labels['flow-app'] !== 'v1') {
    throw new BoardError(404, 'Card not found.')
  }
  const [title, ...lines] = text.split('\n')
  const url = labels['flow-link'] === 'yes' ? link(lines.pop()) : undefined
  const status = labels['flow-status'] as State
  const assignee = labels['flow-owner']
  return {
    id, title, description: lines.join('\n').trim(), url,
    kind: labels['flow-kind'] === 'Bug' ? 'Bug' : 'Task',
    revision: labels['flow-rev'],
    status: states.includes(status) ? status : 'To do',
    assignee: assignee && handle.test(assignee) ? assignee : '',
  }
}

export function boardStore(client: ReturnType<typeof board>, roster = '') {
  const members = [...new Set(roster.split(',').map(s => s.trim().replace(/^@/, '')).filter(Boolean))]
  if (!members.every(s => handle.test(s))) throw new BoardError(503, 'Invalid BOARD_MEMBERS configuration.')

  async function list() {
    const cards: Card[] = []
    let after: string | undefined
    do {
      const page = await client.tasks.list({
        channel, state: 'all', label: { 'flow-app': 'v1' }, limit: 50, after,
      })
      for (const { message } of page.tasks) cards.push(card(message))
      if (!page.tasks.length || after === page.cursor) break
      after = page.cursor
    } while (after)
    return { members, cards: cards.reverse() }
  }

  async function save(input: unknown) {
    requireInput(input && typeof input === 'object' && !Array.isArray(input), 'Expected a card.')
    const { id, revision, title, description = '', url, kind, assignee, status } = input as Record<string, unknown>
    requireInput(typeof status === 'string' && states.includes(status as State), 'Choose a valid status.')
    requireInput(typeof assignee === 'string' && (!assignee || (handle.test(assignee) &&
      (!members.length || members.includes(assignee)))), 'Enter a valid team handle.')
    const change = { 'flow-status': status, 'flow-rev': randomUUID(), ...(assignee && { 'flow-owner': assignee }) }
    if (id !== undefined) {
      requireInput(typeof id === 'string' && /^\d{1,24}$/.test(id), 'Invalid card ID.')
      const current = card((await client.thread(id)).message)
      if (!revision || revision !== current.revision) throw new BoardError(409, 'Card changed. Refresh and try again.')
      // The label condition closes the race between the channel check and the write.
      await client.label(id, {
        set: change, unset: assignee ? [] : ['flow-owner'],
        if: { 'flow-app': 'v1', 'flow-rev': current.revision },
      })
      return card((await client.thread(id)).message)
    }
    requireInput(kind === 'Task' || kind === 'Bug', 'Choose Task or Bug.')
    requireInput(typeof title === 'string' && title.trim() && title.length <= 160 && !/[\r\n]/.test(title),
      'Enter a single-line title up to 160 characters.')
    requireInput(typeof description === 'string' && description.length <= 3000, 'Use at most 3000 characters.')
    const href = link(url)
    requireInput(url === undefined || url === '' || href, 'Use an HTTPS or dashboard link without credentials.')
    requireInput(kind !== 'Bug' || description.trim() || href, 'Add a bug description or link.')
    const { task } = await client.tasks.create(channel, {
      text: [title.trim(), description.trim(), href].filter(Boolean).join('\n\n'),
      noSync: true,
      labels: { ...change, 'flow-app': 'v1', 'flow-kind': kind, 'flow-link': href ? 'yes' : 'no' },
    })
    return card(task)
  }
  return { list, save }
}

export async function localBoard(dir: string, roster?: string) {
  const { local } = await import('@vercel/board/backend-local')
  const backend = local({ dir })
  return { ...boardStore(board({ backend }), roster), close: () => backend.close() }
}

let offline: ReturnType<typeof localBoard> | undefined
export async function openBoard() {
  if (process.env.VERCEL === '1') {
    // The SDK also resolves request-scoped OIDC credentials in Vercel Functions.
    return { source: 'Vercel' as const, ...boardStore(board(), process.env.BOARD_MEMBERS) }
  }
  offline ??= localBoard('.e2e-flow/board', process.env.BOARD_MEMBERS)
  return { source: 'Local' as const, ...await offline }
}
