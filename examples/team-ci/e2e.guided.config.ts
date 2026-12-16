// Copy unchanged as e2e.config.ts in a separate Paper receipts suite after `npm run connect -- ... --apply`
// (which installs e2e-flow-reporter@0.1.0-rc.3.source.1) and one-time operator registration of only the
// copied public.spki file on the Team server via `npm run team:admin -- runner`.
// Set PAPER_APP to the app under test and PAPER_TEAM_URL to the exact canonical HTTPS /p/<slug> URL
// confirmed by `connect`, then run the suite's ordinary test command (for example `npm run test:web`).
import { defineConfig } from 'e2e'
import { junit } from 'e2e/reporters'
import { web } from '@e2e-dev/web'
import { flowReporter } from 'e2e-flow-reporter'

const viewport = { width: 900, height: 600 }
const origin = process.env.PAPER_APP!
const team = process.env.PAPER_TEAM_URL
if (!team) {
  throw new Error('Set PAPER_TEAM_URL to the exact canonical HTTPS /p/<slug> Team project URL confirmed by npm run connect.')
}

export default defineConfig({
  projectId: 'paper-receipts',
  assertionTimeout: 1200,
  retries: 1,
  targets: [{
    name: 'chromium',
    app: { url: origin },
    engine: web({ viewport }),
  }],
  reporters: [
    'list',
    junit({ outputFile: 'reports/junit.xml' }),
    flowReporter({ team, browser: 'chromium', viewport }),
  ],
})
