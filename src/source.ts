// Inlined at build time. Only the static guest build sets it, so private builds keep their API routes.
export const guest = process.env.NEXT_PUBLIC_E2E_FLOW_DEMO === '1'

export function assetUrl(hash: string) {
  const id = encodeURIComponent(hash)
  return guest ? `/demo-assets/${id}.png` : `/api/asset?hash=${id}`
}
