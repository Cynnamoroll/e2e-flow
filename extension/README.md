# Record a web journey

Use the reporter to save every configured web test, including retries and failures. Add checkpoints where you need screenshots, brand values or a motion timeline. The reporter doesn't drive the browser or change the test exit code.

For an existing suite, [review a saved report or add one reporter entry](../docs/adoption.md) without changing any tests.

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

Use the [verified local package](PACKAGE.md#install-locally) in an ESM suite with `e2e@0.26.1` and `@e2e-dev/web@0.17.2`. To build it from this release checkout after `npm ci`, run `npm run pack:reporter -- /absolute/output/dir`. Copy the resulting tarball and `.sha256` into the suite's `vendor/` directory, verify the checksum, and install the file dependency. Install Chromium with the web adapter's command above if needed. Ignore `.e2e/`, `.e2e-flow/` and `.env.local` in Git and deny access to them in web servers and deployment contexts.

In `e2e.config.ts`, keep your existing targets and reporters. Add `flowReporter` to `reporters`. The web adapter's `initScripts` option is only necessary for motion.

```ts
import { defineConfig } from 'e2e'
import { web } from '@e2e-dev/web'
import { flowReporter, observeMotion } from 'e2e-flow-reporter'

const viewport = { width: 900, height: 600 }
export default defineConfig({
  targets: [{
    name: 'chromium',
    engine: web({ viewport, initScripts: [observeMotion] }),
    app: { url: 'http://127.0.0.1:3000' },
  }],
  reporters: ['list', flowReporter({ project: 'alpha', browser: 'chromium', viewport, sync: false })],
})
```

Use one browser and viewport per run for comparisons. `browser` and `viewport` describe the whole run, not individual targets. Keep project and target names stable. `flowReporter()` always saves locally. When you specify a `project`, the default is to attempt delivery. The example uses `sync: false` for local recording.

Team runs missing the browser or viewport are review-only. You can't compare them, approve them as baselines, or use them to verify a fix. For both live and imported reports, `attempt.expectedFailure: true` preserves a native `test.fail` mark without its reason. A marked pass can contain a failed assertion. It neither files a team issue nor verifies a fix. An unexpected pass keeps the runner's failed verdict.

`step.native.contextHash` distinguishes actor and hook phase without recording the raw actor name. The reporter omits the hash for automatically numbered guest sessions such as `launch-1`: launch order doesn't identify the same participant across runs. Treat missing context, including older bundles, as unknown rather than as the primary test body.

Run `npx e2e run` as usual. The reporter records the selected web results, ordered steps, errors, and available PNGs. The optional `step.native` fields retain the runner's attempt-local index, parent index, kind, and API identifier. These indices aren't the dashboard's step numbers. A failed `test.step` without its own error doesn't file a second Board bug for a linked failing child. For a failed checkpoint, Board favors the captured checkpoint. Older manifests don't establish ordinary parentage, so they can still show separate bugs.

`toHaveScreenshot` can pass within tolerance without saving the rendered image. In that case the reporter may keep a stored project PNG with `screenshotSource: "project-reference"`. It can serve as the approved side of a comparison, never as **Current**. For older passing matcher images without a source, the dashboard marks the source unverified and withholds the current image. Failed matchers use an actual attachment, never the expected or diff file. Checkpoints retain their own screenshots.

Update the dashboard before switching reporters. The new fields are optional for existing v1 bundles, but older strict validators reject unknown fields.

## Opt in to action screenshots

For existing standalone web tests, [enable both the adapter and reporter](observations.md). Both options default to off. The adapter can save local screenshots even if the reporter option is off. Use trusted synthetic pages only. Masking secure fields does not hide other text or reflected input.

Observations belong to the exact run and attempt, not individual steps or named screens. The reporter omits them for shared serial sessions. A notice about an unavailable image is not a test failure. Use explicit checkpoints for named screens, motion, and brand data.

## Multi-platform capture and visual defect detection

`e2e-flow` supports `@e2e-dev/web`, `@e2e-dev/mobile`, `@e2e-dev/desktop`, `@e2e-dev/electron`, and custom `e2e` engines:

- Wrap any engine with `observeEngine(engine, { enabled: true })` to capture action screenshots and run deterministic layout analysis whenever the engine exposes `observe()`. On web engines, pass `allowedOrigins` to keep origin guards active.
- Call `checkpoint({ app, browser, screen }, name, options)` on any platform. On web or Electron renderers, it collects brand tokens, CSS motion, broken images, text overflow, and DOM overlap checks. On native mobile or desktop without `browser`, it captures `app.screenshot('flow-checkpoint')` and analyzes `options.layout` or `screen.observe?.()`.
- Pass optional `target` and `brandProfile` to `flowReporter(...)` to record platform metadata and detect off-brand colors, fonts, and logos deterministically.

Visual defect detection runs in two layers:

1. **Always-on deterministic analysis:** Checks semantic/DOM layout trees for overlapping elements, viewport clipping, zero-size interactive controls, broken images, text overflow, and `brandProfile` drift, then computes a finding-aware run `verdict` (`ready`, `ready-with-polish`, `ready-with-issues`, `failed`, or `inconclusive`).
2. **Opt-in Vision AI (disabled by default):** Enable post-capture pixel inspection by passing `vision: { enabled: true }` to `flowReporter(...)`. Configure any supported provider via options or environment variables:
   - `E2E_FLOW_VISION_PROVIDER`: `openai-compatible` (default), `anthropic`, or `gemini`
   - `E2E_FLOW_VISION_API_KEY`: provider API key
   - `E2E_FLOW_VISION_MODEL`: model identifier
   - `E2E_FLOW_VISION_BASE_URL`: optional custom endpoint URL

When disabled, no external Vision API requests are made. Vision findings are strictly schema-validated and errors degrade gracefully without losing test results.

## Capture a checkpoint

In a test under `tests/`, wait for the effect before taking the checkpoint. Capturing immediately after a click can miss the animation start. This example waits for running, finite animations. If the effect starts after an asynchronous update, wait for that UI state first.

```ts
import { test } from '@e2e-dev/web'
import { checkpoint } from 'e2e-flow-reporter'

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

For a self-hosted team, [configure project-scoped signing](PACKAGE.md#send-results-to-a-private-team-workspace). Set `E2E_FLOW_PROJECT` to the same slug used in the reporter. Only that project's missing PNGs are sent, then the manifest. Use [the package CLI](PACKAGE.md#recover-without-rerunning-tests) to retry by run ID or convert an original saved e2e report. Keep the full bundle and use `retry` for delivery problems. Each import creates a new run.

### Local and legacy servers

Leave `E2E_FLOW_PROJECT` unset for these modes.

Set `E2E_FLOW_URL` in the runner environment or untracked `.env.local` in the launch directory. Process settings take precedence. Use HTTP only on loopback.

For [signed uploads](../server/README.md#signed-uploads), set `E2E_FLOW_UPLOAD_PRIVATE_KEY_FILE` to the absolute path of a dedicated owner-only Ed25519 key. Set `E2E_FLOW_URL` to the verified deployment HTTPS origin and `E2E_FLOW_TRUSTED_HOST` to its exact hostname. Supply `VERCEL_AUTOMATION_BYPASS_SECRET` separately for deployment protection, only on trusted runners. The uploader won't follow redirects or send a bypass header to loopback. An invalid signing key stops the upload without falling back to a token.

For local or existing bearer-only servers, omit the signing key file setting and set `E2E_FLOW_UPLOAD_TOKEN` to the server's upload credential.

The reporter saves `.e2e-flow/bundles/RUN_ID/run.json` and SHA-256-named PNGs before sending any data. It uploads each distinct PNG first, then the manifest. On failure, correct the destination, credentials or connection and retry from the same directory:

```sh
./node_modules/.bin/e2e-flow retry RUN_ID
```

Replace `RUN_ID` with the printed directory name. In the source checkout, use `npm run retry -- RUN_ID` instead. A failed retry exits nonzero. HTTP 413 retains the bundle: each raw PNG and manifest must fit within 4,000,000 bytes. The reporter omits oversized native PNGs with a warning. Reduce the viewport or evidence volume and record a new run rather than editing the bundle. Keep bundles private and remove them after verification according to your retention policy. Probe files live under the test project's `.e2e-flow/probes/`; the retry command doesn't need them.

`Run uploaded. Board bugs pending` means the dashboard saved your failed report, but couldn't confirm all automatic bugs. Retry the same bundle with the command above. The retry exits nonzero while bugs are pending. It doesn't duplicate bugs, reset their status, or assign them. Each new failed run gets its own bugs, so keep the original run ID when retrying.
