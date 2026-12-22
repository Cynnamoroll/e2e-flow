import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { test, type JsonValue, type Screen } from 'e2e'
import { analyzeBrandDrift, analyzeLayoutTree, type LayoutNode } from '../shared/analyze.ts'
import { checkpointSchema, type AccessibilitySummary, type Brand, type BrandProfile, type Checkpoint, type Finding, type Motion } from '../shared/schema.ts'

export function observeMotion() {
  const host = window as Window & { __flowMotion?: Motion[] }
  if (host.__flowMotion) return
  const events = host.__flowMotion = [] as Motion[]
  const start = performance.now()
  function capture(event: Event) {
    if (!(event.target instanceof Element) || events.length >= 128) return
    const target = event.target
    const property = event instanceof AnimationEvent ? event.animationName
      : event instanceof TransitionEvent ? event.propertyName : ''
    for (const animation of target.getAnimations()) {
      if (!('animationName' in animation && animation.animationName === property)
        && !('transitionProperty' in animation && animation.transitionProperty === property)) continue
      const effect = animation.effect
      if (!(effect instanceof KeyframeEffect)) continue
      const timing = effect.getComputedTiming()
      const easing = effect.getKeyframes()[0]?.easing
      events.push({
        target: (target.getAttribute('data-flow') || target.id || target.localName).slice(0, 128),
        property: property.slice(0, 128),
        durationMs: Number(timing.duration),
        delayMs: timing.delay,
        easing: timing.easing === 'linear' ? easing || 'linear' : timing.easing || 'linear',
        startMs: Math.max(0, Math.round(Number(animation.startTime ?? performance.now()) - start)),
      })
      break
    }
  }
  document.addEventListener('animationstart', capture, true)
  document.addEventListener('transitionrun', capture, true)
}

type EvaluatableBrowser = {
  evaluate<T extends JsonValue, Arg extends JsonValue>(
    fn: (arg: Arg) => T | Promise<T>,
    arg: Arg,
  ): Promise<T>
}

export type CheckpointScreen =
  | Screen
  | {
    readonly tree?: () => Promise<string>
    readonly observe?: () => Promise<{ root?: LayoutNode; viewport?: { width: number; height: number } } | LayoutNode>
  }

export type CheckpointFixtures = {
  app: { screenshot(label: string): Promise<string> }
  browser?: EvaluatableBrowser
  screen?: CheckpointScreen
}

export type CheckpointOptions = Pick<Checkpoint, 'screenId' | 'action'> & {
  selector?: string
  verify?: () => Promise<void>
  layout?: LayoutNode | readonly LayoutNode[]
  viewport?: { width: number; height: number }
  brandProfile?: BrandProfile
}

interface WebProbeResult {
  brand: Brand | null
  motion: Motion[] | null
  viewport: { width: number; height: number }
  truncated: boolean
  brokenImages?: Array<{ path: string; x: number; y: number; width: number; height: number }>
  overflows?: Array<{
    tag: string
    axis: 'horizontal' | 'vertical' | 'both'
    scrollWidth: number
    clientWidth: number
    scrollHeight: number
    clientHeight: number
    x: number
    y: number
    width: number
    height: number
  }>
  layout?: LayoutNode[]
}

function round2(n: number) {
  return Math.round(n * 100) / 100
}

