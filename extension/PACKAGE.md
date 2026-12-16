# e2e-flow reporter

Keep your web suite, test definitions, and reporters. This MIT release candidate adds a reporter to `e2e@0.26.1` with `@e2e-dev/web@0.17.2` on Node.js `24.8.0` or later within `24.x` (`>=24.8.0 <25`). Use a trusted ESM project with the browser already installed. The reporter doesn't run a second browser or determine the test exit code.

**Already have a report?** You don't need this package for a first look. From the built **dashboard directory** (after `npm ci` and `npm run build` once), run `npm run review -- "/absolute/path/to/.e2e/report.json"`. Keep the sibling `results/` directory for images. Open the printed loopback link; press **Ctrl+C** to stop the server and remove the temporary scratch directory under `~/.cache/e2e-flow/` (if terminated abruptly, inspect `~/.cache/e2e-flow/` and delete the leftover directory manually).

## Install locally

1. **Delivered `0.1.0-rc.3` release archive (local and manual/CI modes only):** Extract the delivered ZIP into `vendor/` under the **suite root**. Compare the tarball checksum against the delivered `0.1.0-rc.3` digest (`95b3ec392b5bccba2cd9cc0724f7c2ad554735130761c6fe95a7d8d7843ffdf3`) supplied by your operator, then verify the `0.1.0-rc.3` sidecar and install from the **suite root** (the `&&` chain stops installation if verification fails). This older delivered archive does not support guided `team:` mode:

   ```sh
   (cd vendor && sha256sum -c e2e-flow-reporter-0.1.0-rc.3.tgz.sha256) &&
   npm install --save-dev ./vendor/e2e-flow-reporter-0.1.0-rc.3.tgz &&
   npm ls e2e @e2e-dev/web e2e-flow-reporter
   ```

   **Source build from the current checkout (`0.1.0-rc.3.source.1`):** For guided private Team setup, `npm run connect` from the dashboard checkout packs, verifies checksums, and installs `0.1.0-rc.3.source.1` with `--ignore-scripts` (see Guided Team delivery below). To pack manually from the **dashboard directory** after `npm ci` (`npm run build` isn't required to pack, only for `npm run review`), run `npm run pack:reporter -- "/absolute/path/to/web-project/vendor"` to write `e2e-flow-reporter-0.1.0-rc.3.source.1.tgz` and `e2e-flow-reporter-0.1.0-rc.3.source.1.tgz.sha256` (manifest version `0.1.0-rc.3.source.1`) directly into your suite's `vendor/` directory. This checkout cannot regenerate or substitute for the delivered `0.1.0-rc.3` tarball or match its digest because the compiled package includes slash-ID validation and guided Team delivery support. Compare the digest printed by `pack:reporter` with the `.sha256` sidecar, then verify that build's sidecar and install from the **suite root**:

   ```sh
   (cd vendor && sha256sum -c e2e-flow-reporter-0.1.0-rc.3.source.1.tgz.sha256) &&
   npm install --save-dev ./vendor/e2e-flow-reporter-0.1.0-rc.3.source.1.tgz &&
   npm ls e2e @e2e-dev/web e2e-flow-reporter
   ```

   Keep the verified tarball with your lockfile so `npm ci` can resolve it. The dependency should use `file:vendor/`. Installing it resolves its runtime dependencies (`zod@4.6.7`, `ajv@8.20.0`, `ajv-formats@3.0.1`) alongside your `e2e@0.26.1` and `@e2e-dev/web@0.17.2` peers; no registry publication, copied source, dashboard build, or `tsx` loader is required in the suite.

2. In `e2e.config.ts`, import `flowReporter` and append it to your existing `reporters` array. Preserve any reporters you already configure (add `'junit'` only if your suite already uses it), and keep `'list'` if you previously used the default console reporter.

```ts
import { flowReporter } from 'e2e-flow-reporter'

// Inside your existing defineConfig({ ... }), preserving any existing reporters:
reporters: ['list', flowReporter()],
```

3. Run your normal `e2e run` command from the **suite root**. Plain `flowReporter()` (without `team` or `project`) uses the report's project ID and always saves locally under `.e2e-flow/bundles/` without uploading, even if upload settings or a Team connection file exist. Copy the printed `npm run review -- --bundle …` command into a terminal in the built **dashboard directory**. The bundle contains `run.json` and SHA-256-named PNGs when available. A passing check may have no image.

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
  reporters: ['list', flowReporter({ observations: true })],
})
```

Use an exact HTTPS or loopback HTTP origin including the port, without a path. The adapter samples successful actions such as opens, clicks, and selections. Images belong to a standalone attempt, not a particular assertion or a guaranteed settled screen. Shared serial sessions aren't attributed to individual tests. Disable the wrapper to stop local capture. A screenshot assertion's mask doesn't cover these images. Secure-field masking doesn't hide regular text or echoed values.

## Send results to a private team workspace

Update the dashboard before switching reporters. Older strict validators reject the new fields. Runs missing the browser or viewport are review-only. You can't compare them, approve them as baselines, or use them to verify a fix.

The reporter preserves `test.fail` verdicts and marks expected failures without copying the reason. If an expected failure counts as a pass, it neither files a team issue nor verifies a fix. An unexpected pass keeps the runner's failed verdict. The original e2e report can still contain the reason.

The reporter hashes the actor and hook phase together instead of storing the actor name. It omits the hash for automatically numbered guest sessions such as `launch-1`. Team issues don't match steps across runs when the hash is absent, including steps from older bundles.

### Guided Team delivery (`0.1.0-rc.3.source.1` with `team`)

From the installed **dashboard directory** (`npm ci`), preview first and then re-run with `--apply` (include `--key "/absolute/existing.pem"` in both preview and apply if reusing an existing owner-only Ed25519 key outside the suite, repository, and dashboard):

```sh
npm run connect -- --suite "/absolute/path/to/web-project" --team https://flow.example.invalid:9443/p/alpha --browser chromium --viewport 900x600
npm run connect -- --suite "/absolute/path/to/web-project" --team https://flow.example.invalid:9443/p/alpha --browser chromium --viewport 900x600 --apply
```

`connect --apply` packs and verifies `0.1.0-rc.3.source.1`, installs `file:vendor/` with `--ignore-scripts` (a later `npm ci` does not inherit `--ignore-scripts` unless passed), prepares an owner-only Ed25519 key under `$HOME/.config/e2e-flow/runners/` after installation (or verifies `--key`), and writes the private nonsecret `.e2e-flow/team-connection.json` (`0600`) without touching `.env.local`, tests, or `e2e.config.ts`. Transfer only the printed `public.spki` file to your Team operator to register on the Team server from a server-side path using the printed runner ID (for example `npm run team:admin -- runner alpha suite-12345678 < /absolute/server/path/to/public.spki`).

Add the printed snippet manually to `e2e.config.ts` (preserving existing reporters or `'list'`):

```ts
flowReporter({
  team: 'https://flow.example.invalid:9443/p/alpha',
  browser: 'chromium',
  viewport: { width: 900, height: 600 },
})
```

Specifying `team` opts into an automatic signed Team delivery attempt even without `project` (unless `sync: false` is set); do not specify both `team` and `project`. Run your ordinary suite command thereafter (set `NODE_EXTRA_CA_CERTS` before starting Node if using a private CA). Delivery is attempted, not guaranteed, and never changes the suite's native exit code. Each guided run writes `.e2e-flow/bundles/gt-<uuid>/` with `run.json`, PNGs, and a manifest-bound `delivery-binding.json`. Before any network call on first upload or retry, guided mode verifies the `gt-` run ID, `run.json` SHA-256, `delivery-binding.json`, `.e2e-flow/team-connection.json`, and key fingerprint, and rejects conflicting Team variables (`E2E_FLOW_PROJECT`, `E2E_FLOW_URL`, `E2E_FLOW_TRUSTED_HOST`, `E2E_FLOW_UPLOAD_PRIVATE_KEY_FILE`) or disallowed variables (`E2E_FLOW_UPLOAD_TOKEN`, `E2E_FLOW_UPLOAD_PUBLIC_KEY`, `VERCEL`, `VERCEL_URL`, `VERCEL_AUTOMATION_BYPASS_SECRET`, `E2E_FLOW_PROTECTED`, `BLOB_STORE_ID`, `BLOB_READ_WRITE_TOKEN`) in the environment or `.env.local`. Guided runs never fall back to manual upload on missing or mismatched bindings. An absent or stale `delivery.json` is not confirmation, including on a receipt storage error (the reporter surfaces a separate storage error without altering the test exit code, and `retry` exits `1`). Retry an original guided bundle upload-only from the **suite root** with `npx --no-install e2e-flow retry RUN_ID`. Earlier plain-UUID manual or imported bundles in the same suite continue to work with legacy retry.

### Manual and CI Team delivery (`project` + environment variables)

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

**If you have a bundle**, restore its entire directory under `.e2e-flow/bundles/` (including `delivery-binding.json` for guided `gt-` runs), fix the connection or upload configuration, then use its printed directory name in place of `RUN_ID`:

```sh
./node_modules/.bin/e2e-flow retry RUN_ID
```

The retry reuses the run ID and only sends PNGs the team project still needs. Exit `1` means upload failure, pending Board work, or a receipt storage error. Keep the original bundle. Don't edit `run.json` or import the report again.

**If you only have a saved report**, restore the trusted, completed e2e 0.26.1 `report-1` document and its sibling `results/` directory. From the original project root, run:

```sh
./node_modules/.bin/e2e-flow import .e2e/report.json --project alpha --browser chromium --viewport 900x600
```

Each import creates a new local bundle with the original `sourceRunId`. Add `--sync` for immediate delivery. Exit `0` confirms the requested operation, even for a failing test. Keep the original execution's CI labels or unset them for import. The exported `importReport(path, options)` API returns a promise of `{ dir, run }` and never uploads.

The reporter converts selected web results, including retries and serial members. Missing, unsafe, incomplete, oversized (over 4,000,000 bytes), or mismatched native PNGs can leave gaps. Review warnings. No import can reconstruct uncaptured images or rely on today's project snapshot for a historical pass. No video or trace files are imported. For optional `checkpoint` data, restore `.e2e-flow/probes/`. Add `--observations` only with consent and the original `.e2e-flow/observations/` from `observeWeb`. These images belong to individual attempts, never inferred steps or shared serial sessions.
