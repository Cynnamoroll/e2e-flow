import { defineConfig } from 'e2e'
import { web } from '@e2e-dev/web'
import { observeMotion } from '../../extension/checkpoint.ts'
import { flowReporter } from '../../extension/reporter.ts'

const viewport = { width: 900, height: 600 }
const url = process.env.INVITATION_APP
if (!url || !/^http:\/\/127\.0\.0\.1:\d+\/(baseline|regression)$/.test(url)) {
  throw new Error('Run examples/invitations/generate.ts to start the local example')
}
export default defineConfig({
  projectId: 'team-workspace',
  tests: 'viewer.e2e.ts',
  assertionTimeout: 1200,
  retries: 1,
  targets: [{ name: 'chromium', app: { url }, engine: web({ viewport, initScripts: [observeMotion] }) }],
  reporters: ['list', flowReporter({ project: 'Team Workspace', browser: 'chromium', viewport, sync: false })],
})
