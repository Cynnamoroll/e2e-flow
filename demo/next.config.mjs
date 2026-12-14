/** @type {import('next').NextConfig} */
const config = {
  output: 'export',
  devIndicators: false,
  images: { unoptimized: true },
  env: { NEXT_PUBLIC_E2E_FLOW_DEMO: '1' },
  // The guest page reuses the dashboard from the repository root.
  experimental: { externalDir: true },
}

export default config
