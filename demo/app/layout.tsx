import type { Metadata, Viewport } from 'next'
import type { ReactNode } from 'react'
import '../../src/style.css'
import '../../src/issues.css'
import '../../src/viewer.css'
import '../../src/map.css'
import '../../src/map-evidence.css'
import '../../src/explorer.css'
import '../../app/shell.css'

export const metadata: Metadata = {
  title: 'e2e flow | Visual review for end-to-end tests',
  description: 'Explore 108 screens of Kestrel, trace six failed tests and compare screenshots with an approved run. No sign-in required.',
  icons: { icon: '/flow-mark.svg' },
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
