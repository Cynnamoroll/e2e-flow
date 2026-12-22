import { createRequire } from 'node:module'
import { lstat, mkdir, readdir, realpath, unlink, writeFile } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import { defineEngine, isEngineHandle, type Engine, type EngineAttemptContext, type EngineCleanupContext, type EngineHandle, type EngineInitInfo, type LocatorAction, type NodeRef, type OperationContext, type PointerAction, type SemanticNode, type ViewportPoint } from 'e2e/engine'
import type { Browser, WebEngine, WebFixtures } from '@e2e-dev/web'
import { analyzeLayoutTree } from '../shared/analyze.ts'
import { findingSchema, type Finding } from '../shared/schema.ts'
import { digest } from './upload.ts'
import { bundleImages, evidenceFile, png } from './evidence.ts'

const require = createRequire(import.meta.url)

type PlaywrightSurface = {
  context(): { pages(): readonly unknown[] }
  page(): {
    isClosed(): boolean
    frames(): readonly { url(): string }[]
    on(event: string, listener: () => void): unknown
    off(event: string, listener: () => void): unknown
  }
}

function loadWebSurfaceSync(engine: unknown): PlaywrightSurface | undefined {
  try {
    const mod = require('@e2e-dev/web/engine') as { surfaceOf?: (target: unknown) => PlaywrightSurface | undefined }
    return mod.surfaceOf?.(engine)
  } catch {
    return undefined
  }
}

async function loadWebSurfaceAsync(engine: unknown): Promise<PlaywrightSurface | undefined> {
  try {
    const mod = await import('@e2e-dev/web/engine') as { surfaceOf?: (target: unknown) => PlaywrightSurface | undefined }
    return mod.surfaceOf?.(engine)
  } catch {
    return undefined
  }
}

// Inspect every node regardless of hidden state, matching @e2e-dev/core masking rules.
function hasSecureNode(node: SemanticNode | undefined): boolean {
  if (!node) return false
  if (node.states?.secure === true) return true
  return !!node.children?.some(child => hasSecureNode(child))
}

type Web = WebEngine<'web', 'attempt'>
type Options = { enabled: boolean; allowedOrigins: readonly string[] }
export type ObserveEngineOptions = {
  enabled?: boolean
  allowedOrigins?: readonly string[]
  analyzeLayout?: boolean
}
type Observation = { action: string; screenshot?: string; viewport?: { width: number; height: number }; error?: string }
const actions = [
  'Open', 'Back', 'Click', 'Double click', 'Tap', 'Secondary tap',
  'Hover', 'Fill', 'Clear', 'Type', 'Press', 'Swipe', 'Scroll',
  'Check', 'Uncheck', 'Select', 'Focus',
] as const
type Action = typeof actions[number]
const webLabels = new Map<string, Action>([
  ['tap', 'Click'], ['doubleTap', 'Double click'], ['check', 'Check'], ['uncheck', 'Uncheck'], ['selectOption', 'Select'],
])
const enginePerformLabels = new Map<string, Action>([
  ['tap', 'Click'],
  ['doubleTap', 'Double click'],
  ['secondaryTap', 'Secondary tap'],
  ['longPress', 'Tap'],
  ['hover', 'Hover'],
  ['fill', 'Fill'],
  ['clear', 'Clear'],
  ['press', 'Press'],
  ['swipe', 'Swipe'],
  ['scrollTo', 'Scroll'],
  ['scrollIntoView', 'Scroll'],
  ['scroll', 'Scroll'],
  ['check', 'Check'],
  ['uncheck', 'Uncheck'],
  ['selectOption', 'Select'],
  ['focus', 'Focus'],
])
const pointerLabels = new Map<string, Action>([
  ['tap', 'Tap'],
  ['doubleTap', 'Double click'],
  ['secondaryTap', 'Secondary tap'],
  ['longPress', 'Tap'],
  ['hover', 'Hover'],
  ['swipe', 'Swipe'],
  ['swipeTo', 'Swipe'],
])
const maxFrames = 23
const unavailable = 'Screenshot unavailable'

