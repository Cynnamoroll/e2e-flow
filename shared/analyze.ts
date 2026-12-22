import { hashSchema, type Brand, type BrandProfile, type Finding, type Run, type Verdict } from './schema.ts'

export interface LayoutRect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export interface LayoutNode {
  readonly role?: string
  readonly name?: string
  readonly text?: string
  readonly states?: Readonly<Partial<{
    readonly hidden?: boolean
    readonly disabled?: boolean
  } & Record<string, boolean | undefined>>>
  readonly rect?: LayoutRect
  readonly children?: readonly LayoutNode[]
}

const INTERACTIVE_ROLES = new Set([
  'button', 'link', 'textbox', 'searchbox', 'checkbox', 'radio', 'combobox',
  'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'switch', 'slider', 'spinbutton',
])

const CONTENT_ROLES = new Set([
  'image', 'img', 'heading', 'text', 'paragraph', 'status', 'alert', 'figure',
  'article', 'listitem', 'cell', 'gridcell', 'label',
])

const MIN_OVERLAP_PX = 8
const MIN_OVERLAP_RATIO = 0.15
const VIEWPORT_CLIP_TOLERANCE_PX = 4
const MAX_CANDIDATES = 500
const MAX_OVERLAP_FINDINGS = 50

const NAMED_COLORS: Record<string, string> = {
  transparent: 'rgba(0,0,0,0)',
  black: 'rgba(0,0,0,1)',
  white: 'rgba(255,255,255,1)',
  red: 'rgba(255,0,0,1)',
  green: 'rgba(0,128,0,1)',
  blue: 'rgba(0,0,255,1)',
  yellow: 'rgba(255,255,0,1)',
  cyan: 'rgba(0,255,255,1)',
  aqua: 'rgba(0,255,255,1)',
  magenta: 'rgba(255,0,255,1)',
  fuchsia: 'rgba(255,0,255,1)',
  gray: 'rgba(128,128,128,1)',
  grey: 'rgba(128,128,128,1)',
  silver: 'rgba(192,192,192,1)',
  maroon: 'rgba(128,0,0,1)',
  olive: 'rgba(128,128,0,1)',
  lime: 'rgba(0,255,0,1)',
  teal: 'rgba(0,128,128,1)',
  navy: 'rgba(0,0,128,1)',
  purple: 'rgba(128,0,128,1)',
  orange: 'rgba(255,165,0,1)',
}

interface FlatNode {
  node: LayoutNode
  path: readonly number[]
  interactive: boolean
  leaf: boolean
  label: string
}

function validScreenshot(screenshot?: string) {
  return screenshot && hashSchema.safeParse(screenshot).success ? screenshot : undefined
}

function isInteractive(node: LayoutNode) {
  return typeof node.role === 'string' && INTERACTIVE_ROLES.has(node.role.trim().toLowerCase())
}

function isMeaningfulContent(node: LayoutNode, leaf: boolean) {
  const role = node.role?.trim().toLowerCase()
  if (role && CONTENT_ROLES.has(role)) return true
  if (leaf && Boolean(node.name?.trim() || node.text?.trim())) return true
  return false
}

// Use role and structural index only so raw page or user text never enters automatic findings.
function describeNode(node: LayoutNode, structuralIndex: number) {
  const role = node.role?.trim().toLowerCase() || 'element'
  return `${role} #${structuralIndex}`
}

function isAncestorPath(a: readonly number[], b: readonly number[]) {
  if (a.length >= b.length) return false
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false
  }
  return true
}

function round2(n: number) {
  return Math.round(n * 100) / 100
}

function finiteRect(rect: LayoutRect) {
  return Number.isFinite(rect.x) && Number.isFinite(rect.y) &&
    Number.isFinite(rect.width) && Number.isFinite(rect.height)
}

