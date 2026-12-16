import type { Run } from '../shared/schema'
import { runLabel } from './review'
import { useWorkspace } from './Workspace'

export function RunSelector({ run, runs, link }: { run: Run; runs: Run[]; link: (id: string) => string }) {
  const history = useWorkspace()?.history
  return <select aria-label="Choose run" value={run.id} onChange={event => {
    const id = event.target.value
    if (id) location.hash = link(id)
    else void history?.loadMore()
  }}>
    {history ? history.summaries.map(item => <option key={item.id} value={item.id}>
      {new Date(item.startedAt).toISOString().slice(0, 19).replace('T', ' ')} UTC · {item.status} · {item.id.slice(0, 8)}
    </option>) : runs.map(item => <option key={item.id} value={item.id}>{runLabel(item)}</option>)}
    {history?.hasMore && <option value="" disabled={history.loading}>Load older runs…</option>}
  </select>
}