function origin(value: string) {
  const url = URL.parse(value)
  if (url && !url.username && !url.password && !url.hostname.includes('*') && (url.protocol === 'https:' ||
    (url.protocol === 'http:' && ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname)))) return url.origin
}

function parseAllowedOrigins(origins: readonly string[]) {
  const allowed = new Set<string>()
  for (const value of origins) {
    const key = origin(value)
    if (!key || (value !== key && value !== `${key}/`)) throw new Error('Expected an exact HTTPS or loopback HTTP origin')
    allowed.add(key)
  }
  if (!allowed.size) throw new Error('At least one allowed origin is required')
  return allowed
}

function isMobilePlatform(platform?: string) {
  const normalized = platform?.trim().toLowerCase()
  return normalized === 'ios' || normalized === 'android' || normalized === 'mobile'
}

function isPngBytes(bytes: Uint8Array) {
  return bytes.length >= 45 && Buffer.from(bytes.subarray(0, 16)).toString('hex') === '89504e470d0a1a0a0000000d49484452'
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

export function observeWeb(engine: Web, options?: Options): Web {
  if (options?.enabled !== true) return engine
  const allowed = parseAllowedOrigins(options.allowedOrigins)
  if (!engine || engine.platform !== 'web' || !engine.artifacts?.screenshot || !engine.fixtures?.browser) {
    throw new Error('Expected a web() engine')
  }
  let live = loadWebSurfaceSync(engine)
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
        return live && live.context().pages().length ? live.page() : undefined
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
      page.on('framenavigated', invalidate)
      page.on('frameattached', invalidate)
      page.on('framedetached', invalidate)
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
        page.off('framenavigated', invalidate)
        page.off('frameattached', invalidate)
        page.off('framedetached', invalidate)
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
      live ??= await loadWebSurfaceAsync(engine)
      if (!live) throw new Error('Expected a web() engine')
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
    perform: (ref, action, context) => after(engine.perform!(ref, action, context), webLabels.get(action.kind), context),
    performAt: (point, action, context) => after(engine.performAt!(point, action, context),
      action.kind === 'tap' ? 'Tap' : webLabels.get(action.kind), context),
  })
}

