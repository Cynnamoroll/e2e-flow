import { randomUUID } from 'node:crypto'
import { existsSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import type { RepairRequest, RepairResponse } from '../../../shared/repair.ts'
import { hashSchema, runIdSchema, type Run } from '../../../shared/schema.ts'
import { runScope, scopeKey } from '../../../shared/team-history.ts'
import { review } from '../../../src/review.ts'
import { checkAsset } from '../../assets.ts'
import { HttpError, json, jsonBody } from '../../http.ts'
import { getCard, withBoard } from '../board-store.ts'
import { teamRequest, type TeamContext } from '../context.ts'
import { readTeamRun } from '../history-store.ts'
import { actions, authorize, baseline, blocksNewRepair, current, refresh, type Access } from './access.ts'
import { digest, loadRepairs, type LoadRepairs, type Settings } from './config.ts'
import { preview } from './consent.ts'
import { binding, checkedEvidence, record, records, save, withRepairs, type RecordData } from './store.ts'
import { runWorker, stopWorker } from './worker.ts'

const common = { issue: z.uuid(), requestId: z.uuid() }
const existing = { ...common, id: z.uuid(), revision: z.int().positive() }
const sha = z.string().regex(/^[a-f0-9]{40}$/)
const occurrence = { ...common, run: runIdSchema, step: z.int().nonnegative(), base: sha, policy: hashSchema }
const command = z.union([
  z.strictObject({ ...occurrence, action: z.literal('repair'), consent: hashSchema }),
  z.strictObject({ ...occurrence, action: z.literal('retest') }),
  z.strictObject({ ...existing, action: z.enum(['approve', 'publish']), patch: hashSchema,
    evidence: hashSchema, base: sha }),
  z.strictObject({ ...existing, action: z.literal('revise'), policy: hashSchema, consent: hashSchema }),
  z.strictObject({ ...existing, action: z.enum(['cancel', 'recover']) }),
])

function conflict(message = 'Repair changed. Refresh and review before continuing.'): never {
  throw new HttpError(409, message)
}

function list(access: Access, settings: Settings, issue: string, role: 'viewer' | 'contributor' | 'reviewer'): RepairResponse {
  const { setup } = settings
  if (!existsSync(join(access.dir, 'repairs.sqlite'))) return { setup, attempts: [] }
  return withRepairs(access.dir, db => ({
    setup, attempts: records(db, issue).map(data => {
      refresh(db, data, access, setup)
      return { ...data.attempt, actions: actions(data, setup, access.session, role),
        blocksNewRepair: blocksNewRepair(data, setup) }
    }),
  }))
}

function download(ctx: TeamContext) {
  const match = /^\/repairs\/([\da-f-]+)\/(patch|run|asset)$/.exec(ctx.path)
  if (!match || !z.uuid().safeParse(match[1]).success) throw new HttpError(404, 'Not found.')
  const [, id, type] = match
  const { query, res } = ctx
  if (query.size !== (type === 'asset' ? 1 : 0)) throw new HttpError(400, 'Unexpected query.')
  const data = withRepairs(ctx.projectDir, db => {
    const item = record(db, id)
    return type === 'patch' ? item.attempt.patch : checkedEvidence(db, item)
  })
  if (!data) throw new HttpError(404, 'No patch.')
  if ('diff' in data) {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8',
      'Content-Disposition': `attachment; filename="${id}.patch"` })
    return void res.end(data.diff)
  }
  if (type === 'run') return json(res, { run: data.run })
  const hash = query.get('hash') ?? ''
  if (!hashSchema.safeParse(hash).success || !data.assets[hash]) throw new HttpError(404, 'Screenshot missing.')
  const bytes = Buffer.from(data.assets[hash], 'base64')
  checkAsset(hash, bytes)
  res.writeHead(200, { 'Content-Type': 'image/png' })
  res.end(bytes)
}

function boardIssue(dir: string, issue: string) {
  const card = withBoard(dir, db => getCard(db, issue))
  if (!card?.issue) throw new HttpError(404, 'Recorded issue not found.')
  return card.issue
}

