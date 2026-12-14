import { useEffect, useRef, useState } from 'react'
import { Expand } from 'lucide-react'
import { asset, useViewer, type ViewerItem } from './Viewer'
import type { Run } from '../shared/schema'
import type { Entry } from './review'

export { asset }

type Selection = { run: Run; entries: Entry[]; index: number }

export function captureItem(run: Run, entry: Entry, index: number, role: 'current' | 'approved'): ViewerItem | undefined {
  const hash = role === 'approved' ? entry.before : entry.after
  if (!hash) return
  const detail = []
  if (entry.changes.length) detail.push(`${entry.changes.join(', ')} changed`)
  if (entry.note) detail.push(entry.note)
  detail.push(run.project, run.id)
  return {
    hash, role, label: entry.title, detail: detail.join(' · '),
    flow: entry.flow, title: entry.title, step: index + 1, status: entry.status, failure: entry.failure,
    approvedHash: entry.before, approvedLabel: entry.approvedLabel, currentHash: entry.after,
  }
}

export function journeyGallery({ run, entries, index }: Selection) {
  const selected = entries[index]
  const items: ViewerItem[] = []
  let first = 0
  let count = 0
  let checkpoint: Entry | undefined
  entries.forEach((entry, i) => {
    if (entry.flowIndex !== selected.flowIndex || entry.attemptIndex !== selected.attemptIndex) return
    if (entry.capture) checkpoint = entry
    if (i === index) {
      first = items.length
      const approved = captureItem(run, entry, i, 'approved')
      const current = captureItem(run, entry, i, 'current')
      if (approved) items.push({ ...approved, label: 'Approved' })
      if (current) items.push({ ...current, label: 'Current' })
      count = items.length - first
      return
    }
    // Skip an exact runner echo, not a later visit to the same screen.
    if (entry.title === 'flow-checkpoint' && !entry.capture && !entry.failure && entry.passed &&
        checkpoint && entry.before === checkpoint.before && entry.after === checkpoint.after) return
    const neighbor = captureItem(run, entry, i, entry.after ? 'current' : 'approved')
    if (neighbor) items.push(neighbor)
  })
  return { items, first, count }
}

function Shot({ items, index }: { items: ViewerItem[]; index: number }) {
  const [missing, setMissing] = useState(false)
  const open = useViewer()
  const { hash, label, approvedLabel, role } = items[index]
  return <figure className="shot">
    <figcaption>{label}{role === 'approved' && approvedLabel && ` · ${approvedLabel}`}
      {!missing && <button aria-label={`Expand ${label}`} onClick={() => open(items, index)}><Expand size={15}/></button>}
    </figcaption>
    {missing ? <p role="alert">Screenshot unavailable.</p> :
      <button className="frame" aria-label={`View ${label}`} onClick={() => open(items, index)}>
        <img src={asset(hash)} alt={`${label} screenshot`} onError={() => setMissing(true)} />
      </button>}
  </figure>
}

export async function drawDiff(surface: HTMLCanvasElement, before: string, after: string) {
  try {
    const [approved, current] = await Promise.all([before, after].map(async hash => {
      const img = new Image()
      img.src = asset(hash)
      await img.decode()
      return img
    }))
    const { width, height } = current
    if (width !== approved.width || height !== approved.height) {
      return `Incompatible dimensions: ${approved.width} × ${approved.height} vs ${width} × ${height}. Use Compare.`
    }
    surface.width = width
    surface.height = height
    const context = surface.getContext('2d')!
    function pixels(img: HTMLImageElement) {
      context.clearRect(0, 0, width, height)
      context.drawImage(img, 0, 0)
      return context.getImageData(0, 0, width, height)
    }
    const previous = pixels(approved).data
    const output = pixels(current)
    const data = output.data
    let changes = 0
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] !== previous[i] || data[i + 1] !== previous[i + 1] ||
          data[i + 2] !== previous[i + 2] || data[i + 3] !== previous[i + 3]) {
        changes++
        data.set([243, 20, 100, 255], i)
      } else {
        const light = 100 + (data[i] + data[i + 1] + data[i + 2]) / 5
        data[i] = data[i + 1] = data[i + 2] = light
      }
    }
    context.putImageData(output, 0, 0)
    const percent = ((changes / width / height) * 100).toFixed(2)
    return `${changes.toLocaleString()} changed pixels · ${percent}% · Exact RGBA (no runner tolerance)`
  } catch {
    surface.width = 0
    return 'Could not compare these screenshots. Check that both images are available.'
  }
}

export function diffGallery(gallery: ReturnType<typeof journeyGallery>, diff: HTMLCanvasElement, summary: string) {
  const { items, first, count } = gallery
  const index = first + count
  const withDiff = items.slice()
  withDiff.splice(index, 0, {
    ...items[index - 1], label: 'Highlighted differences', role: 'diff',
    detail: `${summary} · ${items[index - 1].detail}`, diff,
  })
  return { items: withDiff, index }
}

function Highlight({ before, after, gallery }: { before: string; after: string; gallery: ReturnType<typeof journeyGallery> }) {
  const open = useViewer()
  const canvas = useRef<HTMLCanvasElement>(null)
  const [summary, setSummary] = useState('Comparing screenshots…')
  useEffect(() => {
    const surface = canvas.current!
    drawDiff(surface, before, after).then(result => {
      if (canvas.current === surface) setSummary(result)
    })
  }, [before, after])
  function expand() {
    const { items, index } = diffGallery(gallery, canvas.current!, summary)
    open(items, index)
  }
  return <figure className="shot">
    <figcaption aria-live="polite"><span className="legend"/>{summary}</figcaption>
    <button className="frame" aria-label="Expand highlighted differences" disabled={!canvas.current?.width} onClick={expand}>
      <canvas ref={canvas} aria-label="Changed pixels in pink" width={0} height={0}/>
    </button>
  </figure>
}

export default function Visual(selection: Selection) {
  const [diff, setDiff] = useState(false)
  const { before, after, referenceImage, approvedLabel } = selection.entries[selection.index]
  if (!after && !before) return <p className="empty">
    {referenceImage ? 'No verified current screenshot.' : 'No screenshots recorded for this step.'}
  </p>
  const gallery = journeyGallery(selection)
  const { items, first, count } = gallery
  return <div className="visual">
    {before && after && <div className="comparebar">
      <span>{approvedLabel ? (before === after ? 'Matches approved image' : 'Differs from approved image') :
        (before === after ? 'Identical captures' : 'Different captures')}</span>
      <div className="switch">
        <button aria-pressed={!diff} onClick={() => setDiff(false)}>Compare</button>
        <button aria-pressed={diff} onClick={() => setDiff(true)}>Highlight diff</button>
      </div>
    </div>}
    {diff && before && after ? <Highlight key={before + after} before={before} after={after} gallery={gallery}/> :
      <div className="frames">
        {items.slice(first, first + count).map((item, offset) =>
          <Shot key={item.label + item.hash} items={items} index={first + offset}/>)}
        {!after && <p className="empty">No current screenshot recorded.</p>}
      </div>}
  </div>
}