export function observeEngine<E extends Partial<Engine>>(engine: E, options?: ObserveEngineOptions): E {
  if (options?.enabled === false) return engine
  const isWebEngine = engine.platform?.trim().toLowerCase() === 'web'
  let live = isWebEngine ? loadWebSurfaceSync(engine) : undefined
  if ((isWebEngine || live) && options?.allowedOrigins === undefined) {
    throw new Error('At least one allowed origin is required for web engines')
  }
  const allowed = options?.allowedOrigins !== undefined ? parseAllowedOrigins(options.allowedOrigins) : undefined

  let projectRoot: string | undefined
  let runId: string | undefined
  let current: { id: string; artifactsDir: string; count: number; lastUrl?: string; pending?: unknown } | undefined
  const analyzeLayout = options?.analyzeLayout !== false

  async function spoolFindings(dir: string, index: number, findings: readonly Finding[]) {
    if (!findings.length) return
    await writeFile(join(dir, `findings-${index}.json`), JSON.stringify(findings), { mode: 0o600, flag: 'wx' }).catch(() => {})
  }

  async function spoolMeta(dir: string, index: number, viewport?: { width: number; height: number }) {
    if (!viewport || !Number.isFinite(viewport.width) || !Number.isFinite(viewport.height)) return
    const width = Math.round(viewport.width)
    const height = Math.round(viewport.height)
    if (width <= 0 || height <= 0) return
    await writeFile(join(dir, `meta-${index}.json`), JSON.stringify({ viewport: { width, height } }), { mode: 0o600, flag: 'wx' }).catch(() => {})
  }

  async function capture(action: Action, context: OperationContext) {
    const attempt = current
    if (!attempt || attempt.pending || !projectRoot || !runId || attempt.id !== context.attemptId ||
      runId !== context.runId || context.signal.aborted || attempt.count > maxFrames) return
    const index = ++attempt.count
    const dir = await spool(projectRoot, runId, attempt.id, true)
    const marker = (name: string) => writeFile(join(dir, name), '', { mode: 0o600, flag: 'wx' })
    if (index > maxFrames) return marker('limit')
    const prefix = `${index}-${action}-`

    let screenshotHash: string | undefined
    let verifiedSnapshot: Awaited<ReturnType<NonNullable<Engine['observe']>>> | undefined

    const liveSurface = live
    if (liveSurface && allowed) {
      const activePage = () => {
        try {
          return liveSurface.context().pages().length ? liveSurface.page() : undefined
        } catch (error) {
          attempt.pending = error
        }
      }
      try {
        const page = activePage()
        if (!page) return marker(prefix + 'unavailable')
        const consent = () => activePage() === page && !page.isClosed() &&
          page.frames().every(frame => allowed.has(origin(frame.url()) ?? ''))
        if (!consent()) return marker(prefix + 'denied')
        let changed = false
        const invalidate = () => { changed = true }
        page.on('framenavigated', invalidate)
        page.on('frameattached', invalidate)
        page.on('framedetached', invalidate)
        try {
          if (!engine.artifacts?.screenshot) return marker(prefix + 'unavailable')
          const relative = await engine.artifacts.screenshot('flow-observation', context)
          const path = resolve(attempt.artifactsDir, relative)
          if (!path.startsWith(resolve(attempt.artifactsDir) + sep)) return marker(prefix + 'unavailable')
          try {
            if (changed || !consent() || attempt !== current || context.signal.aborted) return marker(prefix + 'denied')
            const bytes = await png(path)
            if (!bytes) return marker(prefix + 'unavailable')
            screenshotHash = digest(bytes)
            await writeFile(join(dir, `${prefix}${screenshotHash}.png`), bytes, { mode: 0o600, flag: 'wx' })
          } finally {
            await unlink(path).catch(() => {})
          }
        } finally {
          page.off('framenavigated', invalidate)
          page.off('frameattached', invalidate)
          page.off('framedetached', invalidate)
        }
      } catch {
        await marker(prefix + 'unavailable')
        return
      }
    } else {
      try {
        if (allowed && attempt.lastUrl && !allowed.has(origin(attempt.lastUrl) ?? '')) {
          await marker(prefix + 'denied')
          return
        }
        if (engine.artifacts?.screenshot) {
          // On non-Playwright web engines with an allowlist, verify live location before retaining any PNG.
          if (allowed) {
            if (typeof engine.observe !== 'function') {
              await marker(prefix + 'denied')
              return
            }
            const preSnap = await engine.observe(context).catch(() => undefined)
            if (!preSnap?.location || !allowed.has(origin(preSnap.location) ?? '')) {
              await marker(prefix + 'denied')
              return
            }
          }
          const relative = await engine.artifacts.screenshot('flow-observation', context)
          const path = resolve(attempt.artifactsDir, relative)
          if (!path.startsWith(resolve(attempt.artifactsDir) + sep)) {
            await marker(prefix + 'unavailable')
            return
          }
          try {
            if (attempt !== current || context.signal.aborted) {
              await marker(prefix + 'denied')
              return
            }
            if (allowed) {
              verifiedSnapshot = await engine.observe!(context).catch(() => undefined)
              if (!verifiedSnapshot?.location || !allowed.has(origin(verifiedSnapshot.location) ?? '')) {
                await marker(prefix + 'denied')
                return
              }
            }
            const bytes = await png(path)
            if (!bytes) {
              await marker(prefix + 'unavailable')
              return
            }
            screenshotHash = digest(bytes)
            await writeFile(join(dir, `${prefix}${screenshotHash}.png`), bytes, { mode: 0o600, flag: 'wx' })
          } finally {
            await unlink(path).catch(() => {})
          }
        } else if (typeof engine.observe === 'function') {
          const snap = await engine.observe(context, { pixels: true }).catch(() => undefined)
          if (allowed && (!snap?.location || !allowed.has(origin(snap.location) ?? ''))) {
            await marker(prefix + 'denied')
            return
          }
          // Fail closed on raw pixels unless a complete, non-truncated tree proves no secure nodes exist (including hidden ones).
          const pixelsSafe = !!snap?.root && !snap.treeUnavailable && !snap.truncated && !hasSecureNode(snap.root)
          if (pixelsSafe && snap?.pixels?.data && isPngBytes(snap.pixels.data)) {
            const bytes = Buffer.from(snap.pixels.data)
            screenshotHash = digest(bytes)
            await writeFile(join(dir, `${prefix}${screenshotHash}.png`), bytes, { mode: 0o600, flag: 'wx' })
            await spoolMeta(dir, index, snap.viewport)
          } else {
            await marker(prefix + 'unavailable')
          }
          if (analyzeLayout && snap?.root && !snap.treeUnavailable) {
            const findings = analyzeLayoutTree(snap.root, snap.viewport, screenshotHash)
            await spoolFindings(dir, index, findings)
          }
          return
        } else {
          await marker(prefix + 'unavailable')
          return
        }
      } catch {
        await marker(prefix + 'unavailable')
        return
      }
    }

    if (typeof engine.observe === 'function' && !context.signal.aborted) {
      const snap = verifiedSnapshot ?? await engine.observe(context).catch(() => undefined)
      if (snap?.root && !snap.treeUnavailable) {
        if (allowed && !live && (!snap.location || !allowed.has(origin(snap.location) ?? ''))) return
        if (screenshotHash) await spoolMeta(dir, index, snap.viewport)
        if (analyzeLayout) {
          const findings = analyzeLayoutTree(snap.root, snap.viewport, screenshotHash)
          await spoolFindings(dir, index, findings)
        }
      }
    }
  }

  async function after(operation: Promise<void>, action: Action | undefined, context: OperationContext) {
    await operation
    if (action) await capture(action, context).catch(() => {})
  }

  const performLabel = (kind: string): Action | undefined => {
    if (kind === 'tap') return isMobilePlatform(engine.platform) ? 'Tap' : 'Click'
    return enginePerformLabels.get(kind)
  }

  const { capabilities: _, ...delegate } = engine as Partial<EngineHandle>
  const wrapped: Record<string, unknown> = {
    ...delegate,
    async init(info: EngineInitInfo) {
      if (isWebEngine && !live) live = await loadWebSurfaceAsync(engine)
      await engine.init?.(info)
      projectRoot = info.projectRoot
      runId = info.runId
    },
    async startAttempt(context: EngineAttemptContext) {
      await engine.startAttempt?.(context)
      current = { id: context.attemptId, artifactsDir: context.artifactsDir, count: 0 }
    },
    async settleAttempt(context: EngineCleanupContext) {
      await engine.settleAttempt?.(context)
      if (current?.pending) {
        const error = current.pending
        delete current.pending
        throw error
      }
    },
    async endAttempt(context: EngineCleanupContext) {
      current = undefined
      await engine.endAttempt?.(context)
    },
  }

  if (engine.session) {
    const rawSession = engine.session as Record<string, unknown>
    const session: Record<string, unknown> = { ...engine.session }
    if (engine.session.open) {
      const origOpen = engine.session.open.bind(engine.session)
      session.open = (url: string, context: OperationContext) => {
        if (current) current.lastUrl = url
        return after(origOpen(url, context), 'Open', context)
      }
    }
    if (engine.session.openLink) {
      const origOpenLink = engine.session.openLink.bind(engine.session)
      session.openLink = (url: string, context: OperationContext) => {
        if (current) current.lastUrl = url
        return after(origOpenLink(url, context), 'Open', context)
      }
    }
    if (typeof rawSession.navigate === 'function') {
      const origNavigate = rawSession.navigate.bind(engine.session) as (url: string, context: OperationContext) => Promise<void>
      session.navigate = (url: string, context: OperationContext) => {
        if (current) current.lastUrl = url
        return after(origNavigate(url, context), 'Open', context)
      }
    }
    if (engine.session.back) {
      const origBack = engine.session.back.bind(engine.session)
      session.back = (context: OperationContext) => after(origBack(context), 'Back', context)
    }
    wrapped.session = session
  }

  if (engine.perform) {
    const origPerform = engine.perform.bind(engine)
    wrapped.perform = (ref: NodeRef, action: LocatorAction, context: OperationContext) =>
      after(origPerform(ref, action, context), performLabel(action.kind), context)
  }

  if (engine.performAt) {
    const origPerformAt = engine.performAt.bind(engine)
    wrapped.performAt = (point: ViewportPoint, action: PointerAction, context: OperationContext) =>
      after(origPerformAt(point, action, context), pointerLabels.get(action.kind), context)
  }

  if (engine.keyboard) {
    const origKeyboard = engine.keyboard
    wrapped.keyboard = {
      ...origKeyboard,
      type: (text: string, opts: { readonly replace: boolean }, context: OperationContext) =>
        after(origKeyboard.type(text, opts, context), 'Type', context),
      press: (key: string, context: OperationContext) =>
        after(origKeyboard.press(key, context), 'Press', context),
    }
  }

  if (isEngineHandle(engine)) {
    return defineEngine(wrapped as unknown as Engine) as unknown as E
  }
  return wrapped as E
}

