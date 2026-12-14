import Dashboard from '../../app/Dashboard'
import type { History } from '../../app/useRunHistory'
import history from '../fixture/history.json'

export const dynamic = 'force-static'

export default function Page() {
  return <Dashboard initialHistory={history as unknown as History}/>
}
