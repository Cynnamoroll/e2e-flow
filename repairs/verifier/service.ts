import { createHash, timingSafeEqual } from 'node:crypto'
import { lstatSync, readFileSync, realpathSync } from 'node:fs'
import { createServer, type IncomingMessage } from 'node:http'
import { isAbsolute, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import type { Job, TestRequest, TestResult } from '../../server/team/repairs/contracts.ts'
import { authorized, execute, settings, type Settings, Unconfirmed } from './controller.ts'

type State = Job<TestResult>['state']
const hash = (value: string) => createHash('sha256').update(value).digest()

export function jobs(config: Settings, db: DatabaseSync, run = execute) {
  const scope = JSON.stringify([config.project, config.vercel.teamId, config.vercel.projectId])
  db.exec(`
    CREATE TABLE IF NOT EXISTS binding (id INTEGER PRIMARY KEY, scope TEXT NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS jobs (
      id TEXT PRIMARY KEY, digest TEXT NOT NULL, state TEXT NOT NULL, started INTEGER, holdUntil INTEGER, result TEXT
    ) STRICT;
  `)
  db.prepare('INSERT OR IGNORE INTO binding VALUES (1,?)').run(scope)
  if (db.prepare('SELECT scope FROM binding WHERE id=1').get()?.scope !== scope) throw new Error('Wrong verifier store')
  const active = new Map<string, AbortController>()
  const lookup = db.prepare('SELECT digest,state,result FROM jobs WHERE id=?')

  function status(id: string): Job<TestResult> {
    const job = lookup.get(id)
    if (!job || (job.state === 'pending' && !active.has(id))) return { state: 'missing' }
    if (job.state === 'complete') return { state: 'complete', result: JSON.parse(String(job.result)) }
    return { state: job.state as Exclude<State, 'complete'> }
  }

  async function start(request: TestRequest, controller: AbortController) {
    const { id } = request
    let state: State = 'failed'
    let result: string | null = null
    try {
      const value = await run(config, request, controller.signal)
      controller.signal.throwIfAborted()
      result = JSON.stringify(value)
      state = 'complete'
    } catch (error) {
      if (error instanceof Unconfirmed) state = 'missing'
      else if (controller.signal.aborted) state = 'cancelled'
    } finally {
      active.delete(id)
      db.prepare(`UPDATE jobs SET state=?, result=?, holdUntil=CASE WHEN ? THEN holdUntil ELSE NULL END
        WHERE id=?`).run(state, result, Number(state === 'missing'), id)
    }
  }

  function submit(input: unknown): Job<TestResult> {
    const request = authorized(config, input)
    const { id } = request
    const digest = hash(JSON.stringify(request)).toString('hex')
    const existing = lookup.get(id)
    if (existing) {
      if (existing.digest && digest !== existing.digest) throw new Error('Conflicting submission')
      return status(id)
    }
    // Persist the claim before provider I/O. Unknown outcomes hold a slot through the VM deadline.
    const now = Date.now()
    const hold = now + 2 * request.policy.seconds * 1000 + 10_000
    const admitted = !active.size && db.prepare(`INSERT INTO jobs(id,digest,state,started,holdUntil)
      SELECT ?,?, 'pending',?,? WHERE NOT EXISTS(SELECT 1 FROM jobs WHERE holdUntil > ?)
      AND (SELECT count(*) FROM jobs WHERE started > ?) < ?`)
      .run(id, digest, now, hold, now, now - 86_400_000, config.jobsPerDay).changes
    if (!admitted) {
      db.prepare("INSERT INTO jobs(id,digest,state) VALUES (?,?,'failed')").run(id, digest)
      return { state: 'failed' }
    }
    const controller = new AbortController()
    active.set(id, controller)
    void start(request, controller).catch(() => { console.error('Verifier outcome unavailable. Inspect private state.') })
    return { state: 'pending' }
  }
  function cancel(id: string) {
    db.prepare("INSERT OR IGNORE INTO jobs(id,digest,state) VALUES (?, '', 'cancelled')").run(id)
    active.get(id)?.abort()
    return status(id)
  }
  return { submit, status, cancel }
}

async function body(req: IncomingMessage) {
  if (req.headers['content-type'] !== 'application/json') throw new Error()
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    if ((size += chunk.length) > 400_000) throw new Error()
    chunks.push(chunk)
  }
  return JSON.parse(new TextDecoder('utf8', { fatal: true }).decode(Buffer.concat(chunks)))
}

export function service(config: Settings, db: DatabaseSync, run = execute) {
  const provider = jobs(config, db, run)
  const expected = hash(`Bearer ${config.token}`)
  return createServer({ requestTimeout: 10_000 }, async (req, res) => {
    res.setHeader('cache-control', 'no-store')
    res.setHeader('content-type', 'application/json')
    if (!timingSafeEqual(expected, hash(req.headers.authorization ?? ''))) {
      res.writeHead(401).end('{}')
      return
    }
    try {
      const id = z.uuidv4().parse(/^\/jobs\/([a-f0-9-]+)$/.exec(req.url ?? '')?.[1])
      let job: Job<TestResult>
      if (req.method === 'POST') {
        const value = await body(req)
        if (value.id !== id) throw new Error()
        job = provider.submit(value)
      } else if (req.method === 'GET') job = provider.status(id)
      else if (req.method === 'DELETE') job = provider.cancel(id)
      else throw new Error()
      res.end(JSON.stringify({ id, ...job }))
    } catch {
      res.writeHead(400).end('{}')
    }
  })
}

function privatePath(path: string, directory: boolean) {
  const info = lstatSync(path)
  if (!isAbsolute(path) || realpathSync(path) !== path || info.uid !== process.getuid?.() || info.mode & 0o077 ||
      (directory ? !info.isDirectory() : !info.isFile() || info.nlink !== 1 || info.size > 100_000)) throw new Error()
  return path
}

if (import.meta.main) {
  try {
    process.umask(0o077)
    const file = privatePath(process.env.FLOW_VERIFIER_FILE ?? '', false)
    const config = settings.parse(JSON.parse(readFileSync(file, 'utf8')))
    const dir = privatePath(process.env.FLOW_VERIFIER_DIR ?? '', true)
    const store = join(dir, 'jobs.sqlite')
    const stat = lstatSync(store, { throwIfNoEntry: false })
    if (stat && (!stat.isFile() || stat.nlink !== 1 || stat.mode & 0o077 || stat.uid !== process.getuid?.())) throw new Error()
    const db = new DatabaseSync(store)
    db.exec('PRAGMA locking_mode=EXCLUSIVE')
    service(config, db).listen(config.port, '127.0.0.1')
  } catch {
    console.error('Check private FLOW_VERIFIER_FILE, FLOW_VERIFIER_DIR and verifier configuration.')
    process.exitCode = 1
  }
}
