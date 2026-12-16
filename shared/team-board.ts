import type { Card } from './board'

export type TeamOccurrence = {
  run: string
  step?: number
  aliases?: number[]
  attempt?: number
  startedAt: string
  url: string
}

export type TeamIssue = {
  reliable: boolean
  occurrences: TeamOccurrence[]
  candidate?: TeamOccurrence
  verified?: TeamOccurrence & { by: string; at: string }
  recurred: boolean
}

export type TeamCard = Card & { issue?: TeamIssue }
export type TeamBoardData = { source: 'Local'; members: string[]; cards: TeamCard[]; revision: string }
export type TeamBoardResponse = TeamBoardData | { unchanged: true; revision: string }
