import { defineConfig } from 'e2e'
import { web } from '@e2e-dev/web'
import { flowReporter, observeMotion } from 'e2e-flow-reporter'

const viewport = { width: 900, height: 600 }

export default defineConfig({
  projectId: 'flow-receipt',
  tests: 'receipt.e2e.ts',
  assertionTimeout: 1500,
  targets: [{
    name: 'chromium', app: { url: process.env.RECEIPT_APP! },
    engine: web({ viewport, initScripts: [observeMotion] }),
  }],
  reporters: ['list', flowReporter({
    project: process.env.E2E_FLOW_PROJECT!, browser: 'chromium', viewport, sync: false,
  })],
})
