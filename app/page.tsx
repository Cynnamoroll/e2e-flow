import { headers } from 'next/headers'
import { initialHistory } from '../server/initial-history'
import { isTeamMode } from '../server/team/context.ts'
import Dashboard from './Dashboard'
import TeamEntry from './TeamEntry'

export const dynamic = 'force-dynamic'

export default async function Page() {
  if (isTeamMode()) return <TeamEntry/>
  const history = await initialHistory(await headers())
  return <Dashboard initialHistory={history}/>
}
