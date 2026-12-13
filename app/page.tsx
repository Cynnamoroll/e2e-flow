import { headers } from 'next/headers'
import { initialHistory } from '../server/initial-history'
import Dashboard from './Dashboard'

export const dynamic = 'force-dynamic'

export default async function Page() {
  const history = await initialHistory(await headers())
  return <Dashboard initialHistory={history}/>
}
