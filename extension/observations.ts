import { constants } from 'node:fs'
import { lstat, mkdir, open, readdir, realpath, unlink, writeFile } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import { defineEngine, type OperationContext } from 'e2e/engine'
import { surfaceOf, type Browser, type WebEngine, type WebFixtures } from '@e2e-dev/web'
import { digest } from './upload.ts'

type Web = WebEngine<'web', 'attempt'>
type Options = { enabled: boolean; allowedOrigins: readonly string[] }
type Observation = { action: string; screenshot?: string; error?: string }
const actions = ['Open', 'Back', 'Click', 'Double click', 'Tap', 'Check', 'Uncheck', 'Select'] as const
type Action = typeof actions[number]
const labels = new Map<string, Action>([
  ['tap', 'Click'], ['doubleTap', 'Double click'], ['check', 'Check'], ['uncheck', 'Uncheck'], ['selectOption', 'Select'],
])
const maxFrames = 23
const unavailable = 'Screenshot unavailable'

function origin(value: string) {
  const url = URL.parse(value)
  if (url && !url.username && !url.password && !url.hostname.includes('*') && (url.protocol === 'https:' ||
    (url.protocol === 'http:' && ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname)))) return url.origin
}

async function spool(projectRoot: string, runId: string, attemptId: string, create: boolean) {
  let dir = await realpath(projectRoot)
  for (const part of ['.e2e-flow', 'observations', digest(runId), digest(attemptId)]) {
    dir = join(dir, part)
    if (create) await mkdir(dir, { recursive: true, mode: 0o700 })
    if (!(await lstat(dir)).isDirectory()) throw new Error('Invalid observation directory')
  }
  return dir
}

async function png(path: string) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const info = await file.stat()
    if (!info.isFile() || info.nlink !== 1 || info.size > 4_000_000) return
    const bytes = await file.readFile()
    if (bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return bytes
  } finally {
    await file.close()
  }
}

