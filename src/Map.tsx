import { usePhone } from './Phone'
import { PhoneMap } from './PhoneMap'
import { RunMap, type MapProps } from './RunMap'

export default function MapView({ runs, baselineId, route, report }: MapProps) {
  const phone = usePhone()
  const id = new URLSearchParams(route.split('?')[1]).get('run')
  const run = id ? runs.find(r => r.id === id) : runs[0]
  if (!run) return <p className="empty">Run not found. <a href="#map">See latest run</a></p>
  if (phone) return <PhoneMap key={run.id} {...{ run, runs, baselineId, route, report }}/>
  return <RunMap key={run.id} {...{ run, runs, baselineId, route, report }}/>
}
