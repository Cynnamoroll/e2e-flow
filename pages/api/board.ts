import type { NextApiRequest, NextApiResponse } from 'next'
import { authorize } from '../../server/auth.ts'
import { BoardError, factoryCard, openBoard } from '../../server/board.ts'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'private, no-store')
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST')
    return res.status(405).json({ error: 'Method not allowed.' })
  }
  const access = await authorize(req, req.method === 'GET' ? 'read' : 'write')
  if (access !== 200) return res.status(access).json({ error: 'Team access required.' })
  try {
    const store = await openBoard()
    const factoryOnly = new URL(req.url || '/', 'http://localhost').searchParams.has('factory')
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
    if (error instanceof BoardError) return res.status(error.status).json({ error: error.message })
    const status = (error as { status?: number })?.status
    if (status === 409) return res.status(409).json({ error: 'Card changed. Refresh and try again.' })
    if (status === 404) return res.status(404).json({ error: 'Card not found.' })
    return res.status(503).json({ error: 'Board unavailable. Check project access and refresh.' })
  }
}