export function analyzeLayoutTree(
  root: LayoutNode | readonly LayoutNode[],
  viewport?: { width: number; height: number },
  screenshot?: string,
): Finding[] {
  const shot = validScreenshot(screenshot)
  const roots = Array.isArray(root) ? root : [root]
  const visible: FlatNode[] = []

  let structuralIndex = 0
  function walk(node: LayoutNode, path: readonly number[]) {
    if (node.states?.hidden === true) return
    structuralIndex++
    const currentIndex = structuralIndex
    const visibleChildren: { child: LayoutNode; index: number }[] = []
    if (node.children) {
      for (let i = 0; i < node.children.length; i++) {
        const child = node.children[i]
        if (child.states?.hidden !== true) visibleChildren.push({ child, index: i })
      }
    }
    visible.push({
      node,
      path,
      interactive: isInteractive(node),
      leaf: visibleChildren.length === 0,
      label: describeNode(node, currentIndex),
    })
    for (const { child, index } of visibleChildren) {
      walk(child, [...path, index])
    }
  }

  for (let i = 0; i < roots.length; i++) {
    walk(roots[i], [i])
  }

  const findings: Finding[] = []
  const hasViewport = !!viewport && Number.isFinite(viewport.width) && Number.isFinite(viewport.height) &&
    viewport.width > 0 && viewport.height > 0

  let zeroCount = 0
  let clipCount = 0

  for (const item of visible) {
    const rect = item.node.rect
    if (!rect || !finiteRect(rect)) continue

    if (rect.width <= 0 || rect.height <= 0) {
      if (item.interactive || isMeaningfulContent(item.node, item.leaf)) {
        zeroCount++
        findings.push({
          id: `layout-zero-size-${zeroCount}`,
          source: 'deterministic',
          category: 'failing-ui',
          severity: 'issue',
          title: `Zero-size ${item.label}`.slice(0, 1024),
          detail: `Visible ${item.interactive ? 'interactive ' : ''}${item.label} has non-positive dimensions (${round2(rect.width)}x${round2(rect.height)}px at ${round2(rect.x)},${round2(rect.y)}).`,
          box: { x: round2(rect.x), y: round2(rect.y), width: Math.max(0, round2(rect.width)), height: Math.max(0, round2(rect.height)), unit: 'px' },
          rule: item.interactive ? 'zero-size-interactive' : 'zero-size-content',
          ...(shot ? { screenshot: shot } : {}),
        })
      }
      continue
    }

    if (hasViewport && item.interactive && rect.width > 0 && rect.height > 0) {
      const whollyOutside = rect.x + rect.width <= 0 || rect.y + rect.height <= 0 ||
        rect.x >= viewport!.width || rect.y >= viewport!.height
      const clipped = rect.x < -VIEWPORT_CLIP_TOLERANCE_PX ||
        rect.y < -VIEWPORT_CLIP_TOLERANCE_PX ||
        rect.x + rect.width > viewport!.width + VIEWPORT_CLIP_TOLERANCE_PX ||
        rect.y + rect.height > viewport!.height + VIEWPORT_CLIP_TOLERANCE_PX
      if (whollyOutside || clipped) {
        clipCount++
        findings.push({
          id: `layout-clip-${clipCount}`,
          source: 'deterministic',
          category: 'layout',
          severity: 'issue',
          title: `${whollyOutside ? 'Off-screen' : 'Clipped'} ${item.label}`.slice(0, 1024),
          detail: `Visible interactive ${item.label} (${round2(rect.x)},${round2(rect.y)} ${round2(rect.width)}x${round2(rect.height)}px) extends beyond viewport ${viewport!.width}x${viewport!.height}px.`,
          box: { x: round2(rect.x), y: round2(rect.y), width: round2(rect.width), height: round2(rect.height), unit: 'px' },
          rule: 'viewport-clip',
          ...(shot ? { screenshot: shot } : {}),
        })
      }
    }
  }

  const candidates = visible
    .filter(item => (item.interactive || item.leaf) && item.node.rect && finiteRect(item.node.rect) &&
      item.node.rect.width > 0 && item.node.rect.height > 0)
    .slice(0, MAX_CANDIDATES)

  let overlapCount = 0
  for (let i = 0; i < candidates.length && overlapCount < MAX_OVERLAP_FINDINGS; i++) {
    const a = candidates[i]
    const ar = a.node.rect!
    const aArea = ar.width * ar.height
    for (let j = i + 1; j < candidates.length && overlapCount < MAX_OVERLAP_FINDINGS; j++) {
      const b = candidates[j]
      if (isAncestorPath(a.path, b.path) || isAncestorPath(b.path, a.path)) continue
      const br = b.node.rect!
      const ix1 = Math.max(ar.x, br.x)
      const iy1 = Math.max(ar.y, br.y)
      const ix2 = Math.min(ar.x + ar.width, br.x + br.width)
      const iy2 = Math.min(ar.y + ar.height, br.y + br.height)
      const iw = ix2 - ix1
      const ih = iy2 - iy1
      if (iw < MIN_OVERLAP_PX || ih < MIN_OVERLAP_PX) continue
      const interArea = iw * ih
      const smallerArea = Math.min(aArea, br.width * br.height)
      if (smallerArea <= 0 || interArea / smallerArea < MIN_OVERLAP_RATIO) continue

      overlapCount++
      const bothInteractive = a.interactive && b.interactive
      const pct = Math.round((interArea / smallerArea) * 100)
      findings.push({
        id: `layout-overlap-${overlapCount}`,
        source: 'deterministic',
        category: 'overlap',
        severity: bothInteractive ? 'blocker' : 'issue',
        title: `Overlapping ${a.label} and ${b.label}`.slice(0, 1024),
        detail: `${a.label} overlaps ${b.label} by ${round2(iw)}x${round2(ih)}px (${pct}% of smaller element).`,
        box: { x: round2(ix1), y: round2(iy1), width: round2(iw), height: round2(ih), unit: 'px' },
        rule: bothInteractive ? 'interactive-overlap' : 'element-overlap',
        ...(shot ? { screenshot: shot } : {}),
      })
    }
  }

  return findings
}

