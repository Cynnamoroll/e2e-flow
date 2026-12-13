import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { test, type Browser } from '@e2e-dev/web'
import { checkpointSchema, type Checkpoint, type Motion } from '../shared/schema.ts'

export function observeMotion() {
  const host = window as Window & { __flowMotion?: Motion[] }
  if (host.__flowMotion) return
  const events = host.__flowMotion = [] as Motion[]
  const start = performance.now()
  function capture(event: Event) {
    if (!(event.target instanceof Element) || events.length >= 128) return
    const target = event.target
    const property = event instanceof AnimationEvent ? event.animationName
      : event instanceof TransitionEvent ? event.propertyName : ''
    for (const animation of target.getAnimations()) {
      if (!('animationName' in animation && animation.animationName === property)
        && !('transitionProperty' in animation && animation.transitionProperty === property)) continue
      const effect = animation.effect
      if (!(effect instanceof KeyframeEffect)) continue
      const timing = effect.getComputedTiming()
      const easing = effect.getKeyframes()[0]?.easing
      events.push({
        target: (target.getAttribute('data-flow') || target.id || target.localName).slice(0, 128),
        property: property.slice(0, 128),
        durationMs: Number(timing.duration),
        delayMs: timing.delay,
        easing: timing.easing === 'linear' ? easing || 'linear' : timing.easing || 'linear',
        startMs: Math.max(0, Math.round(Number(animation.startTime ?? performance.now()) - start)),
      })
      break
    }
  }
  document.addEventListener('animationstart', capture, true)
  document.addEventListener('transitionrun', capture, true)
}

type Fixtures = { browser: Browser; app: { screenshot(label: string): Promise<string> } }
type Options = Pick<Checkpoint, 'screenId' | 'action'> & {
  selector?: string
  verify?: () => Promise<void>
}

export async function checkpoint({ browser, app }: Fixtures, name: string, options: string | Options = {}) {
  const { selector = '[data-flow]', screenId, action, verify } = typeof options === 'string'
    ? { selector: options } : options
  const point = checkpointSchema.safeParse({ name, screenId, action })
  if (!point.success) throw new Error('Invalid checkpoint name, screenId or action')
  const id = randomUUID()
  await test.step(`flow:${id}`, async () => {
    const data = await browser.evaluate((query: string) => {
      const colors: string[] = [], fonts: string[] = [], logos: string[] = []
      const nodes = [...document.querySelectorAll(query)]
      for (const node of nodes.slice(0, 64)) {
        const style = getComputedStyle(node)
        colors.push(style.color, style.backgroundColor)
        fonts.push(`${style.fontWeight} ${style.fontSize}/${style.lineHeight} ${style.fontFamily}`)
        if (node instanceof HTMLImageElement && node.currentSrc) {
          const url = new URL(node.currentSrc)
          if (url.protocol === 'https:' || url.protocol === 'http:')
            logos.push(url.pathname)
        }
      }
      const motion = (window as Window & { __flowMotion?: Motion[] }).__flowMotion?.splice(0)
      return {
        brand: nodes.length ? { colors, fonts, logos } : null,
        motion: motion ?? null,
        viewport: { width: innerWidth, height: innerHeight },
        truncated: nodes.length > 64 || motion?.length === 128,
      }
    }, selector)
    await mkdir('.e2e-flow/probes', { recursive: true })
    await writeFile(`.e2e-flow/probes/${id}.json`, JSON.stringify({ ...point.data, ...data }), { mode: 0o600 })
    await app.screenshot('flow-checkpoint')
    await verify?.()
  })
}
