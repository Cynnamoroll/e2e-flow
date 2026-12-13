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

Without a configured URL, `npm run pilot` saves bundles only. The pilot updates **only** its own e2e snapshot under `examples/.e2e-flow/`. In Map, follow **Catalog → Review cart**. The cart branches to checkout or **Edit quantity**. Follow **Save changes** back to the same cart to see the updated quantity. In Runs, review the passing Paper Shop run and explicitly approve it as the team's baseline. Open the failed run and choose **Checkout → Confirm** to compare the receipt and its animation. Open **Receipt total** for the text assertion.

## Add the reporter to another project

Copy `extension/`, `shared/schema.ts` and `shared/upload-signature.ts` together, preserving their relative paths. Use an ESM project with `e2e@0.26.1`, `@e2e-dev/web@0.17.2`, `zod@4.6.7` and `tsx@4.23.16`. Install Chromium with the web adapter's command above. Ignore `.e2e/`, `.e2e-flow/` and `.env.local` in Git and deny access to them in web servers and deployment contexts.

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

In a test under `tests/`, wait for the effect before taking the checkpoint. Capturing immediately after a click can miss the animation start. This example waits for running, finite animations. If the effect starts after an asynchronous update, wait for that UI state first.

```ts
import { test } from '@e2e-dev/web'
import { checkpoint } from '../extension/checkpoint.ts'

test('Checkout', async ({ app, browser, screen }) => {
  await app.open()
  await checkpoint({ app, browser }, 'Checkout', { screenId: 'checkout', selector: 'h1, button' })
  await screen.getByRole('button', { name: 'Confirm' }).click()
  await browser.evaluate(async () => {
    const effects = document.getAnimations().filter(animation =>
      animation.playState === 'running' && Number.isFinite(animation.effect?.getComputedTiming().endTime))
    await Promise.all(effects.map(animation => animation.finished))
    return true
  })
  await checkpoint({ app, browser }, 'Confirm', {
    screenId: 'receipt', action: 'Confirm', selector: 'header img, h1, button',
  })
})
```

Use `screenId` for the logical screen, not the name of the test. Reuse it across flows or visits to share a node within the same project, browser and viewport. Each checkpoint keeps its own image. The ID must start with a lowercase letter and use at most 64 lowercase letters, digits and single hyphens between words. `action` is a short, static label for the action **into** this screen, up to 80 characters. Omit it on the first screen. Never derive these fields from URLs, input values or user data. Both fields are optional. Older calls with just a name or a selector string still work; untagged flows stay separate.

To link a failure to the captured screen, add `verify: () => expect(screen.getByTestId('total')).toHaveText('$24.00')` to the options and import `expect` from `e2e`. The check runs inside the named step after its screenshot. A failed check marks that step failed and preserves the original assertion. See [the receipt and cart tests](../examples/checkout.e2e.ts).

The optional selector defaults to `[data-flow]`. The first 64 matching elements contribute computed foreground and background colors, font settings and HTTP(S) image paths without origins, query strings or fragments. Use stable `data-flow` values on animated elements. The probe collects up to 128 CSS animation and transition starts in the current document since navigation or the last checkpoint. It matches events to live effects. Short-lived effects can be missed, and navigation clears previous events. It doesn't inspect canvas, video or arbitrary JavaScript renderers.

Checkpoints execute real test steps: a bad selector or failed screenshot can fail the test. Screenshots may expose text outside secure inputs, including values echoed by the app. Use synthetic data. Hide private elements in the test app before capture, including on failure paths. Don't put credentials or private identifiers in step names, image paths, DOM IDs, motion labels or assertions. Don't run untrusted tests with upload credentials.

## Sync and retry

Set `E2E_FLOW_URL` in the runner environment or untracked `.env.local` in the launch directory. Process settings take precedence. Use HTTP only on loopback.

For [signed uploads](../server/README.md#signed-uploads), set `E2E_FLOW_UPLOAD_PRIVATE_KEY_FILE` to the absolute path of a dedicated owner-only Ed25519 key. Set `E2E_FLOW_URL` to the verified deployment HTTPS origin and `E2E_FLOW_TRUSTED_HOST` to its exact hostname. Supply `VERCEL_AUTOMATION_BYPASS_SECRET` separately for deployment protection, only on trusted runners. The uploader won't follow redirects or send a bypass header to loopback. An invalid signing key stops the upload without falling back to a token.

For local or existing bearer-only servers, omit the signing key file setting and set `E2E_FLOW_UPLOAD_TOKEN` to the server's upload credential.

The reporter saves `.e2e-flow/bundles/RUN_ID/run.json` and SHA-256-named PNGs before sending any data. It uploads each distinct PNG first, then the manifest. On failure, correct the destination, credentials or connection and retry from the same directory:

```sh
node --import tsx extension/retry.ts RUN_ID
```

Replace `RUN_ID` with the printed directory name. In this checkout, `npm run retry -- RUN_ID` does the same thing. A failed retry exits nonzero. HTTP 413 retains the bundle: each raw PNG and manifest must fit within 4,000,000 bytes. Reduce the viewport or evidence volume and record a new run rather than editing the bundle. Keep bundles private and remove them after verification according to your retention policy. Probe files live under the test project's `.e2e-flow/probes/`; the retry command doesn't need them.

`Run uploaded. Board bugs pending` means the dashboard saved your failed report, but couldn't confirm all automatic bugs. Retry the same bundle with the command above. The retry exits nonzero while bugs are pending. It doesn't duplicate bugs, reset their status, or assign them. Each new failed run gets its own bugs, so keep the original run ID when retrying.
