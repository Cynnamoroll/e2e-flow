# e2e-flow reporter

Keep your web suite, test definitions, and reporters. This MIT release candidate adds a reporter to `e2e@0.26.1` with `@e2e-dev/web@0.17.2` on Node.js 24.8 or later within 24.x. Use a trusted ESM project with the browser already installed. The reporter doesn't run a second browser or determine the test exit code.

**Already have a report?** You don't need this package for a first look. From the installed, built e2e-flow dashboard, run `npm run review -- /absolute/path/to/.e2e/report.json`. Keep the sibling `results/` directory for images. Open the printed loopback link.

## Install locally

1. **Delivered `0.1.0-rc.3` release archive:** Extract the delivered ZIP into `vendor/` under the suite root. Compare the tarball checksum against the delivered `0.1.0-rc.3` digest (`95b3ec392b5bccba2cd9cc0724f7c2ad554735130761c6fe95a7d8d7843ffdf3`) supplied by your operator, then verify the `0.1.0-rc.3` sidecar and install from the suite root:

   ```sh
   (cd vendor && sha256sum -c e2e-flow-reporter-0.1.0-rc.3.tgz.sha256)
   npm install --save-dev ./vendor/e2e-flow-reporter-0.1.0-rc.3.tgz
   npm ls e2e @e2e-dev/web e2e-flow-reporter
   ```

   **Source build from the current checkout:** Running `npm run pack:reporter -- /absolute/output/directory` from the current source checkout produces `e2e-flow-reporter-0.1.0-rc.3.source.0.tgz` and `e2e-flow-reporter-0.1.0-rc.3.source.0.tgz.sha256` (manifest version `0.1.0-rc.3.source.0`). This checkout cannot regenerate or substitute for the delivered `0.1.0-rc.3` tarball or match its digest because the compiled schema now accepts slash IDs. To install a source-packed tarball instead, copy both `0.1.0-rc.3.source.0` files into `vendor/`, check the digest printed by `pack:reporter`, then verify that build's sidecar and install:

   ```sh
   (cd vendor && sha256sum -c e2e-flow-reporter-0.1.0-rc.3.source.0.tgz.sha256)
   npm install --save-dev ./vendor/e2e-flow-reporter-0.1.0-rc.3.source.0.tgz
   npm ls e2e @e2e-dev/web e2e-flow-reporter
   ```

   Keep the verified tarball with your lockfile so `npm ci` can resolve it. The dependency should use `file:vendor/`. No registry publication, copied source, or `tsx` loader is required.

2. In `e2e.config.ts`, import `flowReporter` and append it to your existing `reporters` array. Keep `list` if you previously used the default console reporter.

```ts
import { flowReporter } from 'e2e-flow-reporter'

// Inside your existing defineConfig({ ... }):
reporters: ['list', 'junit', flowReporter()],
```

3. Run your normal `e2e run` command. `flowReporter()` uses the report's project ID and saves locally, even if upload settings exist. Copy the printed `npm run review -- --bundle …` command into a terminal in the dashboard directory. The bundle contains `run.json` and SHA-256-named PNGs when available. A passing check may have no image.

Keep `.e2e/`, `.e2e-flow/`, `.env.local`, and signing keys private, untracked, and off web servers. Names, errors, paths, and screenshots can include sensitive data. Use synthetic data. Don't give untrusted tests credentials.

## Optional action images without test edits

Import `observeWeb` alongside `flowReporter`. Wrap the existing engine and opt in to including the captured images in the bundle. Keep your existing web options and reporters. For example:

```ts
import { defineConfig } from 'e2e'
import { web } from '@e2e-dev/web'
import { flowReporter, observeWeb } from 'e2e-flow-reporter'

const origin = 'http://127.0.0.1:3000'
export default defineConfig({
  targets: [{
    name: 'chromium',
    app: { url: origin },
    engine: observeWeb(web(), { enabled: true, allowedOrigins: [origin] }),
  }],
  reporters: ['list', 'junit', flowReporter({ observations: true })],
})
```

Use an exact HTTPS or loopback HTTP origin including the port, without a path. The adapter samples successful actions such as opens, clicks, and selections. Images belong to a standalone attempt, not a particular assertion or a guaranteed settled screen. Shared serial sessions aren't attributed to individual tests. Disable the wrapper to stop local capture. A screenshot assertion's mask doesn't cover these images. Secure-field masking doesn't hide regular text or echoed values.

