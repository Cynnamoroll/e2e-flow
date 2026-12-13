# Record a web journey

Use the reporter to save every configured web test, including retries and failures. Add checkpoints where you need screenshots, brand values or a motion timeline. The reporter doesn't drive the browser or change the test exit code.

## Try the synthetic checkout

Use Node.js 24.8 or later within the 24.x release line. From the repository root:

```sh
npm ci
npx @e2e-dev/web install chromium
npm run test:extension
node --import tsx examples/verify.ts
```

The verifier starts its own loopback API and synthetic shop. It runs three passing tests, then changes the checkout. **Two failures in the second run are expected**: a screenshot mismatch and a total of $42 instead of $24. The verifier checks the API manifests, PNG hashes, logo, typography, colors and motion. Look for both `passed: verified` and `failed: verified`. It doesn't touch your team's baseline.

To view these journeys in your own dashboard, [start the local server](../README.md#run-locally), set the upload token, then run:

```sh
E2E_FLOW_URL=http://127.0.0.1:5173 npm run pilot
```

Without a configured URL, `npm run pilot` saves bundles only. The pilot updates **only** its own e2e snapshot under `examples/.e2e-flow/`. In Runs, review the passing Paper Shop run and explicitly approve it as the team's baseline. Open the failed run and choose **Checkout → Confirm** to compare the receipt and its animation. Open **Receipt total** for the text assertion.

## Add the reporter to another project

Copy `extension/` and `shared/schema.ts` together, preserving their relative paths. Use an ESM project with `e2e@0.26.1`, `@e2e-dev/web@0.17.2`, `zod@4.6.7` and `tsx@4.23.16`. Install Chromium with the web adapter's command above. Ignore `.e2e/`, `.e2e-flow/` and `.env.local` in Git and deny access to them in web servers and deployment contexts.

In `e2e.config.ts`, keep your existing targets and reporters. Add `flowReporter` to `reporters`. The web adapter's `initScripts` option is only necessary for motion.

```ts
import { defineConfig } from 'e2e'
import { web } from '@e2e-dev/web'
import { flowReporter } from './extension/reporter.ts'
import { observeMotion } from './extension/checkpoint.ts'

const viewport = { width: 900, height: 600 }
export default defineConfig({
  targets: [{
    name: 'chromium',
    engine: web({ viewport, initScripts: [observeMotion] }),
    app: { url: 'http://127.0.0.1:3000' },
  }],
  reporters: ['list', flowReporter({ project: 'Shop', browser: 'chromium', viewport })],
})
```

Use one browser and viewport per run for comparisons. `browser` and `viewport` describe the whole run, not individual targets. Keep project and target names stable. Set `sync: false` in the reporter options to record locally without attempting an upload.

Run `npx e2e run` as usual. The reporter reads selected web results, ordered steps, errors and available PNGs from the finished report. For a passing `toHaveScreenshot`, it uses the stored project reference when available, not an independent capture. With matcher tolerances, that reference can differ from the rendered page. Failures prefer the actual image. A missing image isn't a passing visual check.

## Capture a checkpoint

In a test under `tests/`, after the app is ready:

```ts
import { test } from '@e2e-dev/web'
import { checkpoint } from '../extension/checkpoint.ts'

test('Checkout', async ({ app, browser, screen }) => {
  await app.open()
  await screen.getByRole('button', { name: 'Confirm' }).click()
  await checkpoint({ app, browser }, 'Confirm', 'header img, h1, button')
})
```

The optional selector defaults to `[data-flow]`. The first 64 matching elements contribute computed foreground and background colors, font settings and HTTP(S) image references without query strings or fragments. Use stable `data-flow` values on animated elements. The probe collects up to 128 CSS animation and transition starts in the current document since navigation or the last checkpoint. It matches events to live effects. Short-lived effects can be missed, and navigation clears previous events. It doesn't inspect canvas, video or arbitrary JavaScript renderers. Wait for a known UI state before capturing the screenshot. See [the checkout test](../examples/checkout.e2e.ts) for a finite-animation example.

Checkpoints execute real test steps: a bad selector or failed screenshot can fail the test. Screenshots may expose text outside secure inputs, including values echoed by the app. Use synthetic data. Hide private elements in the test app before capture, including on failure paths. Don't put credentials or private identifiers in step names, image paths, DOM IDs, motion labels or assertions. Don't run untrusted tests with upload credentials.

## Sync and retry

Set `E2E_FLOW_URL` to the dashboard origin and `E2E_FLOW_UPLOAD_TOKEN` to the server's upload credential in the runner environment or untracked `.env.local` in the launch directory. Process settings take precedence. Use HTTP only on loopback. For a protected deployment, follow [private hosting setup](../README.md#host-privately-on-vercel) and supply `VERCEL_AUTOMATION_BYPASS_SECRET` plus `E2E_FLOW_TRUSTED_HOST` equal to the HTTPS host, without a scheme or path. The uploader won't follow redirects or send a bypass header to loopback. The upload token is still required.

The reporter saves `.e2e-flow/bundles/RUN_ID/run.json` and SHA-256-named PNGs before sending any data. It uploads each distinct PNG first, then the manifest. On failure, correct the destination, credentials or connection and retry from the same directory:

```sh
node --import tsx extension/retry.ts RUN_ID
```

Replace `RUN_ID` with the printed directory name. In this checkout, `npm run retry -- RUN_ID` does the same thing. A failed retry exits nonzero. HTTP 413 retains the bundle: each raw PNG and manifest must fit within 4,000,000 bytes. Reduce the viewport or evidence volume and record a new run rather than editing the bundle. Keep bundles private and remove them after verification according to your retention policy. Probe files live under the test project's `.e2e-flow/probes/`; the retry command doesn't need them.
