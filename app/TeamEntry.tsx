'use client'

import { ArrowRight, ChevronRight } from 'lucide-react'
import { lazy, Suspense, useEffect, useState, type FormEvent } from 'react'
import type { TeamSession } from '../shared/team'
import { requestSession, TeamSignOut } from './TeamEntryActions'
import styles from './TeamEntry.module.css'

const TeamDashboard = lazy(async () => ({ default: (await import('./TeamDashboard')).TeamDashboard }))

function SignIn({ enter }: { enter: (session: TeamSession) => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const form = event.currentTarget
    const data = new FormData(form)
    setBusy(true)
    setError('')
    try {
      const session = await requestSession({
        action: 'login', handle: String(data.get('handle')).trim(), password: String(data.get('password')),
      })
      if (!session) throw new Error('Sign in failed')
      form.reset()
      enter(session)
    } catch (error) {
      const status = error instanceof Error ? error.cause : undefined
      setError(status === 401 || status === 400 ? 'Check your username and password and try again.' :
        status === 429 ? 'Too many attempts. Wait a minute before trying again.' :
          'Could not sign in. Check your connection and try again.')
      setBusy(false)
    }
  }

  return <form method="post" onSubmit={signIn}>
    <h1>Sign in</h1>
    <label>Username
      <input name="handle" autoComplete="username" autoCapitalize="none" spellCheck={false} required/>
    </label>
    <label>Password
      <input name="password" type="password" autoComplete="current-password" required/>
    </label>
    {error && <p role="alert">{error}</p>}
    <button className="action primary" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}<ArrowRight size={17}/></button>
  </form>
}

export default function TeamEntry({ project }: { project?: string }) {
  const [session, setSession] = useState<TeamSession | null>()
  const [denied, setDenied] = useState(false)
  const [offline, setOffline] = useState(false)
  const [retry, setRetry] = useState(0)

  function enter(current: TeamSession | null) {
    const requested = project ?? new URLSearchParams(location.search).get('project')
    const membership = current?.projects.find(item => item.slug === requested)
    // A fragment survives the launcher's redirect, but must not follow a different project.
    if (!project && membership) {
      location.replace(`/p/${encodeURIComponent(membership.slug)}${location.hash}`)
      return
    }
    setDenied(!!requested && !membership)
    setSession(current)
  }

  useEffect(() => {
    const controller = new AbortController()
    setOffline(false)
    requestSession(undefined, controller.signal).then(current => {
      if (!controller.signal.aborted) enter(current)
    }).catch(() => {
      if (!controller.signal.aborted) setOffline(true)
    })
    return () => controller.abort()
  }, [project, retry])

  useEffect(() => {
    function refresh(event: PageTransitionEvent) {
      if (event.persisted) location.reload()
    }
    window.addEventListener('pageshow', refresh)
    return () => window.removeEventListener('pageshow', refresh)
  }, [])

  if (project && session && !denied) return <Suspense fallback={<p className="empty" role="status">Opening project…</p>}>
    <TeamDashboard key={session.handle} project={project} session={session}/>
  </Suspense>
  return <main className={styles.entry}>
    <title>{session ? 'Projects | e2e flow' : 'Sign in | e2e flow'}</title>
    <div className={styles.panel}>
      <div className="shell-brand"><img src="/flow-mark.svg" width="28" height="28" alt=""/>e2e flow</div>
      {offline ? <>
        <p role="alert">Could not check your session. Check your connection and try again.</p>
        <button className="action" onClick={() => setRetry(retry + 1)}>Try again</button>
      </> : session === undefined ? <p role="status">Checking your session…</p> :
        session === null ? <SignIn enter={enter}/> : <>
          <h1>Choose a project</h1>
          <p>Signed in as <strong>{session.handle}</strong></p>
          {denied && <p role="alert">You don’t have access to the requested project.</p>}
          {session.projects.length ? <nav aria-label="Projects" className={styles.projects}>
            {session.projects.map(({ slug, role }) => <a key={slug} href={`/p/${encodeURIComponent(slug)}`} aria-label={slug}>
              <strong>{slug}</strong><span>{role}</span><ChevronRight size={17}/>
            </a>)}
          </nav> : <p>No projects yet. Ask your workspace administrator for access.</p>}
          <TeamSignOut/>
        </>}
    </div>
  </main>
}
