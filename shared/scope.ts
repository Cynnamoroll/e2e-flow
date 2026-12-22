export type ComparisonTargetInput = {
  platform?: string | null
  engine?: string | null
  device?: string | null
  os?: string | null
  app?: string | null
}

export type ComparisonFlowInput = {
  target?: ComparisonTargetInput | null
}

export type ComparisonScopeInput = {
  browser?: string | null
  viewport?: { width: number; height: number } | null
  target?: ComparisonTargetInput | null
  flows?: readonly ComparisonFlowInput[] | null
}

function clean(value?: string | null) {
  const text = typeof value === 'string' ? value.trim() : ''
  return text !== '' && text.toLowerCase() !== 'unknown' ? text : ''
}

function validSize(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0
}

function validViewport(viewport?: { width: number; height: number } | null): viewport is { width: number; height: number } {
  return !!viewport && validSize(viewport.width) && validSize(viewport.height)
}

export function flowScope(
  run: ComparisonScopeInput,
  flow?: ComparisonFlowInput | null,
): ComparisonScopeInput {
  const target = flow?.target ?? run.target
  const platform = clean(target?.platform).toLowerCase()
  const isNonWeb = !!platform && platform !== 'web'
  return {
    browser: isNonWeb ? null : run.browser,
    viewport: run.viewport,
    target,
  }
}

function singleScopeIdentity(scope: ComparisonScopeInput): string {
  const platform = clean(scope.target?.platform).toLowerCase()
  const eff = platform || (clean(scope.browser) ? 'web' : '')
  const vp = validViewport(scope.viewport) ? `${scope.viewport.width}x${scope.viewport.height}` : ''
  if (eff === 'web') {
    return JSON.stringify(['web', scope.browser ?? '', vp, clean(scope.target?.device)])
  }
  return JSON.stringify([eff, clean(scope.target?.engine), clean(scope.target?.device), clean(scope.target?.os), vp])
}

export function distinctFlowScopes(run: ComparisonScopeInput): ComparisonScopeInput[] {
  if (clean(run.target?.platform) || !Array.isArray(run.flows) || !run.flows.some(f => !!clean(f.target?.platform))) {
    return [run]
  }
  const scopes: ComparisonScopeInput[] = []
  const seen = new Set<string>()
  for (const flow of run.flows) {
    const fs = flowScope(run, flow)
    const id = singleScopeIdentity(fs)
    if (seen.has(id)) continue
    seen.add(id)
    scopes.push(fs)
  }
  return scopes.length ? scopes : [run]
}

export function isMixedTargetRun(run: ComparisonScopeInput): boolean {
  if (clean(run.target?.platform) || !Array.isArray(run.flows)) return false
  const tagged = run.flows.filter(f => !!clean(f.target?.platform))
  if (!tagged.length) return false
  const scopes = distinctFlowScopes(run)
  if (scopes.length > 1) return true
  // Even a single non-web flow without run.target must not fall back to a legacy web scope.
  return clean(scopes[0].target?.platform).toLowerCase() !== 'web'
}

function hasSingleScope(run: ComparisonScopeInput): boolean {
  const platform = clean(run.target?.platform)
  if (platform) {
    if (platform.toLowerCase() === 'web') {
      return clean(run.browser) !== '' && validViewport(run.viewport)
    }
    return validViewport(run.viewport) || clean(run.target?.device) !== ''
  }
  return clean(run.browser) !== '' && validViewport(run.viewport)
}

function sameSingleScope(a: ComparisonScopeInput, b: ComparisonScopeInput): boolean {
  if (!hasSingleScope(a) || !hasSingleScope(b)) return false
  const aViewport = validViewport(a.viewport) ? a.viewport : null
  const bViewport = validViewport(b.viewport) ? b.viewport : null
  if ((aViewport?.width ?? null) !== (bViewport?.width ?? null) ||
      (aViewport?.height ?? null) !== (bViewport?.height ?? null)) return false
  const aPlatform = clean(a.target?.platform).toLowerCase()
  const bPlatform = clean(b.target?.platform).toLowerCase()
  const effA = aPlatform || (clean(a.browser) ? 'web' : '')
  const effB = bPlatform || (clean(b.browser) ? 'web' : '')
  if (effA !== effB) return false
  if (effA === 'web') {
    if (a.browser !== b.browser) return false
    const aDevice = clean(a.target?.device)
    const bDevice = clean(b.target?.device)
    if (aDevice !== bDevice) return false
    return true
  }
  if (clean(a.target?.engine) !== clean(b.target?.engine)) return false
  if (clean(a.target?.device) !== clean(b.target?.device)) return false
  if (clean(a.target?.os) !== clean(b.target?.os)) return false
  if (a.browser !== b.browser && clean(a.browser) !== clean(b.browser)) return false
  return true
}

// A run missing its environment identity has an unknown scope, which matches nothing, including another unknown one.
// Reporters write the literal "unknown" when detection fails; that is no identity either.
export function hasComparisonScope(run: ComparisonScopeInput) {
  if (isMixedTargetRun(run)) {
    const scopes = distinctFlowScopes(run)
    return scopes.length > 0 && scopes.every(hasSingleScope)
  }
  return hasSingleScope(run)
}

export function sameComparisonScope(a: ComparisonScopeInput, b: ComparisonScopeInput) {
  const aMixed = isMixedTargetRun(a)
  const bMixed = isMixedTargetRun(b)
  if (aMixed || bMixed) {
    if (!aMixed || !bMixed) return false
    const aScopes = distinctFlowScopes(a)
    const bScopes = distinctFlowScopes(b)
    if (aScopes.length !== bScopes.length) return false
    return aScopes.every(as => bScopes.some(bs => sameSingleScope(as, bs))) &&
      bScopes.every(bs => aScopes.some(as => sameSingleScope(as, bs)))
  }
  return sameSingleScope(a, b)
}
