import { execFileSync } from 'node:child_process'

export function dashboardOrigin(host) {
  if (typeof host !== 'string' || !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(host) ||
      new URL(`https://${host}`).hostname !== host) {
    throw new Error('Expected the exact approved HTTPS dashboard hostname.')
  }
  return `https://${host}`
}

// This function runs inside the signed-in tab. Keep its inputs data-only and its output narrow.
async function inTab(origin, body) {
  if (window.top !== window || location.origin !== origin || location.pathname !== '/' ||
      !/^#board(?:\?|$)/.test(location.hash)) return { status: 0 }
  const response = await fetch(origin + (body ? '/api/board' : '/api/board?factory=1'), {
    mode: 'same-origin', credentials: 'same-origin', redirect: 'error', cache: 'no-store',
    ...(body && {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    }),
  })
  if (!response.ok) return { status: response.status }
  const data = await response.json()
  const fields = ({ title, status, assignee }) => ({ title, status, assignee })
  function project(card) {
    const { id, revision, factory } = card
    const { state, workstreamId, taskId, base } = factory
    return { id, revision, ...fields(card), factory: {
      state, workstreamId, taskId, base: base && fields(base),
    } }
  }
  return { status: response.status, data: body
    ? { card: project(data.card) }
    : { source: data.source, cards: data.cards.map(project) } }
}

export function browserRequest(origin, body) {
  return `(${inTab.toString()})(${JSON.stringify(origin)},${JSON.stringify(body ?? null)})`
}

export function desktop(origin, execute = execFileSync, env = process.env) {
  return (body) => {
    let result
    try {
      if (!env.FACTORY_DESKTOP_CDP_PORT || !env.AGENT_BROWSER_CDP || !env.AGENT_BROWSER_SESSION) {
        throw new Error()
      }
      const envelope = JSON.parse(execute('agent-browser', [
        '--cdp', env.AGENT_BROWSER_CDP, '--json', 'eval', '--stdin',
      ], {
        input: browserRequest(origin, body), encoding: 'utf8', timeout: 30_000,
        stdio: ['pipe', 'pipe', 'pipe'],
      }))
      if (envelope.success) result = envelope.data?.result
    } catch {
      // Never print a CLI exception: it may include browser arguments or an untrusted page.
    }
    if (result?.status === 409) throw new Error('Conflict. Refresh both records before retrying.')
    if (result?.status === 400 || result?.status === 404) {
      throw new Error('Board rejected the request. Check the pairing and fields.')
    }
    if (result?.status !== 200 || !result.data) {
      throw new Error('Offline or unverified. Check the signed-in Board tab. Reconcile before retrying.')
    }
    return result.data
  }
}
