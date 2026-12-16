'use client'

import { LogOut } from 'lucide-react'
import { useState } from 'react'
import type { TeamSession } from '../shared/team'
import styles from './TeamEntry.module.css'

type Action = { action: 'login'; handle: string; password: string } | { action: 'logout' }

export function sessionChannel() {
  try {
    return new BroadcastChannel('e2e-flow-session')
  } catch {
    return null
  }
}

export async function requestSession(action?: Action, signal?: AbortSignal): Promise<TeamSession | null> {
  const response = await fetch('/api/session', {
    cache: 'no-store',
    credentials: 'same-origin',
    redirect: 'error',
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15_000)]) : AbortSignal.timeout(15_000),
    ...(action && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(action) }),
  })
  if (!response.ok) throw new Error('Session request failed', { cause: response.status })
  const { session } = await response.json()
  if (session !== null && (!session || typeof session.handle !== 'string' || !Array.isArray(session.projects)))
    throw new Error('Invalid session')
  if (action && (action.action === 'login' ? session : !session)) {
    window.dispatchEvent(new Event('e2e-flow-session'))
    try {
      const channel = sessionChannel()
      channel?.postMessage('changed')
      channel?.close()
    } catch {
      // Sign-out must still finish when the browser disallows cross-tab messages.
    }
  }
  return session
}

export function TeamSignOut() {
  const [state, setState] = useState<'ready' | 'busy' | 'failed'>('ready')
  async function signOut() {
    setState('busy')
    try {
      const session = await requestSession({ action: 'logout' })
      if (session) throw new Error('Session still active')
      location.replace('/')
    } catch {
      setState('failed')
    }
  }
  return <div className={styles.logout}>
    <button type="button" className="action" disabled={state === 'busy'} onClick={signOut}>
      <LogOut size={16}/>{state === 'busy' ? 'Signing out…' : 'Sign out'}
    </button>
    {state === 'failed' && <p role="alert">Sign out failed. Try again.</p>}
  </div>
}
