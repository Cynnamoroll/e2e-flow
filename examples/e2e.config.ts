import { defineConfig } from 'e2e'
import { web } from '@e2e-dev/web'
import { observeMotion } from '../extension/checkpoint.ts'
import { flowReporter } from '../extension/reporter.ts'

const viewport = { width: 900, height: 600 }
export default defineConfig({
  projectId: 'paper-shop',
  tests: '.e2e-flow/pilot/checkout.e2e.ts',
  assertionTimeout: 1200,
  targets: [{
    name: 'chromium', app: { url: process.env.PILOT_APP! },
    engine: web({ viewport, initScripts: [observeMotion] }),
  }],
  reporters: ['list', flowReporter({
    project: 'Paper Shop', browser: 'chromium', viewport, sync: process.env.PILOT_SYNC === '1',
  })],
})
