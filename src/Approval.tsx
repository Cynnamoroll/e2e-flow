import { useRef, useState } from 'react'
import { BadgeCheck } from 'lucide-react'

type Props = {
  runId: string
  baselineId: string | null
  approved?: boolean
  busy: boolean
  refresh: () => Promise<void>
}

export const approvalUnavailable = 'Baseline approval requires a recorded browser and viewport.'

export default function Approval({ runId, baselineId, approved, busy, refresh }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  async function approve() {
    setError('')
    setSaving(true)
    try {
      const response = await fetch('/api/baseline', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ runId }),
      })
      if (response.status === 422) return setError(approvalUnavailable)
      if (!response.ok) throw Error()
      dialog.current?.close()
      await refresh()
    } catch {
      setError('Could not confirm approval. Refresh runs to check the current baseline before retrying.')
    } finally {
      setSaving(false)
    }
  }
  if (approved ?? runId === baselineId) return <span className="badge good"><BadgeCheck size={16}/>Approved baseline</span>
  return <>
    <button type="button" className="action primary" disabled={busy || saving} onClick={() => dialog.current?.showModal()}>
      <BadgeCheck size={16}/>Approve as baseline
    </button>
    <dialog className="approval" ref={dialog} aria-labelledby="approve-title" onCancel={event => { if (saving) event.preventDefault() }}>
      <h2 id="approve-title">{baselineId ? 'Replace the team baseline?' : 'Set the team baseline?'}</h2>
      <p>Compare all runs against <strong>{runId}</strong>{baselineId && <> instead of <strong>{baselineId}</strong></>}. This applies to the entire run, not just this step.</p>
      {error && <p className="bad message" role="alert">{error}</p>}
      <div className="row">
        <button type="button" className="action" disabled={saving} onClick={() => dialog.current?.close()}>Cancel</button>
        <button type="button" className="action primary" disabled={saving} onClick={approve}>{saving ? 'Approving…' : 'Confirm approval'}</button>
      </div>
    </dialog>
  </>
}
