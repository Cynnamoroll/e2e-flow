import { createHash, randomUUID } from 'node:crypto'
import { board, type MessageView } from '@vercel/board'
import {
  channel, handle, states, type Card, type FactoryCard, type FactoryFields, type FactoryLink, type State,
} from '../shared/board.ts'

// Local SQLite IDs are numeric; hosted task roots are message 1 of a UUID thread.
const cardId = /^(?:\d{1,24}|msg_[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}_1)$/

export class BoardError extends Error {
  constructor(public status: number, message: string) {
    super(message)
  }
}

function requireInput(ok: unknown, message: string): asserts ok {
  if (!ok) throw new BoardError(400, message)
}

function conflict(message = 'Card changed. Refresh and try again.'): never {
  throw new BoardError(409, message)
}

// The SDK requires an identical body for retries. Use a UUIDv8 derived from the idempotency key.
function initialRevision(key: string) {
  return `${key.slice(0, 8)}-${key.slice(8, 12)}-8${key.slice(13, 16)}-8${key.slice(17, 20)}-${key.slice(20, 32)}`
}

function validTitle(title: unknown): asserts title is string {
  requireInput(typeof title === 'string' && title.trim() && title.length <= 160 && !/[\p{Cc}\u2028\u2029]/u.test(title),
    'Enter a single-line title up to 160 characters.')
}

function factoryLink(labels: Record<string, string>): FactoryLink | undefined {
  const state = labels['flow-sync']
  if (state !== 'pending' && state !== 'claimed' && state !== 'synced' && state !== 'conflict') return
  const result: FactoryLink = { state }
  if (labels['flow-space']) result.workstreamId = labels['flow-space']
  if (labels['flow-task']) result.taskId = labels['flow-task']
  if (labels['flow-base-title']) {
    result.base = {
      title: labels['flow-base-title'], status: labels['flow-base-status'] as State,
      assignee: labels['flow-base-owner'] || '',
    }
  }
  return result
}

