import { notFound } from 'next/navigation'
import { isTeamMode } from '../../../server/team/context.ts'
import TeamEntry from '../../TeamEntry'

export const dynamic = 'force-dynamic'

export default async function ProjectPage({ params }: { params: Promise<{ project: string }> }) {
  const { project } = await params
  if (!isTeamMode() || !/^[a-z][a-z0-9-]{0,47}$/.test(project)) notFound()
  return <TeamEntry project={project}/>
}