async function contextPreview(ctx: TeamContext, access: Access) {
  const { query, project, projectDir: dir } = ctx
  const issue = query.get('issue')
  const run = query.get('run')
  const raw = query.get('step')
  const previous = query.get('previous')
  if (!issue || !z.uuid().safeParse(issue).success || !run || !runIdSchema.safeParse(run).success ||
    !raw || !/^(0|[1-9]\d{0,8})$/.test(raw) || query.size !== (previous === null ? 3 : 4) ||
    (previous !== null && !z.uuid().safeParse(previous).success)) throw new HttpError(400, 'Expected an exact occurrence.')
  const step = Number(raw)
  if (!boardIssue(dir, issue).occurrences.some(item => item.run === run && item.step === step)) {
    throw new HttpError(404, 'Failure not found.')
  }
  const original = await readTeamRun(dir, run)
  const role = access.workspace.activeRole(access.session, access.handle, project)
  if (!role) throw new HttpError(403, 'Access denied.')
  if (!original || original.project !== project) throw new HttpError(404, 'Run not found.')
  const settings = access.load(project, dir)
  let prior: RecordData['attempt'] | undefined
  if (previous) {
    const data = withRepairs(dir, db => record(db, previous))
    const { attempt } = data
    if (attempt.issue !== issue || attempt.run !== run || attempt.step !== step) throw new HttpError(404, 'Repair not found.')
    if (!actions(data, settings.setup, access.session, role).includes('revise')) {
      conflict('This attempt cannot be revised. Review the latest setup and evidence.')
    }
    prior = attempt
  }
  json(ctx.res, preview(dir, settings, issue, original, step, prior))
}

function reserve(db: DatabaseSync, access: Access, settings: Settings, data: RecordData) {
  const active = db.prepare(`SELECT record FROM attempts WHERE json_type(record, '$.lease')='object'`).all()
  for (const row of active) {
    const other: RecordData = JSON.parse(String(row.record))
    refresh(db, other, access, settings.setup)
    if (other.lease) conflict('This project already has a repair in progress.')
  }
  data.lease = { token: randomUUID(), instance: access.workspace.instance,
    expires: Date.now() + (settings.config!.policy.seconds * 2 + 60) * 1000 }
}

type Request = z.infer<typeof command>

function create(db: DatabaseSync, access: Access, settings: Settings, issue: string, original: Run,
  input: { action: 'repair' | 'retest'; step: number; base: string; consent?: string }, previous?: RecordData): RecordData {
  const { handle, project, dir } = access
  const { policy, github, jobsPerDay } = settings.config!
  const reference = settings.setup.reference!
  const { step, base, action: mode } = input
  const scope = scopeKey(runScope(original))
  const occurrence = boardIssue(dir, issue).occurrences.find(item => item.run === original.id && item.step === step)
  const entry = review(original)[step]
  const flow = entry && original.flows[entry.flowIndex]
  if (!occurrence || original.project !== project || !entry?.failure ||
    (mode === 'repair' && (original.commit !== base || (original.branch && original.branch !== github.branch))) ||
    scope !== scopeKey(runScope(policy)) ||
    !policy.tests.some(test => test.testId === flow?.testId && test.targetId === flow?.targetId)) {
    conflict('Choose a matching failure, configured test target and pinned source.')
  }
  const consent = mode === 'repair' ? preview(dir, settings, issue, original, step, previous?.attempt).consent : undefined
  if (mode === 'repair' && (!consent || consent.digest !== input.consent)) {
    conflict('Review the exact operation and approved context again before requesting Eve.')
  }
  const prior = records(db, issue)
  if (!previous && prior.some(data => {
    const { attempt } = data
    if (attempt.run !== original.id || attempt.step !== step || attempt.mode !== mode || attempt.base !== base) return false
    if (mode === 'repair') return blocksNewRepair(data, settings.setup)
    return attempt.state === 'unknown' ||
      (data.policy === settings.setup.policy && Date.now() - Date.parse(attempt.events[0].at) < 30_000)
  })) {
    conflict('This occurrence already has an attempt. Inspect it or request a revision.')
  }
  const count = db.prepare('SELECT COUNT(*) AS n FROM attempts WHERE created>=?').get(Date.now() - 86_400_000)
  if (Number(count?.n) >= jobsPerDay) throw new HttpError(429, 'Project repair limit reached for the last 24 hours.')
  const data: RecordData = {
    policy: settings.setup.policy!, scope, baseline: reference.runId, baselineVersion: reference.version, original: digest(original),
    attempt: { issue, id: randomUUID(), run: original.id, step, base, mode, state: 'queued', revision: 0,
      owner: handle, previous: previous?.attempt.id, consent, repository: github.repository, branch: github.branch, events: [] },
  }
  reserve(db, access, settings, data)
  if (previous) {
    previous.superseded = true
    save(db, previous, 'stale', handle, 'Requested a separate revision. This attempt is retained for comparison.')
  }
  save(db, data, 'queued', handle, mode === 'repair' ? 'Requested an Eve repair.' : 'Requested a manual retest.')
  return data
}

