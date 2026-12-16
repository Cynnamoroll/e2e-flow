import { useEffect, useState } from 'react'
import type { RepairConsent, RepairPreview, RepairSetup } from '../shared/repair'
import type { TeamScope } from '../src/Workspace'

type Selection = { issue: string; run: string; step: number; previous?: string }
const hash = /^[a-f0-9]{64}$/

export function matchesReference(expected: RepairSetup['reference'], actual: RepairConsent['reference']) {
  if (!expected || !actual || expected.runId !== actual.runId || expected.version !== actual.version) return false
  return expected.runId === null ? expected.version === 0 :
    !!expected.runId && Number.isSafeInteger(expected.version) && expected.version > 0
}

export async function readPreview(scope: TeamScope, selection: Selection, setup: RepairSetup, signal: AbortSignal): Promise<RepairPreview> {
  const { issue, run, step, previous } = selection
  const query = new URLSearchParams({ issue, run, step: String(step) })
  if (previous) query.set('previous', previous)
  const response = await scope.request(`/repairs/context?${query}`, { signal })
  if (response.status === 409) return { problem: 'This attempt changed. Refresh repairs and review the current reference.' }
  if (!response.ok) throw Error()
  const { operation, consent, problem }: RepairPreview = await response.json()
  if (!consent || problem) return {
    operation, problem: problem || 'Ask your operator to map this test and operation to approved failure context.',
  }
  if (!setup.policy || consent.policy !== setup.policy) return { operation, problem: 'Repair settings changed. Refresh repairs before requesting Eve.' }
  if (!matchesReference(setup.reference, consent.reference)) {
    return { operation, problem: 'Approved reference changed. Refresh repairs and review it before requesting Eve.' }
  }
  if (consent.version !== 1 || !hash.test(consent.digest) || !hash.test(consent.operation) ||
      (operation !== undefined && operation !== consent.operation) || !consent.testId || !consent.targetId ||
      !consent.context?.trim()) throw Error()
  return { operation: consent.operation, consent }
}

export function usePreview(scope: TeamScope, selection: Selection, setup: RepairSetup) {
  const { issue, run, step, previous } = selection
  const [result, setResult] = useState<{ setup: RepairSetup; preview: RepairPreview }>()
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    if (!setup.policy || !setup.reference) {
      setResult({ setup, preview: { problem: 'Repair settings unavailable. Refresh repairs or contact your operator.' } })
      return
    }
    const controller = new AbortController()
    const { signal } = controller
    void readPreview(scope, { issue, run, step, previous }, setup, signal).then(preview => {
      if (!signal.aborted) setResult({ setup, preview })
    }).catch(() => {
      if (!signal.aborted) setResult({ setup, preview: { problem: 'Unable to verify the approved context. Retry before requesting Eve.' } })
    })
    return () => controller.abort()
  }, [issue, run, step, previous, scope, setup, retry])
  // A conflict refresh must invalidate consent even if the policy and reference appear unchanged.
  const preview = result?.setup === setup ? result.preview : undefined
  return { preview, reload() { setResult(undefined); setRetry(n => n + 1) } }
}

export function Operation({ value }: { value: string }) {
  const [status, setStatus] = useState('')
  async function copy() {
    try {
      await navigator.clipboard.writeText(value)
      setStatus('Copied')
    } catch {
      setStatus('Select and copy the key manually.')
    }
  }
  return <details>
    <summary>Operation key</summary>
    <div className="row">
      <code>{value}</code>
      <button className="action" onClick={copy}>Copy key</button>
      <span role="status">{status}</span>
    </div>
  </details>
}

export function ConsentSummary({ consent }: { consent: RepairConsent }) {
  return <>
    {consent.reference && <p>{consent.reference.runId
      ? <>Approved reference · version {consent.reference.version}<br/><code>{consent.reference.runId}</code></>
      : 'No approved reference'}</p>}
    <p>Approved context for <strong>{consent.testId}</strong> · {consent.targetId}</p>
    <pre>{consent.context}</pre>
    <Operation value={consent.operation}/>
  </>
}