function redactImagePath(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return ''
  const parsed = URL.parse(trimmed, 'http://localhost')
  if (parsed) return parsed.pathname.slice(0, 256)
  return trimmed.split(/[?#]/, 1)[0].slice(0, 256)
}

function buildDomFindings(probe: WebProbeResult): Finding[] {
  const findings: Finding[] = []
  let brokenCount = 0
  for (const img of probe.brokenImages ?? []) {
    brokenCount++
    const safePath = redactImagePath(img.path) || `image #${brokenCount}`
    findings.push({
      id: `dom-broken-image-${brokenCount}`,
      source: 'deterministic',
      category: 'failing-ui',
      severity: 'issue',
      title: `Broken image ${safePath.slice(0, 80)}`.slice(0, 1024),
      detail: `Image element failed to load (${safePath}).`.slice(0, 4096),
      box: { x: round2(img.x), y: round2(img.y), width: Math.max(0, round2(img.width)), height: Math.max(0, round2(img.height)), unit: 'px' },
      rule: 'broken-image',
    })
  }
  let overflowCount = 0
  for (const item of probe.overflows ?? []) {
    overflowCount++
    const detail = item.axis === 'vertical'
      ? `Element ${item.tag} #${overflowCount} overflows vertically (${item.scrollHeight}px content inside ${item.clientHeight}px box with hidden overflow).`
      : item.axis === 'both'
        ? `Element ${item.tag} #${overflowCount} overflows horizontally (${item.scrollWidth}px/${item.clientWidth}px) and vertically (${item.scrollHeight}px/${item.clientHeight}px) with hidden overflow.`
        : `Element ${item.tag} #${overflowCount} overflows horizontally (${item.scrollWidth}px content inside ${item.clientWidth}px box with hidden overflow).`
    findings.push({
      id: `dom-text-overflow-${overflowCount}`,
      source: 'deterministic',
      category: 'failing-ui',
      severity: 'issue',
      title: `Clipped overflow in ${item.tag} #${overflowCount}`.slice(0, 1024),
      detail: detail.slice(0, 4096),
      box: { x: round2(item.x), y: round2(item.y), width: Math.max(0, round2(item.width)), height: Math.max(0, round2(item.height)), unit: 'px' },
      rule: 'text-overflow',
    })
  }
  if (probe.layout?.length) {
    findings.push(...analyzeLayoutTree(probe.layout, probe.viewport))
  }
  return findings
}

const INTERACTIVE_ROLES = new Set([
  'button', 'link', 'textbox', 'searchbox', 'checkbox', 'radio', 'combobox',
  'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'switch', 'slider', 'spinbutton',
])

function summarizeAccessibilityTree(root: LayoutNode | readonly LayoutNode[], alreadyTruncated = false): AccessibilitySummary {
  const roots = Array.isArray(root) ? root : [root]
  let nodeCount = 0
  let interactiveCount = 0
  const roleSet = new Set<string>()
  let rolesTruncated = alreadyTruncated

  function walk(node: LayoutNode) {
    if (node.states?.hidden === true) return
    nodeCount++
    const role = node.role?.trim().toLowerCase()
    if (role) {
      if (INTERACTIVE_ROLES.has(role)) interactiveCount++
      if (roleSet.size < 32) roleSet.add(role)
      else if (!roleSet.has(role)) rolesTruncated = true
    }
    if (node.children) {
      for (const child of node.children) walk(child)
    }
  }

  for (const item of roots) walk(item)
  return {
    nodeCount,
    interactiveCount,
    roles: Array.from(roleSet),
    ...(rolesTruncated ? { truncated: true } : {}),
  }
}

function parseScreenTree(text: string): LayoutNode[] {
  const roots: LayoutNode[] = []
  const stack: Array<{ indent: number; node: { role: string; states?: { hidden?: boolean; disabled?: boolean }; children: LayoutNode[] } }> = []
  for (const line of text.split('\n')) {
    const match = /^(\s*)#\S+\s+([a-zA-Z0-9_-]+)/.exec(line)
    if (!match) continue
    const indent = match[1].length
    const role = match[2]
    const hidden = /\[[^\]]*\bhidden\b[^\]]*\]/.test(line)
    const disabled = /\[[^\]]*\bdisabled\b[^\]]*\]/.test(line)
    const node: { role: string; states?: { hidden?: boolean; disabled?: boolean }; children: LayoutNode[] } = {
      role,
      ...(hidden || disabled ? { states: { ...(hidden ? { hidden: true } : {}), ...(disabled ? { disabled: true } : {}) } } : {}),
      children: [],
    }
    while (stack.length && stack[stack.length - 1].indent >= indent) stack.pop()
    if (stack.length) stack[stack.length - 1].node.children.push(node)
    else roots.push(node)
    stack.push({ indent, node })
  }
  return roots
}

async function runStep<T>(title: string, body: () => Promise<T>): Promise<T> {
  try {
    return await test.step(title, body)
  } catch (error) {
    if (error instanceof Error && error.name === 'CollectionError') {
      return body()
    }
    throw error
  }
}

