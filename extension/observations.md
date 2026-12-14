# Capture ordinary web tests without editing the tests

Use this option only on trusted synthetic web targets. It adds a sequence of observed screenshots to each ordinary test attempt. It does not add assertions, infer a screen ID or replace an existing `checkpoint()`.

Keep the project’s normal tests and reporters. In `e2e.config.ts`, wrap the existing `web()` handle and opt in to collecting observations in `flowReporter`:

```ts
import { defineConfig } from 'e2e'
import { web } from '@e2e-dev/web'
import { observeWeb } from './extension/observations.ts'
import { flowReporter } from './extension/reporter.ts'

const origin = 'http://127.0.0.1:3000'
const viewport = { width: 900, height: 600 }
export default defineConfig({
  targets: [{
    name: 'chromium',
    app: { url: origin },
    engine: observeWeb(web({ viewport }), { enabled: true, allowedOrigins: [origin] }),
  }],
  reporters: ['list', flowReporter({
    project: 'Shop', browser: 'chromium', viewport, observations: true, sync: false,
  })],
})
```

Run `npx e2e run` as usual. `enabled` controls local capture. `observations` controls inclusion in the bundle. Both are off by default. `sync: false` keeps the bundle local; follow the [private sync instructions](README.md#sync-and-retry) before turning uploads on. The adapter alone still writes local images. Omit the wrapper or disable it to stop new captures.

## What appears

The adapter samples the current viewport after successful `app.open`, `app.back`, locator click/tap, double click, check, uncheck, select and corresponding pointer taps. The action label is generic. A click that navigates stays a click. These are observations after the operation returns, not a guarantee that asynchronous updates have settled. Fills, keystrokes, `browser.goto`, direct Playwright operations, assertions and `test.step` boundaries do not trigger this sampler.

An attempt can include 23 observations, then a **Capture limit** notice if more were requested. A denied or unavailable image is not a passing comparison. A missing scratch file can leave a gap. The runner supplies run and attempt IDs, not an individual step ID for engine operations. Serial group members share one attempt, so the reporter must not assign group images to a member. Native screenshot attachments and explicit checkpoints remain distinct.

Use a native assertion for a required outcome. Use `app.screenshot()` inside an existing `test.step` for a precisely placed image, or [add a checkpoint](README.md#capture-a-checkpoint) for a shared screen, brand or motion. Keep the original `web()` handle if a custom executor calls `surfaceOf`; the wrapper is a separate engine handle.

## Privacy and storage

- List exact HTTPS origins or loopback HTTP origins, including non-default ports. No wildcards, credentials or paths. An unapproved page or frame prevents sampling. The adapter discards a capture if the page changes during sampling. This policy does not restrict browser navigation, other resources on the page, or e2e’s own screenshots.
- The native web engine masks secure fields, not ordinary text, autofill, account details or values echoed elsewhere. Hide sensitive elements in the test app. No video, DOM text, input arguments, URLs or raw exceptions are added to observation metadata. The usual e2e report still has its own evidence.
- Keep `.e2e/` and `.e2e-flow/` private and untracked. The engine creates a temporary masked PNG under the attempt’s artifact directory. The adapter stores accepted images under `<projectRoot>/.e2e-flow/observations/<run hash>/<attempt hash>/`. The reporter copies verified PNGs into the bundle as `<sha256>.png`. Remove old scratch files according to the project’s retention policy after recording.

The adapter targets `e2e@0.26.1` and `@e2e-dev/web@0.17.2`. From the release root, run `npm run test:extension` for unit checks or `node --import tsx extension/observations.integration.ts` for a loopback-only Chromium fixture. The latter expects an unhandled dialog to fail its test and verifies that the runner retains that failure.