For mobile, desktop, Electron, or custom `e2e` engines, wrap the engine with `observeEngine(engine, { enabled: true })` and pass optional `target`, `brandProfile`, and opt-in `vision: { enabled: true }` to `flowReporter(...)`. Deterministic layout, overlap, DOM, and brand-profile checks run automatically; Vision AI stays off unless explicitly enabled and reads `E2E_FLOW_VISION_PROVIDER`, `E2E_FLOW_VISION_API_KEY`, `E2E_FLOW_VISION_MODEL`, and `E2E_FLOW_VISION_BASE_URL`.

## Send results to a private team workspace

Update the dashboard before switching reporters. Older strict validators reject the new fields. Runs missing the browser or viewport are review-only. You can't compare them, approve them as baselines, or use them to verify a fix.

The reporter preserves `test.fail` verdicts and marks expected failures without copying the reason. If an expected failure counts as a pass, it neither files a team issue nor verifies a fix. An unexpected pass keeps the runner's failed verdict. The original e2e report can still contain the reason.

The reporter hashes the actor and hook phase together instead of storing the actor name. It omits the hash for automatically numbered guest sessions such as `launch-1`. Team issues don't match steps across runs when the hash is absent, including steps from older bundles.

Have an administrator register a dedicated Ed25519 runner public key in your project. In the trusted runner environment set:

```sh
export E2E_FLOW_PROJECT=alpha
export E2E_FLOW_URL=https://flow.example.invalid:8443
export E2E_FLOW_TRUSTED_HOST=flow.example.invalid:8443
export E2E_FLOW_UPLOAD_PRIVATE_KEY_FILE=/absolute/private/alpha.pem
```

Replace the examples with your project slug, HTTPS origin, exact host including nondefault port, and the absolute path to your own private key file (mode `0400` or `0600`). Use `NODE_EXTRA_CA_CERTS` before starting Node if your workspace uses a private CA. Never disable TLS checks.

Replace the local reporter entry with `flowReporter({ project: 'alpha', browser: 'chromium', viewport, sync: true })`. Use the actual browser and viewport of one target per run. With an explicit `project`, omitting `sync` also enables upload for compatibility. Use `sync: false` to keep that configuration local. Team uploads sign project-specific requests, never follow redirects, and don't need a bearer token or deployment bypass.

Optionally set `E2E_FLOW_BRANCH`, `E2E_FLOW_COMMIT`, and `E2E_FLOW_JOB` to nonsecret labels for the original execution. Explicit reporter options `branch`, `commit`, and `job` take precedence. Branch and commit otherwise fall back to the report's version control metadata.

Use the original test exit code in CI. Separately retain the whole bundle, even on failure. For team uploads check `delivery.json`: `uploaded` confirms delivery, `pending` means the run arrived but Board still needs confirmation, and `failed` means delivery wasn't confirmed. An absent receipt isn't confirmation. Open the printed run URL after signing in.

## Recover without rerunning tests

**If you have a bundle**, restore its entire directory under `.e2e-flow/bundles/`, fix the upload configuration, then use its printed directory name in place of `RUN_ID`:

```sh
./node_modules/.bin/e2e-flow retry RUN_ID
```

The retry reuses the run ID and only sends PNGs the team project still needs. Exit `1` means failure or pending Board work. Keep the original bundle. Don't edit it or import the report again.

**If you only have a saved report**, restore the trusted, completed e2e 0.26.1 `report-1` document and its sibling `results/` directory. From the original project root, run:

```sh
./node_modules/.bin/e2e-flow import .e2e/report.json --project alpha --browser chromium --viewport 900x600
```

Each import creates a new local bundle with the original `sourceRunId`. Add `--sync` for immediate delivery. Exit `0` confirms the requested operation, even for a failing test. Keep the original execution's CI labels or unset them for import. The exported `importReport(path, options)` API returns a promise of `{ dir, run }` and never uploads.

The reporter converts selected web results, including retries and serial members. Missing, unsafe, incomplete, oversized (over 4,000,000 bytes), or mismatched native PNGs can leave gaps. Review warnings. No import can reconstruct uncaptured images or rely on today's project snapshot for a historical pass. No video or trace files are imported. For optional `checkpoint` data, restore `.e2e-flow/probes/`. Add `--observations` only with consent and the original `.e2e-flow/observations/` from `observeWeb`. These images belong to individual attempts, never inferred steps or shared serial sessions.
