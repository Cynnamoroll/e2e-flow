import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { setTimeout as delay } from 'node:timers/promises'
import { runSchema } from '../../../shared/schema.ts'
import { checkAsset } from '../../assets.ts'
import { readTeamRun } from '../history-store.ts'
import { authorize, current, type Access } from './access.ts'
import { digest, type Settings } from './config.ts'
import { preview } from './consent.ts'
import type { Job, Provider, TestRequest } from './contracts.ts'
import { checkText, treeDigest } from './patch.ts'
import { binding, checkedEvidence, record, save, withRepairs, type RecordData } from './store.ts'

class Stale extends Error {}
class Rejected extends Error {}
const controllers = new Map<string, AbortController>()

export function stopWorker(id: string) {
  controllers.get(id)?.abort()
}

export async function runWorker(access: Access, settings: Settings, initial: RecordData, recovering: boolean) {
  const { dir, project, handle, load } = access
  const config = settings.config!
  const { github, eve, sandbox, applyPatch, verify } = settings.adapters!
  const { id, base, mode, step, run } = initial.attempt
  const { token, expires } = initial.lease!
  const control = new AbortController()
  controllers.set(id, control)
  const signal = AbortSignal.any([control.signal, AbortSignal.timeout(Math.max(1, expires - Date.now()))])
  const publishing = initial.attempt.state === 'publishing'
  let sourceTree = initial.manifest
  let uncertain = !!initial.pending
  let problem = 'Unable to verify the pinned GitHub source. Check project and branch access.'

  function update(work?: (data: RecordData, db: DatabaseSync) => void) {
    signal.throwIfAborted()
    authorize(access, publishing)
    const latest = load(project, dir)
    if (!latest.config || digest(latest.config) !== digest(config)) throw new Stale()
    return withRepairs(dir, db => {
      const data = record(db, id)
      if (data.lease?.token !== token || expires <= Date.now()) throw new Error()
      if (!current(data, latest.setup) ||
        (mode === 'repair' && digest(data.attempt.consent) !== digest(initial.attempt.consent))) throw new Stale()
      if (publishing && !recovering && (!config.github.publish || !data.approved ||
        data.approved.session !== access.session || data.approved.binding !== binding(data))) throw new Stale()
      work?.(data, db)
      return data
    })
  }
  const guard = () => { update() }
  const timer = setInterval(() => {
    try { guard() } catch { control.abort() }
  }, 1000)
  timer.unref()

  async function submit<I, O>(stage: 'generating' | 'testing', provider: Provider<I, O>, input: I) {
    if (!recovering) {
      update((data, db) => {
        data.manifest = sourceTree
        data.pending = stage
        save(db, data, stage, 'system', stage === 'generating'
          ? 'Requesting a bounded patch from Eve.' : 'Running independent verification.')
      })
    }
    uncertain = true
    const timeout = AbortSignal.any([signal, AbortSignal.timeout(config.policy.seconds * 1000)])
    let job: Job<O> = recovering ? await provider.status(id, timeout) : await provider.start(input, timeout)
    while (job.state === 'pending') {
      await delay(750, undefined, { signal: timeout })
      guard()
      job = await provider.status(id, timeout)
    }
    if (job.state === 'missing') throw new Error()
    uncertain = false
    if (job.state !== 'complete') throw new Rejected()
    return job.result
  }

  async function checkHead() {
    if (mode === 'repair' && await github.head(signal) !== base) throw new Stale()
    guard()
  }

  try {
    const original = await readTeamRun(dir, run)
    if (!original || digest(original) !== initial.original) throw new Stale()
    const { previous, consent, issue } = initial.attempt
    if (mode === 'repair') {
      const prior = previous ? withRepairs(dir, db => record(db, previous).attempt) : undefined
      const expected = preview(dir, settings, issue, original, step, prior).consent
      if (!expected || !consent || digest(expected) !== digest(consent)) throw new Stale()
    }
    guard()
    const source = await github.snapshot(base, signal)
    if (source.tree !== treeDigest(source.files) || source.files.length !== config.github.files.length ||
      config.github.files.some(path => !source.files.some(file => file.path === path))) throw new Rejected()
    for (const file of source.files) checkText(file.text)
    sourceTree = source.tree
    if (initial.manifest && initial.manifest !== source.tree) throw new Stale()
    if (!publishing || !recovering) await checkHead()
    let edits = initial.edits
    if (mode === 'repair' && !edits) {
      const files = source.files.filter(file => config.github.editable.includes(file.path))
      const context = consent!.context
      const message = JSON.stringify({ context, files })
      if (files.length !== config.github.editable.length || Buffer.byteLength(message) > config.inputTokens ||
        [config.eve.token, config.sandbox.token].some(secret => message.includes(secret))) {
        problem = 'Disclosure rejected. Check editable file sizes, sensitive content and model input limit.'
        throw new Rejected()
      }
      problem = 'Eve did not return a permitted patch. Check the editable files, context and model limits.'
      const result = await submit('generating', eve, {
        id, files, model: config.model, context, seconds: config.policy.seconds,
        inputTokens: config.inputTokens, outputTokens: config.outputTokens,
      })
      const { inputTokens, outputTokens } = result.usage
      if (!Number.isSafeInteger(inputTokens) || inputTokens <= 0 || inputTokens > config.inputTokens ||
        !Number.isSafeInteger(outputTokens) || outputTokens <= 0 || outputTokens > config.outputTokens) throw new Rejected()
      edits = result.patch
      update((data, db) => {
        data.attempt.usage = { inputTokens, outputTokens }
        save(db, data, 'generating', 'system', 'Eve responded. Checking patch against pinned bytes.')
      })
    }
    const candidate = edits && applyPatch(source, edits, config.github)
    if (mode === 'repair' && (!candidate ||
      createHash('sha256').update(candidate.diff).digest('hex') !== candidate.digest)) throw new Rejected()
    if (initial.attempt.patch && (candidate?.digest !== initial.attempt.patch.digest ||
      candidate.diff !== initial.attempt.patch.diff || candidate.tree !== initial.attempt.tree)) throw new Stale()
    if (publishing) {
      const publication = { id, base, source, candidate: candidate! }
      update((data, db) => { checkedEvidence(db, data) })
      problem = 'Draft not confirmed. Check the publication grant, repository and branch.'
      let draft = await github.reconcile(publication, signal)
      if (!draft) {
        if (recovering) throw new Error()
        await checkHead()
        update((data, db) => {
          data.pending = 'publishing'
          save(db, data, 'publishing', handle, 'Opening a draft for the approved candidate.')
        })
        uncertain = true
        draft = await github.publish(publication, guard, signal)
      }
      const prefix = `https://github.com/${config.github.repository}/pull/`
      if (!draft.startsWith(prefix) || !/^[1-9]\d*$/.test(draft.slice(prefix.length))) throw new Error()
      update((data, db) => {
        delete data.pending
        data.attempt.draft = draft
        save(db, data, 'published', 'system', 'Verified draft pull request. Nothing was merged.')
      })
      return
    }
    const tested = candidate ? { files: candidate.files, tree: candidate.tree } : source
    update((data, db) => {
      data.manifest = source.tree
      data.attempt.tree = tested.tree
      if (candidate) {
        data.edits = edits
        data.attempt.patch = { diff: candidate.diff, digest: candidate.digest }
      }
      if (data.pending === 'generating') delete data.pending
      if (recovering && initial.pending === 'generating') {
        save(db, data, 'blocked', 'system', 'Recovered the patch only. No new retest was dispatched.')
      } else save(db, data, 'queued', 'system', 'Pinned source validated. Checking the test reference.')
    })
    if (recovering && initial.pending === 'generating') return
    const reference = initial.baseline ? await readTeamRun(dir, initial.baseline) : null
    if (initial.baseline && !reference) throw new Stale()
    await checkHead()
    problem = 'Retest rejected. Check the verifier, recipe, coverage, source identity and evidence.'
    const request: TestRequest = { id, project, base, source: tested, policy: config.policy }
    const result = await submit('testing', sandbox, request)
    if (result.id !== id || result.base !== base || result.tree !== tested.tree || result.run.project !== project ||
      result.run.job !== `${id}:${tested.tree}` || result.run.commit !== base ||
      result.run.id === original.id || result.run.id === reference?.id ||
      JSON.stringify(result).length > 32_000_000) throw new Rejected()
    runSchema.parse(result.run)
    for (const [hash, encoded] of Object.entries(result.assets)) {
      const png = Buffer.from(encoded, 'base64')
      if (png.length > 4_000_000 || png.toString('base64') !== encoded) throw new Rejected()
      checkAsset(hash, png)
    }
    const { functional, visual, failures } = verify({ request, result, original, step, baseline: reference })
    const passed = reference && functional === 'passed' && visual === 'passed' && failures === 0
    const drift = mode === 'repair' && await github.head(signal) !== base
    update((data, db) => {
      delete data.pending
      db.prepare('INSERT INTO evidence VALUES (?,?)').run(id, JSON.stringify(result))
      data.attempt.check = { functional, visual, failures, digest: digest(result), runId: result.run.id,
        baselineId: data.baseline }
      if (drift) save(db, data, 'stale', 'system', 'Branch moved during verification. Review the recorded result only.')
      else if (passed) save(db, data, 'review', 'system', candidate
        ? 'Retest passed. Review the exact patch and evidence.' : 'Manual retest passed. No patch or PR was created.')
      else save(db, data, 'blocked', 'system', !reference
        ? 'No approved reference for this environment.' : 'Checks failed, changed visually or were incomplete.')
    })
  } catch (error) {
    const pending = withRepairs(dir, db => {
      const data = record(db, id)
      if (data.lease?.token !== token) return
      if (uncertain && data.pending) {
        save(db, data, 'unknown', 'system', 'Outcome unconfirmed. Recover checks the same job without resubmitting.')
        return data.pending
      }
      delete data.pending
      if (error instanceof Stale) save(db, data, 'stale', 'system', 'Branch, policy or evidence changed. Retest first.')
      else save(db, data, 'blocked', 'system', control.signal.aborted
        ? 'Access changed or execution stopped. Request a new attempt.' : problem)
    })
    if (signal.aborted && (pending === 'generating' || pending === 'testing')) {
      await (pending === 'generating' ? eve : sandbox).cancel(id, AbortSignal.timeout(5000)).catch(() => {})
    }
  } finally {
    clearInterval(timer)
    if (controllers.get(id) === control) controllers.delete(id)
  }
}
