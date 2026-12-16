import { Activity, ArrowRight, ArrowUpRight, Expand, Workflow } from 'lucide-react'
import type { History } from '../../app/useRunHistory'
import { failureValues } from '../../src/failure'
import { failureIndices, review } from '../../src/review'
import history from '../fixture/history.json'
import Guest from './Guest'
import Showcase, { type BrandDiff, type MotionDiff, type PillarId, type ShowcasePillar } from './Showcase'
import { highlights, sampleMap } from './examples'
import styles from './landing.module.css'

export const dynamic = 'force-static'

const pillarOrder: readonly { screen: string; id: PillarId; tabLabel: string }[] = [
  { screen: 'workspace/branding', id: 'brand', tabLabel: 'Brand & theme drift' },
  { screen: 'releases/rollback', id: 'layout', tabLabel: 'UI layout overflow' },
  { screen: 'inbox/triage-drawer', id: 'motion', tabLabel: 'Motion regression' },
  { screen: 'issues/detail', id: 'permission', tabLabel: 'Permission bug' },
]

function rgbToHex(value?: string) {
  const match = value?.match(/^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/i)
  if (!match) return undefined
  const channels = match.slice(1, 4).map(Number)
  if (channels.some(channel => channel > 255)) return undefined
  return `#${channels.map(channel => channel.toString(16).padStart(2, '0')).join('').toUpperCase()}`
}

function parseFailureDetails(error?: string) {
  if (!error) return { summary: '' }
  const lines = error.split('\n').map(line => line.trim()).filter(Boolean)
  const locator = error.match(/^locator:\s*(.+)$/m)?.[1]?.trim()
  const expectedLine = lines.find(line => /^Expected:\s*/i.test(line))?.replace(/^Expected:\s*/i, '').trim()
  const detailLine = lines.slice(1).find(line => !/^(locator|expected|observed):/i.test(line))
  return {
    summary: lines[0] ?? '',
    locator,
    expectedLine,
    detailLine,
  }
}

function buildShowcaseData(sample: History) {
  const run = sample.runs[0]
  const baseline = sample.runs.find(item => item.id === sample.baselineId)
  if (!run || !baseline) throw Error('Missing verified sample run or approved baseline')

  const entries = review(run, baseline)
  const failures = failureIndices(entries)
  const screens = new Set(entries.map(entry => entry.capture?.screenId).filter((id): id is string => Boolean(id)))
  const areas = new Set(Array.from(screens, id => id.split('/')[0]))

  const pillars: ShowcasePillar[] = pillarOrder.map(spec => {
    const highlight = highlights.find(item => item.screen === spec.screen)
    if (!highlight) throw Error(`Missing highlight metadata for ${spec.screen}`)
    const visitIndex = failures.find(index => entries[index].capture?.screenId === spec.screen)
    if (visitIndex === undefined) throw Error(`Missing failed checkpoint for ${spec.screen}`)
    const entry = entries[visitIndex]
    if (!entry.before || !entry.after || !entry.capture || !entry.capture.screenId) {
      throw Error(`Incomplete screenshot comparison for ${spec.screen}`)
    }

    const parsed = parseFailureDetails(entry.failure)
    const assertionValues = entry.failure ? failureValues(entry.failure) : undefined

    const brandDiffs: BrandDiff[] = entry.brand
      .filter((pair): pair is { label: string; before: string; after: string } =>
        Boolean(pair.before && pair.after && pair.before !== pair.after))
      .map(pair => {
        const beforeHex = rgbToHex(pair.before)
        const afterHex = rgbToHex(pair.after)
        return {
          label: pair.label,
          before: pair.before,
          after: pair.after,
          isColor: Boolean(beforeHex && afterHex),
          beforeHex,
          afterHex,
        }
      })

    const motionDiffs: MotionDiff[] = entry.motion
      .filter(pair => Boolean(
        pair.before &&
        pair.after &&
        (pair.before.duration !== pair.after.duration ||
          pair.before.easing !== pair.after.easing ||
          pair.before.delay !== pair.after.delay),
      ))
      .map(pair => ({
        label: pair.label,
        beforeDuration: pair.before!.duration,
        beforeEasing: pair.before!.easing,
        afterDuration: pair.after!.duration,
        afterEasing: pair.after!.easing,
      }))

    const params = new URLSearchParams({
      run: run.id,
      node: entry.capture.screenId,
      visit: String(visitIndex),
    })

    return {
      id: spec.id,
      tabLabel: spec.tabLabel,
      screenId: entry.capture.screenId,
      screenName: entry.capture.name,
      area: highlight.area,
      title: highlight.title,
      flow: entry.flow,
      visitIndex,
      mapHref: `${sampleMap}?${params}`,
      before: entry.before,
      after: entry.after,
      changes: entry.changes,
      summary: parsed.summary,
      expectedLine: parsed.expectedLine,
      detailLine: parsed.detailLine,
      locator: parsed.locator,
      assertionValues,
      brandDiffs,
      motionDiffs,
    }
  })

  return {
    project: run.project,
    runId: run.id,
    baselineId: baseline.id,
    flowCount: run.flows.length,
    screenCount: screens.size,
    areaCount: areas.size,
    failureCount: failures.length,
    pillars,
  }
}

