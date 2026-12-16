import { createContext, useContext, type ComponentType, type ReactNode } from 'react'
import type { History } from '../app/useRunHistory'
import type { Issue } from '../shared/board'
import type { Run } from '../shared/schema'
import type { Role } from '../shared/team'
import type { BaselineRecord, RunSummary } from '../shared/team-history'

export type TeamScope = {
  project: string
  role: Role
  request: (path: string, init?: RequestInit) => Promise<Response>
}

export type TeamHistory = {
  data: History | null
  route: string
  latestId?: string
  summaries: RunSummary[]
  hasMore: boolean
  loadMore: () => Promise<void>
  baseline: BaselineRecord | null
  loading: boolean
  error: string | null
  refresh: () => Promise<void>
  inspect: () => void
  resume: () => void
}

export type TeamRunReviewProps = { scope: TeamScope; history: TeamHistory; run: Run }
export type TeamIssueActionProps = { run: Run; index: number; attempt?: number; draft: () => void }
export type TeamIssuesProviderProps = { scope: TeamScope; children: ReactNode }
export type TeamBoardProps = { issue?: Issue; returnTo?: string }
export type Workspace = {
  scope: TeamScope
  history: TeamHistory
  RunReview: ComponentType<TeamRunReviewProps>
  IssueAction: ComponentType<TeamIssueActionProps>
  Board: ComponentType<TeamBoardProps>
}

export const WorkspaceContext = createContext<Workspace | null>(null)
export function useWorkspace() {
  return useContext(WorkspaceContext)
}