function clampByte(n: number) {
  return Math.max(0, Math.min(255, Math.round(n)))
}

function formatRgba(r: number, g: number, b: number, a: number) {
  const alpha = Math.max(0, Math.min(1, Math.round(a * 1000) / 1000))
  return `rgba(${clampByte(r)},${clampByte(g)},${clampByte(b)},${alpha})`
}

function normalizeColor(raw: string): string {
  const text = raw.trim().toLowerCase()
  if (!text) return ''
  if (NAMED_COLORS[text]) return NAMED_COLORS[text]

  const hex = /^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(text)
  if (hex) {
    const h = hex[1]
    if (h.length === 3 || h.length === 4) {
      const r = parseInt(h[0] + h[0], 16)
      const g = parseInt(h[1] + h[1], 16)
      const b = parseInt(h[2] + h[2], 16)
      const a = h.length === 4 ? parseInt(h[3] + h[3], 16) / 255 : 1
      return formatRgba(r, g, b, a)
    }
    const r = parseInt(h.slice(0, 2), 16)
    const g = parseInt(h.slice(2, 4), 16)
    const b = parseInt(h.slice(4, 6), 16)
    const a = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1
    return formatRgba(r, g, b, a)
  }

  const rgb = /^rgba?\(\s*([0-9.]+%?)\s*(?:,|\s)\s*([0-9.]+%?)\s*(?:,|\s)\s*([0-9.]+%?)\s*(?:(?:,|\/)\s*([0-9.]+%?))?\s*\)$/.exec(text)
  if (rgb) {
    const channel = (v: string) => v.endsWith('%') ? (parseFloat(v) / 100) * 255 : parseFloat(v)
    const alpha = (v?: string) => !v ? 1 : v.endsWith('%') ? parseFloat(v) / 100 : parseFloat(v)
    return formatRgba(channel(rgb[1]), channel(rgb[2]), channel(rgb[3]), alpha(rgb[4]))
  }

  return text.replace(/\s+/g, ' ')
}

function isTransparentColor(normalized: string) {
  return normalized === 'rgba(0,0,0,0)' || /^rgba\(\d+,\d+,\d+,0\)$/.test(normalized)
}

