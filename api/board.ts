import type { VercelRequest, VercelResponse } from '@vercel/node'
import { authorize } from '../server/auth.js'
import { BoardError, openBoard } from '../server/board.js'

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control', 'private, no-store')
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST')
    return res.status(405).json({ error: 'Method not allowed.' })
  }
  const access = await authorize(req, req.method === 'GET' ? 'read' : 'write')
  if (access !== 200) return res.status(access).json({ error: 'Team access required.' })
  try {
    const store = await openBoard()
    if (req.method === 'GET') return res.status(200).json({ source: store.source, ...await store.list() })
    return res.status(200).json({ card: await store.save(req.body) })
  } catch (error) {
    if (error instanceof BoardError) return res.status(error.status).json({ error: error.message })
    const status = (error as { status?: number })?.status
    if (status === 409) return res.status(409).json({ error: 'Card changed. Refresh and try again.' })
    if (status === 404) return res.status(404).json({ error: 'Card not found.' })
    return res.status(503).json({ error: 'Board unavailable. Check project access and refresh.' })
  }
}
