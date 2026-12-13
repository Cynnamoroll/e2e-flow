import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { z } from 'zod'
import { dashboardOrigin, desktop } from './browser.mjs'

const statuses = {
  todo: 'To do', in_progress: 'In progress', in_review: 'In review', done: 'Done', canceled: 'Canceled',
}
const cardId = z.string().regex(/^(?:\d{1,24}|msg_[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}_1)$/)
const taskId = z.string().regex(/^TASK-[1-9]\d{0,15}$/)
const workstreamId = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/)
const title = z.string().min(1).max(160).regex(/^[^\p{Cc}\u2028\u2029]+$/u).refine(s => s.trim() === s)
const assignee = z.string().regex(/^(?:[a-zA-Z0-9][a-zA-Z0-9_.-]{0,38})?$/)
const fields = z.strictObject({ title, status: z.enum([...Object.values(statuses), 'Blocked']), assignee })
const task = z.strictObject({
  id: taskId, title, status: z.enum(Object.keys(statuses)), assignee, cardId: cardId.optional(),
})
const ref = { id: cardId, revision: z.uuid(), workstreamId }
const card = fields.extend({
  id: cardId, revision: ref.revision,
  factory: z.strictObject({
    state: z.enum(['pending', 'claimed', 'synced', 'conflict']),
    workstreamId: workstreamId.optional(), taskId: taskId.optional(), base: fields.optional(),
  }),
})
const reconcile = { ...ref, task, prefer: z.enum(['board', 'factory']).optional() }
const input = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('list'), workstreamId }),
  z.strictObject({ action: z.literal('claim'), ...ref }),
  z.strictObject({ action: z.literal('pair'), ...reconcile }),
  z.strictObject({ action: z.literal('publish'), workstreamId, task }),
  z.strictObject({ action: z.literal('sync'), ...reconcile }),
  z.strictObject({ action: z.literal('ack'), ...ref, task, proof: z.string().regex(/^[a-f0-9]{64}$/) }),
])

function check(ok, message = 'Conflict. Refresh both records before retrying.') {
  if (!ok) throw new Error(message)
}

const values = ({ title, status, assignee }) => ({ title, status, assignee })
const equal = (a, b) => a && b && a.title === b.title && a.status === b.status && a.assignee === b.assignee
const fromTask = task => ({ ...values(task), status: statuses[task.status] })

function merged(board, factory, base, prefer) {
  if (prefer) return prefer === 'board' ? values(board) : factory
  const next = {}
  for (const key of Object.keys(factory)) {
    if (board[key] === factory[key] || board[key] === base?.[key]) next[key] = factory[key]
    else if (factory[key] === base?.[key]) next[key] = board[key]
    else return
  }
  return next
}

// The receipt binds a readback to a particular proposal. It is not an authorization token.
function proof(origin, ref, expected, taskId) {
  return createHash('sha256').update(JSON.stringify([origin, ref, values(expected), taskId])).digest('hex')
}

function proposal(origin, ref, expected, task) {
  const link = { url: { url: `${origin}/#board?card=${ref.id}`, label: 'Team Board' } }
  const status = Object.keys(statuses).find(key => statuses[key] === expected.status)
  const changes = {}
  if (task?.title !== expected.title) changes.title = expected.title
  if (task?.status !== status) changes.status = status
  if (task?.assignee !== expected.assignee) changes.fields = { boardAssignee: expected.assignee }
  if (!task?.cardId) changes[task ? 'addLinks' : 'links'] = [link]
  const operation = !task ? { kind: 'CreateTask', args: changes } :
    Object.keys(changes).length ? { kind: 'UpdateTask', args: { taskId: task.id, ...changes } } :
      { kind: 'VerifyTask', args: { taskId: task.id } }
  return {
    ...operation, expected: { title: expected.title, status, assignee: expected.assignee, cardId: ref.id },
    ack: { action: 'ack', ...ref, proof: proof(origin, ref, expected, task?.id) },
  }
}

