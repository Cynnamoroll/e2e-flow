export type RepairReference = { runId: string | null; version: number }

export type RepairSetup = {
  enabled: boolean
  problem?: string
  repository?: string
  branch?: string
  files?: string[]
  editable?: string[]
  tests?: string[]
  model?: string
  limits?: { jobsPerDay: number; inputTokens: number; outputTokens: number; seconds: number }
  publish: boolean
  policy?: string
  reference?: RepairReference
}

export type RepairConsent = {
  version: 1
  operation: string
  testId: string
  targetId: string
  context: string
  digest: string
  policy: string
  reference?: RepairReference
}
export type RepairPreview = { operation?: string; consent?: RepairConsent; problem?: string }

export type RepairState = 'queued' | 'generating' | 'testing' | 'blocked' | 'review' | 'approved' |
  'publishing' | 'published' | 'cancelled' | 'unknown' | 'stale'
export type RepairCheck = {
  baselineId: string | null
  functional: 'passed' | 'failed' | 'incomplete'
  visual: 'passed' | 'changed' | 'incomplete'
  failures: number
  runId: string
  digest: string
}
export type RepairAttempt = {
  id: string
  revision: number
  issue: string
  run: string
  step: number
  base: string
  repository: string
  branch: string
  mode: 'repair' | 'retest'
  owner: string
  previous?: string
  consent?: RepairConsent
  state: RepairState
  events: { at: string; by: string; message: string }[]
  usage?: { inputTokens: number; outputTokens: number }
  patch?: { digest: string; diff: string }
  tree?: string
  check?: RepairCheck
  approval?: { by: string; at: string }
  draft?: string
  actions: RepairAction[]
  blocksNewRepair?: boolean
}

export type RepairAction = 'cancel' | 'revise' | 'approve' | 'publish' | 'recover'
export type RepairRequest = { requestId: string; issue: string } & (
  | { action: 'repair'; run: string; step: number; base: string; policy: string; consent: string }
  | { action: 'retest'; run: string; step: number; base: string; policy: string }
  | { action: 'approve' | 'publish'; id: string; revision: number; patch: string; evidence: string; base: string }
  | { action: 'revise'; id: string; revision: number; policy: string; consent: string }
  | { action: 'cancel' | 'recover'; id: string; revision: number }
)
export type RepairResponse = { setup: RepairSetup; attempts: RepairAttempt[] }
