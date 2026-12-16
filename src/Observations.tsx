import { useSyncExternalStore } from 'react'

type Timing = { duration: number; delay: number; easing: string; start: number }
type Pair<T> = { label: string; before?: T; after?: T }

function scaleMs(time: number) {
  return `${Number(time.toFixed(2))} ms`
}

export function Motion({ pairs, compare }: { pairs: Pair<Timing>[]; compare: boolean }) {
  if (!pairs.length) return <p className="empty">No motion observed at this checkpoint.</p>
  const timings = pairs.flatMap(pair => [pair.before, pair.after]).filter((t): t is Timing => !!t)
  const start = Math.min(0, ...timings.map(t => t.start + t.delay))
  const end = Math.max(1, ...timings.map(t => t.start + t.delay + t.duration))
  const position = (time: number) => `${(100 * time) / (end - start)}%`
  return <div className="timing">
    <div className="section">
      <strong>Motion timeline</strong>
      <div className="row muted">
        {compare && <><i className="key prior"/>Approved</>}
        <i className="key"/>Current
      </div>
    </div>
    <div className="axis mono">{[0, 1, 2, 3, 4].map(i => <span key={i}>{scaleMs(start + (end - start) * i / 4)}</span>)}</div>
    {pairs.map(({ label, before, after }, i) => <div className="timingItem" key={i}>
      <strong>{label}</strong>
      {([['Approved', before], ['Current', after]] as const).map(([name, timing]) =>
        name === 'Approved' && !compare ? null :
        <div className="trackRow" key={name}>
          <span className="muted">{name}</span>
          {timing ? <div>
            <div className="track">
              <span className={name === 'Approved' ? 'prior' : ''} style={{ left: position(timing.start + timing.delay - start), width: position(timing.duration) }}/>
            </div>
            <div className="meta">{scaleMs(timing.duration)} · {timing.easing} · start {scaleMs(timing.start)} · delay {scaleMs(timing.delay)}</div>
          </div> : <span className="muted">Not observed</span>}
        </div>)}
    </div>)}
  </div>
}

// CSS support is stable for this document, but unavailable during server rendering.
const subscribe = () => () => {}

function Value({ value }: { value?: string }) {
  const swatch = useSyncExternalStore(subscribe,
    () => value !== undefined && typeof CSS !== 'undefined' && CSS.supports('color', value), () => false)
  if (value === undefined) return <span className="muted">Not observed</span>
  return <div className="brandValue mono">
    {swatch && <i style={{ backgroundColor: value }}/>}
    {value}
  </div>
}

export function Brand({ pairs, compare }: { pairs: Pair<string>[]; compare: boolean }) {
  if (!pairs.length) return <p className="empty">No brand observations recorded at this checkpoint.</p>
  return <table className="brand">
    <thead><tr><th>Property</th>{compare && <th>Approved</th>}<th>Current</th></tr></thead>
    <tbody>{pairs.map(({ label, before, after }, i) =>
      <tr key={i}>
        <th scope="row">{label}</th>
        {compare && <td><Value value={before}/></td>}
        <td className={compare && before !== after ? 'drift' : ''}><Value value={after}/></td>
      </tr>)}
    </tbody>
  </table>
}
