export const states = ['To do', 'In progress', 'Blocked', 'Done', 'In review', 'Canceled'] as const
export type State = typeof states[number]
export type FactoryFields = { title: string; status: State; assignee: string }
export type FactoryLink = {
  state: 'pending' | 'claimed' | 'synced' | 'conflict'
  workstreamId?: string
  taskId?: string
  base?: FactoryFields
}
export type Issue = { title: string; description: string; url?: string }
export type Card = Issue & {
  id: string
  revision: string
  kind: 'Task' | 'Bug'
  status: State
  assignee: string
  factory?: FactoryLink
}
export type FactoryCard = FactoryFields & { id: string; revision: string; factory: FactoryLink }
export type FactoryData = { source: BoardData['source']; cards: FactoryCard[] }
type Existing = { id: string; revision: string; workstreamId: string }
export type FactoryAction =
  | (Existing & { action: 'claim' | 'conflict' })
  | (Existing & FactoryFields & { action: 'ack'; taskId: string })
  | (FactoryFields & { action: 'upsert'; workstreamId: string; taskId: string })
export type BoardData = {
  source: 'Local' | 'Vercel'
  members: string[]
  cards: Card[]
}
export const channel = 'work/factory-hackathon'
export const handle = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,38}$/
