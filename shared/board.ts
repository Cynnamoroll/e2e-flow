export const states = ['To do', 'In progress', 'Blocked', 'Done'] as const
export type State = typeof states[number]
export type Issue = { title: string; description: string; url?: string }
export type Card = Issue & {
  id: string
  revision: string
  kind: 'Task' | 'Bug'
  status: State
  assignee: string
}
export type BoardData = {
  source: 'Local' | 'Vercel'
  members: string[]
  cards: Card[]
}
export const channel = 'work/factory-hackathon'
export const handle = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,38}$/
