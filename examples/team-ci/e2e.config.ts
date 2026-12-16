import { defineConfig } from 'e2e'
import { junit } from 'e2e/reporters'
import { web } from '@e2e-dev/web'
import { flowReporter } from 'e2e-flow-reporter'

const viewport = { width: 900, height: 600 }
const origin = process.env.PAPER_APP!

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
    flowReporter({ project: process.env.E2E_FLOW_PROJECT!, browser: 'chromium', viewport }),
  ],
})