export async function collectObservations(projectRoot: string, attemptId: string, dir: string, runId: string,
  images = bundleImages(dir)): Promise<Observation[]> {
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
        await images.retain(bytes, screenshot)
        let viewport: { width: number; height: number } | undefined
        if (names.includes(`meta-${index}.json`)) {
          try {
            const metaBytes = await evidenceFile(join(folder, `meta-${index}.json`))
            const parsed = metaBytes ? JSON.parse(metaBytes.toString()) as { viewport?: { width?: unknown; height?: unknown } } : undefined
            const w = parsed?.viewport?.width
            const h = parsed?.viewport?.height
            if (typeof w === 'number' && typeof h === 'number' && Number.isInteger(w) && Number.isInteger(h) && w > 0 && h > 0) {
              viewport = { width: w, height: h }
            }
          } catch {
            // Ignore malformed observation metadata.
          }
        }
        rows.push({ action, screenshot, ...(viewport ? { viewport } : {}) })
      } catch {
        rows.push({ action, error: unavailable })
      }
    }
  }
  if (names.includes('limit')) rows.push({ action: 'Capture limit', error: 'Additional observations omitted' })
  return rows
}

export async function collectObservationFindings(projectRoot: string, attemptId: string, runId: string): Promise<Finding[]> {
  if (!runId || !attemptId) return []
  const folder = await spool(projectRoot, runId, attemptId, false).catch(() => undefined)
  if (!folder) return []
  const names: string[] = await readdir(folder).catch(() => [])
  const findings: Finding[] = []
  for (let index = 1; index <= maxFrames; index++) {
    const file = `findings-${index}.json`
    if (!names.includes(file)) continue
    try {
      const bytes = await evidenceFile(join(folder, file))
      if (!bytes) continue
      const parsed: unknown = JSON.parse(bytes.toString())
      if (!Array.isArray(parsed)) continue
      for (const item of parsed) {
        const validated = findingSchema.safeParse(item)
        if (validated.success) findings.push(validated.data)
      }
    } catch {
      // Ignore malformed finding spool files.
    }
  }
  return findings
}
