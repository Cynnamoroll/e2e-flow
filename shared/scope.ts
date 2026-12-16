export type ComparisonScopeInput = { browser?: string | null; viewport?: { width: number; height: number } | null }

// A run missing its browser or viewport has an unknown environment, which matches nothing, including another unknown one.
// Reporters write the literal "unknown" when the browser could not be detected; that is no identity either.
export function hasComparisonScope(run: ComparisonScopeInput) {
  const size = (value: unknown) => typeof value === 'number' && Number.isInteger(value) && value > 0
  const browser = typeof run.browser === 'string' ? run.browser.trim().toLowerCase() : ''
  return browser !== '' && browser !== 'unknown' &&
    !!run.viewport && size(run.viewport.width) && size(run.viewport.height)
}

export function sameComparisonScope(a: ComparisonScopeInput, b: ComparisonScopeInput) {
  return hasComparisonScope(a) && hasComparisonScope(b) && a.browser === b.browser &&
    a.viewport!.width === b.viewport!.width && a.viewport!.height === b.viewport!.height
}
