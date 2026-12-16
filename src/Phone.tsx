import { ArrowLeft } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useSyncExternalStore, type ReactNode } from 'react'

const query = '(max-width: 760px)'

function subscribe(update: () => void) {
  const media = window.matchMedia(query)
  media.addEventListener('change', update)
  return () => media.removeEventListener('change', update)
}

export function usePhone() {
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches, () => false)
}

export function PhoneBack({ href, children, className = '' }: {
  href: string; children: ReactNode; className?: string
}) {
  const link = useRef<HTMLAnchorElement>(null)
  useEffect(() => {
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented || event.target instanceof HTMLSelectElement ||
        document.querySelector('dialog[open], :popover-open') || !link.current?.offsetWidth) return
      event.preventDefault()
      link.current.click()
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [])
  return <a className={`phone-back ${className}`} href={href} ref={link}><ArrowLeft size={18}/>{children}</a>
}

// A step and its list share the same top-level tab, but have separate scroll and focus positions.
export function usePhonePositions(phone: boolean, route: string, ready: boolean) {
  const saved = useRef(new Map<string, { top: number; href?: string }>())
  const last = useRef('')
  useLayoutEffect(() => {
    if (!phone) return
    const prior = history.scrollRestoration
    history.scrollRestoration = 'manual'
    const remember = (event: HashChangeEvent) => {
      const key = new URL(event.oldURL).hash || '#map'
      const active = document.activeElement
      const href = active instanceof HTMLAnchorElement ? active.hash : undefined
      const canonical = document.querySelector<HTMLElement>('main [data-phone-location]')?.dataset.phoneLocation
      for (const hash of new Set([key, canonical])) {
        if (!hash) continue
        saved.current.delete(hash)
        saved.current.set(hash, { top: window.scrollY, href })
        if (saved.current.size > 48) saved.current.delete(saved.current.keys().next().value!)
      }
    }
    window.addEventListener('hashchange', remember)
    return () => {
      history.scrollRestoration = prior
      window.removeEventListener('hashchange', remember)
    }
  }, [phone])
  useLayoutEffect(() => {
    if (!phone || !ready) return
    const key = location.hash || '#map'
    if (key === last.current) return
    const previous = last.current
    last.current = key
    if (document.activeElement instanceof HTMLInputElement && previous.split('?')[0] === key.split('?')[0]) return
    if (document.activeElement?.closest('.phone-toggle')) return
    const position = saved.current.get(key)
    if (position?.href) {
      const anchor = Array.from(document.querySelectorAll<HTMLAnchorElement>('main a[href]')).find(a => a.hash === position.href)
      const group = anchor?.closest('details')
      if (group) group.open = true
      anchor?.focus({ preventScroll: true })
    }
    if (!position && previous && document.activeElement === document.body) {
      const heading = document.querySelector<HTMLElement>('main h1, main .phone-back, main .railhead')
      if (heading) {
        if (!heading.matches('a')) heading.tabIndex = -1
        heading.focus({ preventScroll: true })
      }
    }
    window.scrollTo(0, position?.top ?? 0)
  }, [phone, route, ready])
}