function extractFontFamilies(raw: string): string[] {
  // Strip optional CSS font shorthand prefix like "600 14px/20px " from getComputedStyle probes.
  const stripped = raw.trim().replace(
    /^(?:(?:italic|oblique|normal)\s+)?(?:(?:\d{3}|bold|normal|lighter|bolder)\s+)?[\d.]+(?:px|rem|em|pt|%)(?:\s*\/\s*(?:[\d.]+(?:px|rem|em|pt|%)?|normal))?\s+/i,
    '',
  )
  return stripped
    .split(',')
    .map(part => part.trim().replace(/^['"]+|['"]+$/g, '').trim().toLowerCase())
    .filter(Boolean)
}

function logoMatches(observed: string, pattern: string) {
  const obs = observed.trim().toLowerCase()
  const pat = pattern.trim().toLowerCase()
  if (!obs || !pat) return false
  if (pat.includes('*')) {
    const escaped = pat.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*')
    return new RegExp(`^${escaped}$`).test(obs)
  }
  return obs === pat || obs.endsWith(pat) || obs.includes(pat)
}

export function analyzeBrandDrift(
  observed: Brand | undefined,
  profile: BrandProfile | undefined,
  screenshot?: string,
): Finding[] {
  if (!observed || !profile) return []
  const shot = validScreenshot(screenshot)
  const findings: Finding[] = []

  if (profile.colors?.length) {
    const allowed = new Set(profile.colors.map(normalizeColor).filter(Boolean))
    const seen = new Set<string>()
    let count = 0
    for (const raw of observed.colors) {
      const normalized = normalizeColor(raw)
      if (!normalized || isTransparentColor(normalized) || seen.has(normalized)) continue
      seen.add(normalized)
      if (!allowed.has(normalized)) {
        count++
        findings.push({
          id: `brand-color-drift-${count}`,
          source: 'deterministic',
          category: 'brand-drift',
          severity: 'issue',
          title: `Unexpected brand color ${raw.trim()}`.slice(0, 1024),
          detail: `Observed color "${raw.trim()}" (${normalized}) is not in the allowed brand palette (${profile.colors.join(', ')}).`.slice(0, 4096),
          rule: 'brand-color-drift',
          ...(shot ? { screenshot: shot } : {}),
        })
      }
    }
  }

  if (profile.fonts?.length) {
    const allowed = new Set(profile.fonts.flatMap(extractFontFamilies))
    const seen = new Set<string>()
    let count = 0
    for (const raw of observed.fonts) {
      const families = extractFontFamilies(raw)
      const primary = families[0]
      if (!primary || seen.has(primary)) continue
      seen.add(primary)
      if (!allowed.has(primary)) {
        count++
        findings.push({
          id: `brand-font-drift-${count}`,
          source: 'deterministic',
          category: 'brand-drift',
          severity: 'issue',
          title: `Unexpected brand font "${primary}"`.slice(0, 1024),
          detail: `Observed font "${raw.trim()}" (primary family "${primary}") is not in the allowed brand fonts (${profile.fonts.join(', ')}).`.slice(0, 4096),
          rule: 'brand-font-drift',
          ...(shot ? { screenshot: shot } : {}),
        })
      }
    }
  }

  if (profile.logos?.length) {
    const seen = new Set<string>()
    let count = 0
    for (const raw of observed.logos) {
      const trimmed = raw.trim()
      const key = trimmed.toLowerCase()
      if (!key || seen.has(key)) continue
      seen.add(key)
      if (!profile.logos.some(pattern => logoMatches(trimmed, pattern))) {
        count++
        findings.push({
          id: `brand-logo-drift-${count}`,
          source: 'deterministic',
          category: 'brand-drift',
          severity: 'issue',
          title: `Unexpected brand logo "${trimmed}"`.slice(0, 1024),
          detail: `Observed logo "${trimmed}" does not match any allowed brand logo pattern (${profile.logos.join(', ')}).`.slice(0, 4096),
          rule: 'brand-logo-drift',
          ...(shot ? { screenshot: shot } : {}),
        })
      }
    }
  }

  return findings
}

export function computeVerdict(run: Pick<Run, 'status' | 'flows' | 'findings'>): Verdict {
  if (run.status === 'skipped' || run.status === 'cancelled') return 'inconclusive'

  let executedAttempts = 0
  const findings: Finding[] = []
  if (run.findings) findings.push(...run.findings)

  for (const flow of run.flows) {
    for (const attempt of flow.attempts) {
      if (attempt.status !== 'skipped' && attempt.status !== 'cancelled') executedAttempts++
      if (attempt.findings) findings.push(...attempt.findings)
      for (const step of attempt.steps) {
        if (step.findings) findings.push(...step.findings)
        for (const checkpoint of step.checkpoints) {
          if (checkpoint.findings) findings.push(...checkpoint.findings)
        }
      }
    }
  }

  if (executedAttempts === 0) return 'inconclusive'
  if (run.status !== 'passed' || findings.some(f => f.severity === 'blocker')) return 'failed'
  if (findings.some(f => f.severity === 'issue')) return 'ready-with-issues'
  if (findings.some(f => f.severity === 'polish')) return 'ready-with-polish'
  return 'ready'
}
