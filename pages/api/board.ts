import type { NextApiRequest, NextApiResponse } from 'next'
import { authorize } from '../../server/auth.ts'
import { BoardError, factoryCard, openBoard } from '../../server/board.ts'
import { fileFailureBugs } from '../../server/auto-bugs.ts'
import { readRun, runKey } from '../../server/history.ts'
import { HttpError } from '../../server/http.ts'
import { openStore } from '../../server/storage.ts'
import { runIdSchema } from '../../shared/schema.ts'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'private, no-store')
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST')
    return res.status(405).json({ error: 'Method not allowed.' })
  }
  const access = await authorize(req, req.method === 'GET' ? 'read' : 'write')
  if (access !== 200) return res.status(access).json({ error: 'Team access required.' })
  try {
    const factoryOnly = new URL(req.url || '/', 'http://localhost').searchParams.has('factory')
    if (req.method === 'POST' && req.body?.action === 'backfillFailures') {
      const id = runIdSchema.safeParse(req.body.runId)
      if (!id.success || factoryOnly || Object.keys(req.body).length !== 2) {
        throw new BoardError(400, 'Expected only a run ID.')
      }
      const run = await readRun(openStore(), runKey(id.data))
      return res.status(200).json({ count: await fileFailureBugs(run) })
    }
    const store = await openBoard()
    if (req.method === 'GET') {
      const data = await store.list()
      if (factoryOnly) {
        const cards = data.cards.filter(item => item.factory).map(factoryCard)
        return res.status(200).json({ source: store.source, cards })
      }
      return res.status(200).json({ source: store.source, ...data })
    }
    if (factoryOnly && !req.body?.action) throw new BoardError(400, 'Expected a Factory action.')
    const card = await store.save(req.body)
    return res.status(200).json({ card: req.body?.action ? factoryCard(card) : card })
  } catch (error) {
    if (error instanceof BoardError || error instanceof HttpError) {
      return res.status(error.status).json({ error: error.message })
    }
    const status = (error as { status?: number })?.status
    if (status === 409) return res.status(409).json({ error: 'Card changed. Refresh and try again.' })
    if (status === 404) return res.status(404).json({ error: 'Card not found.' })
    return res.status(503).json({ error: 'Board unavailable. Check project access and refresh.' })
  }
}
