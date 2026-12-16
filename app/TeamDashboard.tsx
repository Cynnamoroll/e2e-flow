'use client'

import { Check, Copy, Radio } from 'lucide-react'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import type { Role, TeamSession } from '../shared/team'
import { WorkspaceContext, type TeamBoardProps, type TeamScope } from '../src/Workspace'
import { usePhone } from '../src/Phone'
import { DashboardShell } from './Dashboard'
import { requestSession, sessionChannel, TeamSignOut } from './TeamEntryActions'
import { TeamBoard, TeamIssueAction, TeamIssuesProvider } from './TeamIssues'
import { TeamRepair } from './TeamRepair'
import { TeamRunReview } from './TeamRunReview'
import { useTeamHistory } from './useTeamHistory'
import './team-repair.css'

function Snippet({ label, code }: { label: string; code: string }) {
  const [status, setStatus] = useState('')
  async function copy() {
    try {
      await navigator.clipboard.writeText(code)
      setStatus('Copied')
    } catch {
      setStatus('Select and copy the text manually.')
    }
  }
  return <>
    <div className="row">
      <button type="button" className="action" onClick={copy}>
        {status === 'Copied' ? <Check size={14}/> : <Copy size={14}/>}Copy {label}
      </button>
      <span role="status">{status}</span>
    </div>
    <pre><code>{code}</code></pre>
  </>
}

function SetupStep({ title, children }: { title: string; children: ReactNode }) {
  return usePhone() ? <details>
    <summary>{title}</summary>
    {children}
  </details> : <><h2>{title}</h2>{children}</>
}

function ConnectSuite({ project }: { project: string }) {
  return <section className="panel team-setup">
    <p className="row muted" role="status"><Radio size={16}/>Waiting for the first run</p>
    <h1>Connect {project} to your web tests</h1>
    <p>Keep your e2e tests and reporters. Native steps and attempts appear without adding checkpoints.</p>
    <SetupStep title="1. Add the reporter">
      <p>Install the verified reporter tarball as a development dependency. Add this import to <code>e2e.config.ts</code> and append the call to your reporters array.</p>
      <p>Replace the example browser and viewport with the actual values from your web target. Missing values prevent baseline comparison and fix verification.</p>
      <Snippet label="reporter setup" code={`import { flowReporter } from 'e2e-flow-reporter'

flowReporter({
  project: '${project}',
  browser: 'chromium',
  viewport: { width: 900, height: 600 },
})`}/>
    </SetupStep>
    <SetupStep title="2. Configure a trusted CI job">
      <p>Ask your administrator to register the runner’s public key for this project. Set the private key file path only in trusted jobs.</p>
      <Snippet label="CI settings" code={`export E2E_FLOW_PROJECT=${project}
export E2E_FLOW_URL=${location.origin}
export E2E_FLOW_TRUSTED_HOST=${location.host}
export E2E_FLOW_UPLOAD_PRIVATE_KEY_FILE=/path/to/runner.pem`}/>
    </SetupStep>
    <SetupStep title="3. Run your usual e2e command">
      <p>This page updates automatically. If delivery fails, keep the private bundle and retry with <code>npx --no-install e2e-flow retry RUN_ID</code>. You don’t need to rerun the tests.</p>
    </SetupStep>
  </section>
}

function RepairBoard(props: TeamBoardProps) {
  return <TeamBoard {...props} renderRepair={(card, scope) => <TeamRepair key={card.id} card={card} scope={scope}/>}/>
}

function Project({ scope, handle }: { scope: TeamScope; handle: string }) {
  const [hash, setHash] = useState(() => location.hash)
  const history = useTeamHistory(scope, hash)
  return <WorkspaceContext.Provider value={{
    scope, history, RunReview: TeamRunReview, IssueAction: TeamIssueAction, Board: RepairBoard,
  }}>
    <TeamIssuesProvider scope={scope}>
      <DashboardShell {...history} setHash={setHash} exportHref={`/api/p/${scope.project}/export`}
        account={<div className="team-account">
          <span title={`${handle} · ${scope.role}`}>{handle} · {scope.role}</span>
          <TeamSignOut/>
        </div>}
        empty={!history.error && <ConnectSuite project={scope.project}/>}/>
    </TeamIssuesProvider>
  </WorkspaceContext.Provider>
}

function membership(session: TeamSession | null, project: string): Role | undefined {
  return session?.projects.find(item => item.slug === project)?.role
}

export function TeamDashboard({ project, session }: { project: string; session: TeamSession }) {
  const role = membership(session, project)
  const [denied, setDenied] = useState('')
  const scope = useMemo<TeamScope | null>(() => role ? {
    project, role,
    async request(path, init) {
      const base = `/api/p/${project}/`
      const url = new URL(base + path.slice(1), location.origin)
      if (!path.startsWith('/') || !url.pathname.startsWith(base)) throw Error('Invalid project path')
      const response = await fetch(url, { ...init, cache: 'no-store', credentials: 'same-origin', redirect: 'error' })
      if (response.status === 401) setDenied('Your session has ended.')
      if (response.status === 403) setDenied('Your access to this project has changed.')
      return response
    },
  } : null, [project, role])

  useEffect(() => {
    if (denied || !scope) return
    const controller = new AbortController()
    let pending = false
    async function checkSession() {
      if (document.hidden || pending) return
      pending = true
      try {
        const current = await requestSession(undefined, controller.signal)
        if (!controller.signal.aborted && (current?.handle !== session.handle || membership(current, project) !== role))
          setDenied('Your session or project access has changed.')
      } catch {
        // History and Board distinguish temporary connection loss from an explicit denial.
      } finally {
        pending = false
      }
    }
    const channel = sessionChannel()
    const changed = () => setDenied('Your session has changed.')
    if (channel) channel.onmessage = changed
    window.addEventListener('e2e-flow-session', changed)
    window.addEventListener('focus', checkSession)
    document.addEventListener('visibilitychange', checkSession)
    return () => {
      controller.abort()
      channel?.close()
      window.removeEventListener('e2e-flow-session', changed)
      window.removeEventListener('focus', checkSession)
      document.removeEventListener('visibilitychange', checkSession)
    }
  }, [denied, scope, project, role, session.handle])

  if (denied || !scope) return <main className="wrap content">
    <p className="message bad" role="alert">{denied || 'You don’t have access to this project.'}</p>
    <div className="row">
      <a href="/">Projects</a>
      <button className="action" onClick={() => location.reload()}>Reopen project</button>
    </div>
  </main>
  return <Project scope={scope} handle={session.handle}/>
}
