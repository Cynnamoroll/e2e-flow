import { useEffect, useRef, useState } from 'react'
import { Expand, X } from 'lucide-react'

export function asset(hash: string) {
  return `/api/asset?hash=${encodeURIComponent(hash)}`
}

function Shot({ hash, label }: { hash: string; label: string }) {
  const [missing, setMissing] = useState(false)
  const zoom = useRef<HTMLDialogElement>(null)
  return <figure className="shot">
    <figcaption>{label}
      {!missing && <button aria-label={`Expand ${label}`} onClick={() => zoom.current?.showModal()}><Expand size={15}/></button>}
    </figcaption>
    {missing ? <p role="alert">Screenshot unavailable.</p> : <>
      <button className="frame" aria-label={`View ${label}`} onClick={() => zoom.current?.showModal()}>
        <img src={asset(hash)} alt={`${label} screenshot`} onError={() => setMissing(true)} />
      </button>
      <dialog ref={zoom} className="zoom">
        <button aria-label="Close screenshot" onClick={() => zoom.current?.close()}><X/></button>
        <img src={asset(hash)} alt={`${label} at full size`}/>
      </dialog>
    </>}
  </figure>
}

function Highlight({ before, after }: { before: string; after: string }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [summary, setSummary] = useState('Comparing screenshots…')
  useEffect(() => {
    const surface = canvas.current!
    let cancelled = false
    async function compare() {
      const [approved, current] = await Promise.all([before, after].map(async hash => {
        const img = new Image()
        img.src = asset(hash)
        await img.decode()
        return img
      }))
      if (cancelled) return
      const { width, height } = current
      if (width !== approved.width || height !== approved.height) {
        setSummary(`Incompatible dimensions: ${approved.width} × ${approved.height} vs ${width} × ${height}. Use Compare.`)
        return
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
      setSummary(`${changes.toLocaleString()} changed pixels · ${((changes / width / height) * 100).toFixed(2)}%`)
    }
    compare().catch(() => {
      if (!cancelled) {
        surface.width = 0
        setSummary('Could not compare these screenshots. Check that both images are available.')
      }
    })
    return () => { cancelled = true }
  }, [before, after])
  return <figure className="shot">
    <figcaption aria-live="polite"><span className="legend"/>{summary}</figcaption>
    <canvas ref={canvas} aria-label="Changed pixels in pink" width={0} height={0}/>
  </figure>
}

export default function Visual({ before, after }: { before?: string; after?: string }) {
  const [diff, setDiff] = useState(false)
  if (!after && !before) return <p className="empty">No screenshots recorded for this step.</p>
  return <div className="visual">
    {before && after && <div className="comparebar">
      <span>{before === after ? 'Identical captures' : 'Different captures'}</span>
      <div className="switch">
        <button aria-pressed={!diff} onClick={() => setDiff(false)}>Compare</button>
        <button aria-pressed={diff} onClick={() => setDiff(true)}>Highlight diff</button>
      </div>
    </div>}
    {diff && before && after ? <Highlight before={before} after={after}/> :
      <div className="frames">
        {before && <Shot hash={before} label="Approved"/>}
        {after ? <Shot hash={after} label="Current"/> : <p className="empty">No current screenshot recorded.</p>}
      </div>}
  </div>
}
