import type { Metadata, Viewport } from 'next'
import type { ReactNode } from 'react'
import '../../src/style.css'
import '../../src/issues.css'
import '../../src/viewer.css'
import '../../src/board.css'
import '../../src/map.css'
import '../../src/map-evidence.css'
import '../../src/explorer.css'
import '../../app/live-history.css'
import '../../app/shell.css'

export const metadata: Metadata = {
  title: 'e2e flow demo',
  description: 'A read-only walkthrough of e2e flow with synthetic Paper Shop runs.',
  referrer: 'no-referrer',
}

export const viewport: Viewport = {
  themeColor: '#101114',
  colorScheme: 'dark',
}

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <style>{':root { --bg: #101114; color-scheme: only dark; background: var(--bg) }'}</style>
      </head>
      <body><div id="root">{children}</div></body>
    </html>
  )
}
