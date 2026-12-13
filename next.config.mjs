/** @type {import('next').NextConfig} */
const config = {
  devIndicators: false,
  serverExternalPackages: ['@vercel/board'],
  // Evidence must come directly from the protected endpoint, never an image cache.
  images: { unoptimized: true },
}

export default config