export function observeWeb(engine: Web, options?: Options): Web {
  if (options?.enabled !== true) return engine
  const allowed = new Set<string>()
  for (const value of options.allowedOrigins) {
    const key = origin(value)
    if (!key || (value !== key && value !== `${key}/`)) throw new Error('Expected an exact HTTPS or loopback HTTP origin')
    allowed.add(key)
  }
  if (!allowed.size) throw new Error('At least one allowed origin is required')
  const live = surfaceOf(engine)
  if (!live) throw new Error('Expected a web() engine')
  let projectRoot: string, runId: string
  let current: { id: string; artifactsDir: string; count: number; pending?: unknown } | undefined

  async function capture(action: Action, context: OperationContext) {
    const attempt = current
    if (!attempt || attempt.pending || attempt.id !== context.attemptId || runId !== context.runId ||
      context.signal.aborted || attempt.count > maxFrames) return
    const index = ++attempt.count
    const dir = await spool(projectRoot, runId, attempt.id, true)
    const marker = (name: string) => writeFile(join(dir, name), '', { mode: 0o600, flag: 'wx' })
    if (index > maxFrames) return marker('limit')
    const prefix = `${index}-${action}-`
    const activePage = () => {
      try {
        return live!.context().pages().length ? live!.page() : undefined
      } catch (error) {
        // Web access can surface a pending route or dialog failure exactly once. Preserve it for e2e.
        attempt.pending = error
      }
    }
    try {
      const page = activePage()
      if (!page) return marker(prefix + 'unavailable')
      const consent = () => activePage() === page && !page.isClosed() &&
        page.frames().every(frame => allowed.has(origin(frame.url()) ?? ''))
      if (!consent()) return marker(prefix + 'denied')
      // Discard the frame even when navigation leaves and returns to a permitted origin mid-capture.
      let changed = false
      const invalidate = () => { changed = true }
      page.on('framenavigated', invalidate).on('frameattached', invalidate).on('framedetached', invalidate)
      try {
        const relative = await engine.artifacts!.screenshot('flow-observation', context)
        const path = resolve(attempt.artifactsDir, relative)
        if (!path.startsWith(resolve(attempt.artifactsDir) + sep)) return marker(prefix + 'unavailable')
        try {
          if (changed || !consent() || attempt !== current || context.signal.aborted) return marker(prefix + 'denied')
          const bytes = await png(path)
          if (!bytes) return marker(prefix + 'unavailable')
          await writeFile(join(dir, `${prefix}${digest(bytes)}.png`), bytes, { mode: 0o600, flag: 'wx' })
        } finally {
          await unlink(path).catch(() => {})
        }
      } finally {
        page.off('framenavigated', invalidate).off('frameattached', invalidate).off('framedetached', invalidate)
      }
    } catch {
      await marker(prefix + 'unavailable')
    }
  }

  async function after(operation: Promise<void>, action: Action | undefined, context: OperationContext) {
    await operation
    if (action) await capture(action, context).catch(() => {})
  }

  // Capabilities are computed by defineEngine, not part of its input contract.
  const { capabilities: _, ...delegate } = engine
  return defineEngine<WebFixtures, 'web', 'attempt'>({
    ...delegate, platform: 'web',
    fixtures: { browser: context => engine.fixtures!.browser(context) as Browser },
    async init(info) {
      await engine.init!(info)
      projectRoot = info.projectRoot
      runId = info.runId
    },
    async startAttempt(context) {
      await engine.startAttempt!(context)
      current = { id: context.attemptId, artifactsDir: context.artifactsDir, count: 0 }
    },
    async settleAttempt(context) {
      await engine.settleAttempt!(context)
      if (current?.pending) {
        const error = current.pending
        delete current.pending
        throw error
      }
    },
    async endAttempt(context) {
      current = undefined
      await engine.endAttempt!(context)
    },
    session: {
      ...engine.session,
      open: (url, context) => after(engine.session!.open!(url, context), 'Open', context),
      back: context => after(engine.session!.back!(context), 'Back', context),
    },
    perform: (ref, action, context) => after(engine.perform!(ref, action, context), labels.get(action.kind), context),
    performAt: (point, action, context) => after(engine.performAt!(point, action, context),
      action.kind === 'tap' ? 'Tap' : labels.get(action.kind), context),
  })
}

export async function collectObservations(projectRoot: string, attemptId: string, dir: string, runId: string): Promise<Observation[]> {
  if (!runId || !attemptId) return []
  const folder = await spool(projectRoot, runId, attemptId, false).catch(() => undefined)
  if (!folder) return []
  const names: string[] = await readdir(folder).catch(() => [])
  const rows: Observation[] = []
  for (let index = 1; index <= maxFrames; index++) {
    const entries = names.filter(name => name.startsWith(`${index}-`))
    if (entries.length !== 1) continue
    const name = entries[0]
    const [, action, value] = name.split('-')
    if (!actions.some(label => label === action) || name !== `${index}-${action}-${value}`) continue
    if (value === 'denied' || value === 'unavailable') {
      rows.push({ action, error: value === 'denied' ? 'Origin not approved or page changed' : unavailable })
    } else if (/^[0-9a-f]{64}\.png$/.test(value)) {
      try {
        const bytes = await png(join(folder, name))
        const screenshot = value.slice(0, -4)
        if (!bytes || digest(bytes) !== screenshot) throw new Error(unavailable)
        await writeFile(join(dir, value), bytes, { mode: 0o600, flag: 'wx' }).catch(async error => {
          if (error.code !== 'EEXIST') throw error
          const prior = await png(join(dir, value))
          if (!prior?.equals(bytes)) throw error
        })
        rows.push({ action, screenshot })
      } catch {
        rows.push({ action, error: unavailable })
      }
    }
  }
  if (names.includes('limit')) rows.push({ action: 'Capture limit', error: 'Additional observations omitted' })
  return rows
}