function replay(db: DatabaseSync, input: RepairRequest, handle: string) {
  const existing = db.prepare('SELECT digest FROM requests WHERE id=?').get(input.requestId)
  if (existing && existing.digest !== digest([handle, input])) conflict('Request ID already used.')
  return !!existing
}

async function change(access: Access, settings: Settings, input: Request) {
  const { handle, dir, project, session, load } = access
  const { setup, adapters, config } = settings
  const { action, issue } = input
  const reviewOnly = action === 'approve' || action === 'publish'
  authorize(access, reviewOnly)
  if (withRepairs(dir, db => replay(db, input, handle))) return
  if (action !== 'cancel' && (!setup.enabled || !adapters || !config)) throw new HttpError(409, 'Repairs not configured.')
  if ('policy' in input && input.policy !== setup.policy) conflict('Repair configuration changed. Review it again.')
  const selected = (db: DatabaseSync) => {
    if (!('id' in input)) throw new HttpError(400, 'Missing attempt.')
    const data = record(db, input.id)
    const { attempt } = data
    if (attempt.issue !== issue) throw new HttpError(404, 'Repair not found.')
    refresh(db, data, access, setup)
    if (attempt.revision !== input.revision) conflict()
    if (input.action === 'revise' && !current(data, setup)) conflict('The original repair policy or baseline changed.')
    if (!actions(data, setup, session, authorize(access, reviewOnly)).includes(input.action)) {
      throw new HttpError(403, 'Action unavailable for this attempt or session.')
    }
    if ('patch' in input) {
      const check = attempt.check
      if (input.patch !== attempt.patch?.digest || input.evidence !== check?.digest || input.base !== attempt.base ||
        check.functional !== 'passed' || check.visual !== 'passed' || check.failures || !data.baseline) conflict()
      checkedEvidence(db, data)
    }
    return data
  }
  const previous = 'id' in input ? withRepairs(dir, selected) : undefined
  const run = 'run' in input ? input.run : action === 'revise' ? previous?.attempt.run : undefined
  const original = run ? await readTeamRun(dir, run) : undefined
  if (run && !original) conflict('Run no longer available.')
  let stale = false
  if ('patch' in input) {
    try {
      stale = await adapters!.github.head(AbortSignal.timeout(15_000)) !== input.base
    } catch {
      throw new HttpError(503, 'Unable to confirm the branch head. No draft authorized.')
    }
  }
  authorize(access, reviewOnly)
  if (action !== 'cancel') {
    const latest = load(project, dir).setup
    if (latest.policy !== setup.policy || latest.reference?.runId !== setup.reference?.runId ||
      latest.reference?.version !== setup.reference?.version) conflict('Repair settings or reference changed. Review again.')
  }
  const work = withRepairs(dir, db => {
    if (replay(db, input, handle)) return
    db.prepare('INSERT INTO requests VALUES (?,?)').run(input.requestId, digest([handle, input]))
    if ('run' in input) return create(db, access, settings, issue, original!, input)
    const data = selected(db)
    const { attempt } = data
    if (action === 'revise') return create(db, access, settings, issue, original!,
      { action: 'repair', step: attempt.step, base: attempt.base, consent: input.consent }, data)
    if (action === 'cancel') {
      save(db, data, 'cancelled', handle, 'Stopped local work. Any remote cancellation is best effort.')
      return data
    }
    if (stale) {
      save(db, data, 'stale', handle, 'Branch head changed. No publication authorized.')
      return
    }
    if (action === 'approve') {
      attempt.approval = { by: handle, at: new Date().toISOString() }
      data.approved = { session, binding: binding(data) }
      save(db, data, 'approved', handle, 'Approved this exact patch and retest for a draft pull request.')
      return
    }
    reserve(db, access, settings, data)
    if (action === 'recover') save(db, data, data.pending!, handle, 'Checking the existing operation without retrying.')
    else save(db, data, 'publishing', handle, 'Requested draft publication. Checking for an existing draft.')
    return data
  })
  if (!work) return
  if (action === 'cancel') {
    stopWorker(work.attempt.id)
    const provider = work.pending === 'generating' ? adapters?.eve : work.pending === 'testing' ? adapters?.sandbox : null
    if (provider && work.policy === setup.policy) {
      await provider.cancel(work.attempt.id, AbortSignal.timeout(5000)).catch(() => {})
    }
    return
  }
  // The workspace server owns the worker. A dropped browser connection must not replay a provider request.
  teamRequest.exit(() => {
    void runWorker(access, settings, work, action === 'recover').catch(() => {
      // Storage failure leaves the committed lease and intent available for explicit reconciliation.
    })
  })
}