export default function Page() {
  const sample = history as unknown as History
  const showcase = buildShowcaseData(sample)

  return (
    <Guest history={sample}>
      <div className={styles.landing}>
        <header className={styles.header}>
          <a href="/" className={styles.brand}>
            <img src="/flow-mark.svg" width={32} height={32} alt=""/>e2e flow
          </a>
          <nav aria-label="Overview">
            <a href="#showcase">Regressions</a>
            <a href="#capabilities">Capabilities</a>
            <a href="#self-host">Self-host</a>
          </nav>
        </header>

        <main>
          <section className={styles.hero} aria-labelledby="hero-heading">
            <div className={styles.heroLead}>
              <div className={styles.eyebrow}>
                <span className={styles.eyebrowDot} aria-hidden="true"/>
                <span>{showcase.project} sample</span>
                <span className={styles.eyebrowSep} aria-hidden="true">·</span>
                <span>{showcase.screenCount} screens across {showcase.areaCount} areas</span>
              </div>
              <h1 id="hero-heading">
                Map real user flows.{' '}
                <span>Catch UI, brand, and app regressions.</span>
              </h1>
            </div>
            <div className={styles.heroBody}>
              <p>
                Turn your existing e2e tests into an interactive flow map of captured journeys. Compare every screen against an approved run to surface layout overflows, brand and motion drift, and failed test assertions before release.
              </p>
              <div className={styles.actions}>
                <a href={sampleMap} className={styles.primaryCta}>
                  Explore the {showcase.screenCount}-screen map <ArrowRight size={18} aria-hidden="true"/>
                </a>
                <span className={styles.actionNote}>Read-only sample. No sign-in.</span>
              </div>
            </div>
          </section>

          <Showcase {...showcase} mapHref={sampleMap}/>

          <section id="capabilities" aria-labelledby="capabilities-heading" className={styles.capabilities}>
            <div className={styles.sectionHead}>
              <h2 id="capabilities-heading">Built from the e2e suite you already run</h2>
              <p>Every screen, probe, and assertion stays linked to the captured user journey that produced it.</p>
            </div>
            <div className={styles.capGrid}>
              <article className={styles.capCard}>
                <div className={styles.capIcon}><Expand size={18} aria-hidden="true"/></div>
                <h3>UI &amp; layout regressions</h3>
                <p>
                  Compare full approved and current screenshots side by side at every captured checkpoint to catch clipped modals, overlapping panes, and visual diffs immediately.
                </p>
              </article>
              <article className={styles.capCard}>
                <div className={styles.capIcon}><Activity size={18} aria-hidden="true"/></div>
                <h3>Brand &amp; motion probes</h3>
                <p>
                  Record computed colors, heading fonts, and CSS transition timings during test runs to flag theme token drift and sluggish drawers automatically.
                </p>
              </article>
              <article className={styles.capCard}>
                <div className={styles.capIcon}><Workflow size={18} aria-hidden="true"/></div>
                <h3>{showcase.screenCount}-screen flow map</h3>
                <p>
                  Stitch captured journeys across {showcase.areaCount} product areas into one navigable map so every failed assertion opens in full user-flow context.
                </p>
              </article>
            </div>
          </section>
        </main>

        <footer id="self-host" className={styles.guide}>
          <div className={styles.guideText}>
            <h2>Self-host e2e flow</h2>
            <p>
              This {showcase.project} workspace is a read-only static sample. Deploy a private team workspace or run locally by attaching the reporter to your existing e2e test suite.
            </p>
          </div>
          <div className={styles.guideLinks}>
            <a
              href="https://github.com/Cynnamoroll/e2e-flow/blob/main/docs/team.md"
              rel="noopener noreferrer"
              target="_blank"
              className={styles.guidePrimary}
            >
              Team setup guide (<code>docs/team.md</code>) <ArrowUpRight size={16} aria-hidden="true"/>
            </a>
            <a
              href="https://github.com/Cynnamoroll/e2e-flow#run-locally"
              rel="noopener noreferrer"
              target="_blank"
              className={styles.guideSecondary}
            >
              Run locally &amp; source <ArrowUpRight size={16} aria-hidden="true"/>
            </a>
          </div>
        </footer>
      </div>
    </Guest>
  )
}
