// Inlined at build time. Only the static guest build sets it, so private builds keep their API routes.
export const guest = process.env.NEXT_PUBLIC_E2E_FLOW_DEMO === '1'

export function assetUrl(hash: string) {
  const id = encodeURIComponent(hash)
  if (guest) return `/demo-assets/${id}.png`
  // Team views mount only after client sign-in. Local SSR remains unscoped.
  const path = typeof location === 'undefined' ? '' : location.pathname
  const scope = /^\/p\/[a-z][a-z0-9-]{0,47}$/.test(path) ? path : ''
  return `/api${scope}/asset?hash=${id}`
}