export async function handleRepairs(ctx: TeamContext, load: LoadRepairs = loadRepairs): Promise<void> {
  const { req, res, project, projectDir: dir, actor, path, query, body } = ctx
  const workspace = teamRequest.getStore()?.workspace
  const session = workspace?.sessionRef(req.headers.cookie, project)
  if (!workspace || !session || actor.type !== 'user') throw new HttpError(403, 'Members only.')
  if (path !== '/repairs' && path !== '/repairs/context') {
    if (req.method !== 'GET') throw new HttpError(405, 'Method not allowed.')
    return download(ctx)
  }
  let input: Request | undefined
  if (req.method === 'POST') {
    if (query.size || !body || body.length > 4096) throw new HttpError(400, 'Expected a repair command.')
    const parsed = command.safeParse(await jsonBody(req, body))
    if (!parsed.success) throw new HttpError(400, 'Invalid repair command.')
    input = parsed.data
  }
  // A restored copy has a new filesystem identity. An old page cannot replay an intent into that copy.
  const { dev, ino, birthtimeNs } = statSync(dir, { bigint: true })
  const scoped: LoadRepairs = (slug, directory) => {
    const settings = load(slug, directory)
    const policy = settings.setup.policy
    return policy && settings.config ? { ...settings, setup: { ...settings.setup,
      reference: baseline(directory, scopeKey(runScope(settings.config.policy))),
      policy: digest([policy, slug, `${dev}:${ino}:${birthtimeNs}`]) } } : settings
  }
  const access: Access = { workspace, dir, project, session, handle: actor.handle, load: scoped }
  if (path === '/repairs/context') return contextPreview(ctx, access)
  const settings = scoped(project, dir)
  const issue = input?.issue ?? (query.size === 1 ? query.get('issue') : null)
  if (!issue || !z.uuid().safeParse(issue).success) throw new HttpError(400, 'Expected a recorded issue.')
  boardIssue(dir, issue)
  if (input) await change(access, settings, input)
  const role = workspace.activeRole(session, actor.handle, project)
  if (!role) throw new HttpError(403, 'Access denied.')
  json(res, list(access, settings, issue, role))
}