export async function run(request, { host, apply = false, transport }) {
  const origin = dashboardOrigin(host)
  const send = transport ?? desktop(origin)
  const op = input.parse(request)
  const { action, workstreamId, task } = op
  const read = async () => z.strictObject({
    source: z.literal('Vercel'), cards: z.array(card),
  }).parse(await send()).cards
  const cards = await read()
  if (action === 'list') return { kind: 'List', cards: cards.filter(c =>
    !c.factory.workstreamId || c.factory.workstreamId === workstreamId) }

  const bound = task && cards.filter(c =>
    c.factory.workstreamId === workstreamId && c.factory.taskId === task.id)
  let current = cards.find(c => c.id === op.id)
  const refresh = async body => {
    const { card: saved } = z.strictObject({ card }).parse(await send(body))
    check(!body.id || saved.id === body.id)
    const latest = (await read()).find(c => c.id === saved.id)
    check(latest && latest.revision === saved.revision && latest.factory.workstreamId === workstreamId)
    return latest
  }

  if (action === 'publish') {
    check(!task.cardId && !bound.length, 'Task already linked. Use sync, not publish.')
    const body = { action: 'upsert', workstreamId, taskId: task.id, ...fromTask(task) }
    if (!apply) return { kind: 'Preview', body }
    current = await refresh(body)
    check(current.factory.taskId === task.id && equal(current, body))
  } else {
    check(current && current.revision === op.revision)
    check(!current.factory.workstreamId || current.factory.workstreamId === workstreamId)
    check(!task?.cardId || task.cardId === current.id, 'Task links another card. Reconcile manually.')
    check(!bound?.some(c => c.id !== current.id), 'Task already bound to a different card.')
    check(!current.factory.taskId || current.factory.taskId === task?.id)
  }
  const reference = () => ({ id: current.id, revision: current.revision, workstreamId })
  const conflict = async () => {
    if (apply && current.factory.workstreamId && current.factory.state !== 'conflict') {
      const saved = await refresh({ action: 'conflict', ...reference() })
      check(saved.factory.state === 'conflict')
    }
    return { kind: 'Conflict', id: current.id, message: 'Review both sides. No task change proposed.' }
  }
  if (action === 'ack') {
    check(task.cardId === current.id && current.factory.workstreamId === workstreamId)
    const actual = fromTask(task)
    const ref = reference()
    // A new task has no Factory ID at claim time. The orchestrator verifies its unique link.
    check(op.proof === proof(origin, ref, actual, task.id) ||
      (!current.factory.taskId && op.proof === proof(origin, ref, actual)))
    const body = { action, ...ref, taskId: task.id, ...actual }
    if (!apply) return { kind: 'Preview', body }
    const saved = await refresh(body)
    check(saved.factory.state === 'synced' && saved.factory.taskId === task.id &&
      equal(saved, actual) && equal(saved.factory.base, actual))
    return { kind: 'Synced', id: saved.id, revision: saved.revision, taskId: task.id }
  }
  if (action === 'sync') check(current.factory.taskId === task.id && current.factory.workstreamId === workstreamId)
  if (action === 'sync' && op.prefer) check(current.factory.state === 'conflict', 'Resolve only flagged conflicts.')
  if (action === 'pair') check(!current.factory.taskId, 'Already linked. Use sync.')
  if (action === 'claim') check(!current.factory.workstreamId && current.factory.state === 'pending')
  if (current.factory.state === 'conflict' && !op.prefer) return conflict()
  const next = task ? merged(current, fromTask(task), current.factory.base, op.prefer) : values(current)
  if (!next || next.status === 'Blocked') return conflict()
  if (!current.factory.workstreamId) {
    check(current.factory.state === 'pending' && (action === 'claim' || action === 'pair'))
    const body = { action: 'claim', ...reference() }
    if (!apply) return { kind: 'Preview', body, expected: next }
    const claimed = await refresh(body)
    check(claimed.factory.state === 'claimed' && !claimed.factory.taskId &&
      claimed.revision !== current.revision && equal(claimed, current))
    current = claimed
  }
  if (current.factory.state === 'synced' && task?.cardId && equal(current, next) &&
      equal(current.factory.base, next) && equal(fromTask(task), next)) return { kind: 'Unchanged', id: current.id }
  const plan = proposal(origin, reference(), next, task)
  if (apply) return plan
  return { kind: 'Preview', proposal: { kind: plan.kind, args: plan.args, expected: plan.expected } }
}

if (import.meta.main) {
  try {
    const [host, flag, ...extra] = process.argv.slice(2)
    check(!extra.length && (!flag || flag === '--apply'), 'Usage: node factory/sync.mjs HOST [--apply]')
    const result = await run(JSON.parse(readFileSync(0, 'utf8')), { host, apply: flag === '--apply' })
    console.log(JSON.stringify(result))
    if (result.kind === 'Conflict') process.exitCode = 2
  } catch (error) {
    console.error(JSON.stringify({ error: error instanceof z.ZodError || error instanceof SyntaxError
      ? 'Invalid or unexpected fields. Use only the documented projection.' : error.message }))
    process.exitCode = 1
  }
}
