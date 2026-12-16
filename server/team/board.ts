import { z } from 'zod'
import { states } from '../../shared/board.ts'
import { runIdSchema, type Run } from '../../shared/schema.ts'
import type { TeamBoardResponse, TeamCard } from '../../shared/team-board.ts'
import { HttpError, json, jsonBody } from '../http.ts'
import { boardRevision, deliver, getCard, insertCard, saveCard, verify, withBoard } from './board-store.ts'
import type { TeamContext } from './context.ts'

const fields = {
  status: z.enum(states),
  assignee: z.string(),
  description: z.string().max(3000).optional(),
}
const existing = { id: z.string().min(1), revision: z.string().min(1) }
const command = z.union([
  z.strictObject({
    ...fields,
    kind: z.enum(['Task', 'Bug']),
    title: z.string().max(160).regex(/^[^\x00-\x1f\x7f\u2028\u2029]+$/).trim().min(1),
    url: z.string().max(2048).regex(/^[^\s\\\x00-\x1f\x7f]*$/).optional(),
  }),
  z.strictObject({ ...fields, ...existing }),
  z.strictObject({ ...existing, action: z.literal('verify'), run: runIdSchema }),
])

function link(project: string, value?: string) {
  if (!value) return
  const base = `/p/${project}`
  const hash = value.startsWith(base) ? value.slice(base.length) : value.replace(/^\//, '')
  if (/^#(map|issues|runs)(\?|$)/.test(hash)) return base + hash
  if (/^https:\/\//i.test(value) && URL.canParse(value)) {
    const url = new URL(value)
    if (!url.username && !url.password) return url.href
  }
  throw new HttpError(400, 'Use a link to this project or an HTTPS URL without credentials.')
}

function update(ctx: TeamContext, by: string, input: unknown): TeamCard {
  const parsed = command.safeParse(input)
  if (!parsed.success) throw new HttpError(400, 'Invalid card fields.')
  const change = parsed.data
  if ('assignee' in change && change.assignee && !ctx.members.includes(change.assignee)) {
    throw new HttpError(400, 'Choose a member of this project.')
  }
  return withBoard(ctx.projectDir, db => {
    if ('kind' in change) {
      const url = link(ctx.project, change.url)
      const description = change.description?.trim() ?? ''
      if (change.kind === 'Bug' && !url && !description) throw new HttpError(400, 'Add a bug description or link.')
      return insertCard(db, { ...change, url, description })
    }
    const card = getCard(db, change.id)
    if (!card) throw new HttpError(404, 'Card not found.')
    if (card.revision !== change.revision) throw new HttpError(409, 'Card changed. Refresh before saving.')
    if ('action' in change) {
      const candidate = card.issue?.candidate
      if (!candidate || candidate.run !== change.run) throw new HttpError(409, 'No matching passing result.')
      verify(db, card, candidate, by)
    } else {
      if (card.issue && change.status === 'Done' && card.status !== 'Done') {
        throw new HttpError(400, 'Verify the fix with a later matching pass.')
      }
      const description = change.description?.trim() ?? card.description
      if (card.kind === 'Bug' && !card.url && !description) throw new HttpError(400, 'Add a bug description or link.')
      saveCard(db, { ...card, status: change.status, assignee: change.assignee, description })
    }
    return getCard(db, card.id)!
  })
}

export async function handleBoard(ctx: TeamContext): Promise<void> {
  const { actor, members, req, res } = ctx
  if (ctx.path !== '/board') throw new HttpError(404, 'Not found.')
  if (actor.type !== 'user') throw new HttpError(403, 'Members only.')
  if (req.method === 'GET') {
    const data = withBoard<TeamBoardResponse>(ctx.projectDir, db => {
      const revision = boardRevision(db, ctx.project, members)
      if (ctx.query.get('revision') === revision) return { unchanged: true, revision }
      const cards = db.prepare('SELECT id FROM cards ORDER BY rowid DESC').all()
        .map(row => getCard(db, String(row.id))!)
      return { source: 'Local', members, cards, revision }
    })
    return json(res, data)
  }
  if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed.')
  if (actor.role === 'viewer') throw new HttpError(403, 'Read-only access.')
  if (!ctx.body) throw new HttpError(400, 'Missing card data.')
  const input = await jsonBody(req, ctx.body)
  json(res, { card: update(ctx, actor.handle, input) })
}

export async function recordTeamRun(ctx: TeamContext, run: Run): Promise<void> {
  if (run.project !== ctx.project) throw new HttpError(403, 'Invalid project.')
  deliver(ctx.projectDir, run)
}
