'use client'

import { Activity, ArrowRight, ArrowUpRight, Bug, CircleCheck, CircleX, Expand, Palette } from 'lucide-react'
import { useRef, useState, type KeyboardEvent } from 'react'
import styles from './landing.module.css'

export type PillarId = 'brand' | 'layout' | 'motion' | 'permission'

export type BrandDiff = {
  label: string
  before: string
  after: string
  isColor: boolean
  beforeHex?: string
  afterHex?: string
}

export type MotionDiff = {
  label: string
  beforeDuration: number
  beforeEasing: string
  afterDuration: number
  afterEasing: string
}

export type ShowcasePillar = {
  id: PillarId
  tabLabel: string
  screenId: string
  screenName: string
  area: string
  title: string
  flow: string
  visitIndex: number
  mapHref: string
  before: string
  after: string
  changes: string[]
  summary: string
  expectedLine?: string
  detailLine?: string
  locator?: string
  assertionValues?: { expected: string; observed: string }
  brandDiffs: BrandDiff[]
  motionDiffs: MotionDiff[]
}

export type ShowcaseProps = {
  project: string
  runId: string
  baselineId: string
  flowCount: number
  screenCount: number
  areaCount: number
  failureCount: number
  mapHref: string
  pillars: ShowcasePillar[]
}

function PillarIcon({ id }: { id: PillarId }) {
  switch (id) {
    case 'brand':
      return <Palette size={16} aria-hidden="true"/>
    case 'layout':
      return <Expand size={16} aria-hidden="true"/>
    case 'motion':
      return <Activity size={16} aria-hidden="true"/>
    case 'permission':
      return <Bug size={16} aria-hidden="true"/>
  }
}

