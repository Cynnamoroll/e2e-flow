import type { Run } from '../../../shared/schema.ts'
import type { RepairCheck } from '../../../shared/repair.ts'

export type FileText = { path: string; text: string }
export type Patch = { edits: { path: string; before: string; after: string }[] }
export type Snapshot = { files: FileText[]; tree: string }
export type Candidate = Snapshot & { diff: string; digest: string }
export type SourcePolicy = {
  repository: string
  repositoryId: number
  installationId: number
  branch: string
  files: string[]
  editable: string[]
}
export type GitHubConfig = SourcePolicy & {
  appId: number
  privateKey: string
  publish: boolean
}
export type Publication = {
  id: string
  base: string
  source: Snapshot
  candidate: Candidate
}
export type GitHub = {
  head(signal: AbortSignal): Promise<string>
  snapshot(base: string, signal: AbortSignal): Promise<Snapshot>
  publish(input: Publication, guard: () => void, signal: AbortSignal): Promise<string>
  reconcile(input: Publication, signal: AbortSignal): Promise<string | null>
}

export type Service = { url: string; token: string }
export type Job<T> =
  | { state: 'pending' | 'missing' | 'failed' | 'cancelled' }
  | { state: 'complete'; result: T }
export type Provider<I, O> = {
  start(input: I, signal: AbortSignal): Promise<Job<O>>
  status(id: string, signal: AbortSignal): Promise<Job<O>>
  cancel(id: string, signal: AbortSignal): Promise<void>
}
export type ModelRequest = {
  id: string
  model: string
  inputTokens: number
  outputTokens: number
  seconds: number
  context: string
  files: FileText[]
}
export type ModelResult = { patch: Patch; usage: { inputTokens: number; outputTokens: number } }
export type TestPolicy = {
  recipe: string
  image: string
  tests: { testId: string; targetId: string }[]
  browser: string
  viewport: { width: number; height: number }
  seconds: number
}
export type TestRequest = {
  id: string
  project: string
  base: string
  source: Snapshot
  policy: TestPolicy
}
export type TestResult = {
  id: string
  base: string
  tree: string
  policy: TestPolicy
  run: Run
  assets: Record<string, string>
}
export type VerifyInput = {
  request: TestRequest
  result: TestResult
  original: Run
  step: number
  baseline: Run | null
}
export type Verify = (input: VerifyInput) => Omit<RepairCheck, 'digest' | 'runId' | 'baselineId'>

export type Adapters = {
  github: GitHub
  eve: Provider<ModelRequest, ModelResult>
  sandbox: Provider<TestRequest, TestResult>
  applyPatch: (source: Snapshot, patch: Patch, policy: SourcePolicy) => Candidate
  verify: Verify
}