export function factoryCard(card: Card): FactoryCard {
  const { id, revision, title, status, assignee, factory } = card
  if (!factory) throw new BoardError(403, 'Card is not opted into Factory.')
  return { id, revision, title, status, assignee, factory }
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
  const factory = factoryLink(labels)
  return {
    id, title: labels['flow-title'] || title, description: lines.join('\n').trim(), url,
    ...(factory && { factory }),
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

  function assignment(status: unknown, assignee: unknown) {
    requireInput(typeof status === 'string' && states.includes(status as State), 'Choose a valid status.')
    requireInput(typeof assignee === 'string' && (!assignee || (handle.test(assignee) &&
      (!members.length || members.includes(assignee)))), 'Enter a valid team handle.')
    return { status: status as State, assignee }
  }

  async function read(id: unknown, revision: unknown) {
    requireInput(typeof id === 'string' && cardId.test(id), 'Invalid card ID.')
    const current = card((await client.thread(id)).message)
    requireInput(current.id === id, 'Expected a task root.')
    if (!revision || revision !== current.revision) conflict()
    return current
  }

  async function update(current: Pick<Card, 'id' | 'revision'>, labels: Record<string, string>, unset: string[] = []) {
    const revision = randomUUID()
    await client.label(current.id, {
      set: { ...labels, 'flow-rev': revision }, unset,
      if: { 'flow-app': 'v1', 'flow-rev': current.revision },
    })
    // Never return a later writer's revision as permission to acknowledge this change.
    return read(current.id, revision)
  }

  async function save(input: unknown) {
    requireInput(input && typeof input === 'object' && !Array.isArray(input), 'Expected a card.')
    const values = input as Record<string, unknown>
    if ('action' in values) return factory(values)
    const { id, revision, title, description = '', url, kind, factoryOptIn } = values
    requireInput(factoryOptIn === undefined || typeof factoryOptIn === 'boolean', 'Invalid opt-in.')
    const { status, assignee } = assignment(values.status, values.assignee)
    const change: Record<string, string> = { 'flow-status': status }
    if (assignee) change['flow-owner'] = assignee
    if (factoryOptIn) change['flow-sync'] = 'pending'
    if (id !== undefined) {
      const current = await read(id, revision)
      if (current.factory) {
        change['flow-sync'] = current.factory.state === 'conflict' ? 'conflict' : 'pending'
      }
      return update(current, change, assignee ? [] : ['flow-owner'])
    }
    requireInput(kind === 'Task' || kind === 'Bug', 'Choose Task or Bug.')
    validTitle(title)
    requireInput(typeof description === 'string' && description.length <= 3000, 'Use at most 3000 characters.')
    const href = link(url)
    requireInput(url === undefined || url === '' || href, 'Use an HTTPS or dashboard link without credentials.')
    requireInput(kind !== 'Bug' || description.trim() || href, 'Add a bug description or link.')
    const { task } = await client.tasks.create(channel, {
      text: [title.trim(), description.trim(), href].filter(Boolean).join('\n\n'),
      noSync: true,
      labels: { ...change, 'flow-rev': randomUUID(), 'flow-app': 'v1', 'flow-kind': kind, 'flow-link': href ? 'yes' : 'no' },
    })
    return card(task)
  }

  async function reserve(key: string, taskId: string, root: string) {
    // One idempotent non-task reference arbitrates competing first links across different roots.
    const reference = await client.post(channel, {
      id: `ref-${key}`, text: `Factory task reference: ${taskId}`, noSync: true,
      labels: { 'flow-root': root },
    })
    if (reference.labels['flow-root'] !== root) conflict('Factory task already paired with another card.')
  }

  async function ensureBug(title: string, url: string) {
    // A run ID names an immutable manifest. Its unfiltered review index identifies one occurrence.
    const key = createHash('sha256').update(`${channel}:failure-v1:${url}`).digest('hex')
    const id = `failure-${key}`
    let root: MessageView
    try {
      const { task } = await client.tasks.create(channel, {
        id, text: `${title}\n\n${url}`, noSync: true,
        labels: {
          'flow-app': 'v1', 'flow-kind': 'Bug', 'flow-link': 'yes', 'flow-status': 'To do',
          'flow-rev': initialRevision(key), 'flow-failure': key,
        },
      })
      root = task
    } catch (error) {
      if ((error as { code?: string })?.code !== 'duplicate_id') throw error
      root = await client.posted(id)
    }
    const saved = card(root)
    if (saved.kind !== 'Bug' || saved.url !== url || root.labels['flow-failure'] !== key) {
      throw new BoardError(409, 'Automatic bug identity mismatch.')
    }
  }

  async function factory(values: Record<string, unknown>) {
    const { action, id, revision, workstreamId, taskId, title } = values
    requireInput(action === 'claim' || action === 'ack' || action === 'conflict' || action === 'upsert',
      'Invalid Factory action.')
    const allowed = ['action', 'workstreamId']
    if (action !== 'upsert') allowed.push('id', 'revision')
    if (action === 'ack' || action === 'upsert') allowed.push('taskId', 'title', 'status', 'assignee')
    requireInput(Object.keys(values).every(key => allowed.includes(key)), 'Unexpected Factory field.')
    requireInput(typeof workstreamId === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(workstreamId),
      'Invalid workstream ID.')
    let current: FactoryCard | undefined
    if (action !== 'upsert') {
      current = factoryCard(await read(id, revision))
      const link = current.factory
      if (action === 'claim') {
        if (link.workstreamId || link.state !== 'pending') conflict('Card already claimed.')
        return update(current, { 'flow-space': workstreamId, 'flow-sync': 'claimed' })
      }
      if (link.workstreamId !== workstreamId) conflict('Not claimed by this workstream.')
      if (action === 'conflict') return update(current, { 'flow-sync': 'conflict' })
      if (link.taskId && link.taskId !== taskId) conflict('Card already linked to another task.')
    }
    requireInput(typeof taskId === 'string' && /^TASK-[1-9]\d{0,15}$/.test(taskId), 'Invalid task ID.')
    validTitle(title)
    const fields: FactoryFields = { title: title.trim(), ...assignment(values.status, values.assignee) }
    const key = createHash('sha256').update(`${channel}:${workstreamId}:${taskId}`).digest('hex')
    // Keep title, assignment, status and last confirmed values in one conditional label write.
    const labels: Record<string, string> = {
      'flow-space': workstreamId, 'flow-task': taskId, 'flow-sync': current ? 'synced' : 'claimed',
      'flow-title': fields.title, 'flow-base-title': fields.title,
      'flow-status': fields.status, 'flow-base-status': fields.status,
    }
    if (fields.assignee) labels['flow-owner'] = labels['flow-base-owner'] = fields.assignee
    if (!current) {
      const existing = (await list()).cards.find(c =>
        c.factory?.workstreamId === workstreamId && c.factory.taskId === taskId)
      if (existing) return existing
      await reserve(key, taskId, 'new')
      const { task } = await client.tasks.create(channel, {
        id: `task-${key}`, text: fields.title, noSync: true,
        labels: { ...labels, 'flow-app': 'v1', 'flow-kind': 'Task', 'flow-rev': initialRevision(key) },
      })
      return card(task)
    }
    const { base, state } = current.factory
    if (base && state !== 'conflict') {
      for (const field of ['title', 'status', 'assignee'] as const) {
        if (current[field] !== base[field] && current[field] !== fields[field]) {
          conflict('Pending Board changes need reconciliation.')
        }
      }
    }
    if (!current.factory.taskId) await reserve(key, taskId, current.id)
    return update(current, labels, fields.assignee ? [] : ['flow-owner', 'flow-base-owner'])
  }
  return { list, save, ensureBug }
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
  offline ??= localBoard(process.env.E2E_FLOW_BOARD_DIR || '.e2e-flow/board', process.env.BOARD_MEMBERS)
  return { source: 'Local' as const, ...await offline }
}