function ProbeEvidence({ pillar }: { pillar: ShowcasePillar }) {
  if (pillar.brandDiffs.length > 0) {
    return (
      <div className={styles.probeBlock}>
        <div className={styles.probeHeader}>
          <span className={styles.probeTag}>Brand probe</span>
          <p className={styles.probeSummary}>{pillar.summary}</p>
        </div>
        <div className={styles.brandGrid}>
          {pillar.brandDiffs.map(diff => (
            <div key={diff.label} className={styles.brandCard}>
              <span className={styles.probeLabel}>{diff.isColor ? 'Accent color' : 'Heading font'}</span>
              <div className={styles.diffPair}>
                <div className={styles.tokenValue}>
                  {diff.isColor && <span className={styles.swatch} style={{ backgroundColor: diff.before }} aria-hidden="true"/>}
                  <div className={styles.tokenText}>
                    <strong>{diff.beforeHex ?? diff.before}</strong>
                    {diff.beforeHex && <small>{diff.before}</small>}
                  </div>
                </div>
                <ArrowRight size={15} className={styles.diffArrow} aria-hidden="true"/>
                <div className={`${styles.tokenValue} ${styles.tokenDrifted}`}>
                  {diff.isColor && <span className={styles.swatch} style={{ backgroundColor: diff.after }} aria-hidden="true"/>}
                  <div className={styles.tokenText}>
                    <strong style={!diff.isColor ? { fontFamily: `${diff.after}, Georgia, serif` } : undefined}>
                      {diff.afterHex ?? diff.after}
                    </strong>
                    {diff.afterHex && <small>{diff.after}</small>}
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    )
  }

  if (pillar.motionDiffs.length > 0) {
    const item = pillar.motionDiffs[0]
    const maxDuration = Math.max(item.beforeDuration, item.afterDuration, 1)
    const beforePct = Math.max(8, Math.round((item.beforeDuration / maxDuration) * 100))
    const afterPct = Math.max(8, Math.round((item.afterDuration / maxDuration) * 100))
    return (
      <div className={styles.probeBlock}>
        <div className={styles.probeHeader}>
          <span className={styles.probeTag}>Motion probe</span>
          <span className={styles.probeMono}>{item.label}</span>
          {pillar.detailLine && <p className={styles.probeSummary}>{pillar.detailLine}</p>}
        </div>
        <div className={styles.motionRows}>
          <div className={styles.motionRow}>
            <span className={styles.motionRole}>Approved</span>
            <div className={styles.motionTrack}>
              <span className={styles.motionBarApproved} style={{ width: `${beforePct}%` }}/>
            </div>
            <span className={styles.motionMeta}>{item.beforeDuration} ms · {item.beforeEasing}</span>
          </div>
          <div className={styles.motionRow}>
            <span className={styles.motionRole}>Current</span>
            <div className={styles.motionTrack}>
              <span className={styles.motionBarCurrent} style={{ width: `${afterPct}%` }}/>
            </div>
            <span className={`${styles.motionMeta} ${styles.motionMetaBad}`}>{item.afterDuration} ms · {item.afterEasing}</span>
          </div>
        </div>
      </div>
    )
  }

  if (pillar.assertionValues) {
    return (
      <div className={styles.probeBlock}>
        <div className={styles.probeHeader}>
          <span className={styles.probeTag}>Assertion</span>
          {pillar.locator && <span className={styles.probeMono}>{pillar.locator}</span>}
        </div>
        <div className={styles.compareRow}>
          <div className={styles.compareCell}>
            <span className={styles.probeLabel}>Expected</span>
            <strong className={styles.expectedVal}>{pillar.assertionValues.expected}</strong>
          </div>
          <ArrowRight size={16} className={styles.diffArrow} aria-hidden="true"/>
          <div className={styles.compareCell}>
            <span className={styles.probeLabel}>Observed</span>
            <strong className={styles.observedVal}>{pillar.assertionValues.observed}</strong>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className={styles.probeBlock}>
      <div className={styles.probeHeader}>
        <span className={styles.probeTag}>Layout check</span>
      </div>
      <div className={styles.compareRow}>
        {pillar.expectedLine && (
          <>
            <div className={styles.compareCell}>
              <span className={styles.probeLabel}>Expected</span>
              <strong className={styles.expectedVal}>{pillar.expectedLine}</strong>
            </div>
            <ArrowRight size={16} className={styles.diffArrow} aria-hidden="true"/>
          </>
        )}
        <div className={styles.compareCell}>
          <span className={styles.probeLabel}>Observed</span>
          <strong className={styles.observedVal}>{pillar.summary}</strong>
        </div>
      </div>
    </div>
  )
}

export default function Showcase({
  project,
  runId,
  baselineId,
  flowCount,
  screenCount,
  areaCount,
  failureCount,
  mapHref,
  pillars,
}: ShowcaseProps) {
  const [activeIndex, setActiveIndex] = useState(0)
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([])
  const active = pillars[activeIndex] ?? pillars[0]

  function onTabKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let next = index
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      next = (index + 1) % pillars.length
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      next = (index - 1 + pillars.length) % pillars.length
    } else if (event.key === 'Home') {
      next = 0
    } else if (event.key === 'End') {
      next = pillars.length - 1
    } else {
      return
    }
    event.preventDefault()
    setActiveIndex(next)
    tabRefs.current[next]?.focus()
  }

  return (
    <section id="showcase" aria-labelledby="showcase-heading" className={styles.showcase}>
      <div className={styles.showcaseBar}>
        <div className={styles.showcaseMeta}>
          <h2 id="showcase-heading" className={styles.showcaseProject}>{project}</h2>
          <span className={styles.runMeta}>
            Run <code>{runId}</code> vs approved <code>{baselineId}</code>
          </span>
        </div>
        <span className={styles.runCounts}>
          {screenCount} screens · {areaCount} areas · {flowCount} flows · {failureCount} failed tests
        </span>
      </div>

      <div className={styles.tabRail} role="tablist" aria-label="Regression categories" aria-orientation="horizontal">
        {pillars.map((pillar, index) => {
          const selected = index === activeIndex
          return (
            <button
              key={pillar.id}
              ref={el => { tabRefs.current[index] = el }}
              type="button"
              role="tab"
              id={`showcase-tab-${pillar.id}`}
              aria-selected={selected}
              aria-controls={`showcase-panel-${pillar.id}`}
              tabIndex={selected ? 0 : -1}
              className={selected ? `${styles.tab} ${styles.tabActive}` : styles.tab}
              onClick={() => setActiveIndex(index)}
              onKeyDown={event => onTabKeyDown(event, index)}
            >
              <span className={styles.tabTop}>
                <PillarIcon id={pillar.id}/>
                <span className={styles.tabTitle}>{pillar.tabLabel}</span>
              </span>
              <span className={styles.tabSub}>{pillar.area} · {pillar.title}</span>
            </button>
          )
        })}
      </div>

      <div
        role="tabpanel"
        id={`showcase-panel-${active.id}`}
        aria-labelledby={`showcase-tab-${active.id}`}
        tabIndex={0}
        className={styles.panel}
      >
        <div className={styles.panelHead}>
          <div className={styles.panelInfo}>
            <div className={styles.panelEyebrow}>
              <span className={styles.failBadge}>
                <CircleX size={14} aria-hidden="true"/>
                {active.screenName} · Step {active.visitIndex + 1}
              </span>
              <span className={styles.flowMeta}>Flow: {active.flow}</span>
              {active.changes.map(change => (
                <span key={change} className={styles.changePill}>{change}</span>
              ))}
            </div>
            <h3 className={styles.panelTitle}>{active.title}</h3>
          </div>
          <div className={styles.panelActions}>
            <a href={active.mapHref} className={styles.inspectLink}>
              Inspect on map <ArrowUpRight size={16} aria-hidden="true"/>
            </a>
            <a href={mapHref} className={styles.exploreLink}>
              Explore all {screenCount} screens <ArrowRight size={16} aria-hidden="true"/>
            </a>
          </div>
        </div>

        <ProbeEvidence pillar={active}/>

        <div className={styles.frames}>
          <figure className={styles.frameCard}>
            <figcaption className={styles.frameCaption}>
              <span className={styles.captionApproved}>
                <CircleCheck size={15} aria-hidden="true"/>Approved
              </span>
              <code className={styles.captionRun}>{baselineId}</code>
            </figcaption>
            <div className={styles.shotBox}>
              <img
                data-showcase-frame="approved"
                src={`/demo-assets/${active.before}.png`}
                width={900}
                height={600}
                alt={`Approved ${active.screenName} screenshot from run ${baselineId}`}
              />
            </div>
          </figure>

          <figure className={`${styles.frameCard} ${styles.frameCurrent}`}>
            <figcaption className={styles.frameCaption}>
              <span className={styles.captionCurrent}>
                <CircleX size={15} aria-hidden="true"/>Current
              </span>
              <code className={styles.captionRun}>{runId}</code>
            </figcaption>
            <div className={styles.shotBox}>
              <img
                data-showcase-frame="current"
                src={`/demo-assets/${active.after}.png`}
                width={900}
                height={600}
                alt={`Current ${active.screenName} screenshot from run ${runId}`}
              />
            </div>
          </figure>
        </div>
      </div>
    </section>
  )
}
