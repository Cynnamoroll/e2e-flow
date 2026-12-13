import type { Metadata, Viewport } from 'next'
import type { ReactNode } from 'react'
import '../src/style.css'
import '../src/issues.css'
import '../src/viewer.css'
import '../src/board.css'
import '../src/map.css'
import '../src/map-evidence.css'
import '../src/explorer.css'
import './live-history.css'
import './shell.css'

export const metadata: Metadata = {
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