export async function checkpoint({ browser, app, screen }: CheckpointFixtures, name: string, options: string | CheckpointOptions = {}) {
  const { selector = '[data-flow]', screenId, action, verify, layout, viewport: explicitViewport, brandProfile } = typeof options === 'string'
    ? { selector: options } : options
  const point = checkpointSchema.safeParse({ name, screenId, action })
  if (!point.success) throw new Error('Invalid checkpoint name, screenId or action')
  const id = randomUUID()
  await runStep(`flow:${id}`, async () => {
    const findings: Finding[] = []
    let probePayload: Record<string, unknown>

    if (typeof browser?.evaluate === 'function') {
      const raw = await browser.evaluate((query: string) => {
        const isHidden = (el: Element): boolean => {
          const style = getComputedStyle(el)
          if (style.display === 'none' || style.visibility === 'hidden' || el.hasAttribute('hidden')) return true
          if (el instanceof HTMLElement && el.localName !== 'body' && el.localName !== 'html' &&
              el.offsetParent === null && style.position !== 'fixed') return true
          return false
        }

        const safePathname = (rawUrl: string): string => {
          try {
            const url = new URL(rawUrl, location.href)
            if (url.protocol === 'https:' || url.protocol === 'http:') return url.pathname.slice(0, 256)
            return ''
          } catch {
            return ''
          }
        }

        const colors: string[] = [], fonts: string[] = [], logos: string[] = []
        const nodes = [...document.querySelectorAll(query)]
        for (const node of nodes.slice(0, 64)) {
          const style = getComputedStyle(node)
          colors.push(style.color, style.backgroundColor)
          fonts.push(`${style.fontWeight} ${style.fontSize}/${style.lineHeight} ${style.fontFamily}`)
          if (node instanceof HTMLImageElement && node.currentSrc) {
            const pathname = safePathname(node.currentSrc)
            if (pathname) logos.push(pathname)
          }
        }
        const motion = (window as Window & { __flowMotion?: Motion[] }).__flowMotion?.splice(0)

        const brokenImages: Array<{ path: string; x: number; y: number; width: number; height: number }> = []
        for (const img of [...document.querySelectorAll('img')].slice(0, 128)) {
          if (isHidden(img)) continue
          // Only flag completed images with a resolved currentSrc that failed to decode.
          if (img.complete && img.naturalWidth === 0 && Boolean(img.currentSrc)) {
            const r = img.getBoundingClientRect()
            brokenImages.push({
              path: safePathname(img.currentSrc),
              x: r.x, y: r.y, width: Math.max(0, r.width), height: Math.max(0, r.height),
            })
          }
        }

        const overflows: Array<{
          tag: string
          axis: 'horizontal' | 'vertical' | 'both'
          scrollWidth: number
          clientWidth: number
          scrollHeight: number
          clientHeight: number
          x: number
          y: number
          width: number
          height: number
        }> = []
        for (const el of [...document.querySelectorAll('button, a, h1, h2, h3, h4, h5, h6, p, span, label, li, td, th, [data-flow]')].slice(0, 256)) {
          if (isHidden(el)) continue
          const style = getComputedStyle(el)
          const horiz = (style.overflowX === 'hidden' || style.overflow === 'hidden') &&
            el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 2
          const vert = (style.overflowY === 'hidden' || style.overflow === 'hidden') &&
            el.clientHeight > 0 && el.scrollHeight > el.clientHeight + 2
          if (!horiz && !vert) continue
          const text = (el.textContent || '').trim()
          if (!text) continue
          const r = el.getBoundingClientRect()
          overflows.push({
            tag: el.localName,
            axis: horiz && vert ? 'both' : vert ? 'vertical' : 'horizontal',
            scrollWidth: el.scrollWidth,
            clientWidth: el.clientWidth,
            scrollHeight: el.scrollHeight,
            clientHeight: el.clientHeight,
            x: r.x, y: r.y, width: Math.max(0, r.width), height: Math.max(0, r.height),
          })
        }

        const roleOf = (el: Element): string => {
          const aria = el.getAttribute('role')
          if (aria) return aria
          const tag = el.localName
          if (tag === 'button') return 'button'
          if (tag === 'a' && el.hasAttribute('href')) return 'link'
          if (tag === 'textarea') return 'textbox'
          if (tag === 'select') return 'combobox'
          if (tag === 'input') {
            const type = (el.getAttribute('type') || 'text').toLowerCase()
            if (type === 'checkbox') return 'checkbox'
            if (type === 'radio') return 'radio'
            if (type === 'range') return 'slider'
            if (type === 'button' || type === 'submit' || type === 'reset') return 'button'
            return 'textbox'
          }
          return tag
        }

        const tracked = [...document.querySelectorAll('button, a[href], input, textarea, select, [role], [data-flow]')].slice(0, 128)
        type DomNode = {
          role: string
          states: { hidden: boolean; disabled: boolean }
          rect: { x: number; y: number; width: number; height: number }
          children: DomNode[]
        }
        const byElement = new Map<Element, DomNode>()
        for (const el of tracked) {
          const hidden = isHidden(el)
          const r = el.getBoundingClientRect()
          byElement.set(el, {
            role: roleOf(el),
            states: { hidden, disabled: (el as HTMLButtonElement).disabled === true || el.getAttribute('aria-disabled') === 'true' },
            rect: { x: r.x, y: r.y, width: r.width, height: r.height },
            children: [],
          })
        }
        const domRoots: DomNode[] = []
        for (const [el, node] of byElement) {
          let parent = el.parentElement
          let attached = false
          while (parent) {
            const owner = byElement.get(parent)
            if (owner) {
              owner.children.push(node)
              attached = true
              break
            }
            parent = parent.parentElement
          }
          if (!attached) domRoots.push(node)
        }

        return {
          brand: nodes.length ? { colors, fonts, logos } : null,
          motion: motion ?? null,
          viewport: { width: innerWidth, height: innerHeight },
          truncated: nodes.length > 64 || motion?.length === 128,
          brokenImages,
          overflows,
          layout: domRoots,
        } as unknown as JsonValue
      }, selector)

      const data = raw as unknown as WebProbeResult
      const viewport = explicitViewport ?? data.viewport
      findings.push(...buildDomFindings({ ...data, viewport }))
      if (layout) findings.push(...analyzeLayoutTree(layout, viewport))
      findings.push(...analyzeBrandDrift(data.brand ?? undefined, brandProfile))

      probePayload = {
        ...point.data,
        probeMode: 'web',
        brand: data.brand,
        motion: data.motion,
        viewport,
        truncated: data.truncated,
        ...(findings.length ? { findings } : {}),
      }
    } else {
      let observedLayout = layout
      let viewport = explicitViewport
      let accessibilitySummary: AccessibilitySummary | undefined
      if (!observedLayout && screen) {
        if ('observe' in screen && typeof screen.observe === 'function') {
          const snapshot = await screen.observe().catch(() => undefined)
          if (snapshot && typeof snapshot === 'object') {
            if ('root' in snapshot && snapshot.root) {
              observedLayout = snapshot.root
              viewport ??= snapshot.viewport
            } else {
              observedLayout = snapshot as LayoutNode
            }
          }
        } else if ('tree' in screen && typeof screen.tree === 'function') {
          const text = await screen.tree().catch(() => undefined)
          if (typeof text === 'string' && text.trim()) {
            const parsed = parseScreenTree(text)
            if (parsed.length) observedLayout = parsed
          }
        }
      }
      if (observedLayout) {
        accessibilitySummary = summarizeAccessibilityTree(observedLayout)
        findings.push(...analyzeLayoutTree(observedLayout, viewport))
      }
      findings.push(...analyzeBrandDrift(undefined, brandProfile))

      probePayload = {
        ...point.data,
        probeMode: 'native',
        brand: null,
        motion: null,
        viewport: viewport ?? null,
        ...(accessibilitySummary ? { accessibilitySummary } : {}),
        truncated: false,
        ...(findings.length ? { findings } : {}),
      }
    }

    await mkdir('.e2e-flow/probes', { recursive: true })
    await writeFile(`.e2e-flow/probes/${id}.json`, JSON.stringify(probePayload), { mode: 0o600 })
    await app.screenshot('flow-checkpoint')
    await verify?.()
  })
}
