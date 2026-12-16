# Adopt e2e flow in an existing web suite

Use Node.js `24.8.0` or later in the `24.x` line (`>=24.8.0 <25`), npm, `e2e@0.26.1`, and `@e2e-dev/web@0.17.2`.

## Connect a suite to a private Team project

This is the canonical setup procedure for connecting an existing trusted standalone ESM npm suite (`"type": "module"`, separate from the dashboard checkout) to an existing private Team project. Guided setup supports standalone npm suites only and refuses suites whose `package.json` or any ancestor `package.json` declares `workspaces`, avoiding unpreviewed workspace manifest or lockfile changes (isolate the suite outside the workspace or install manually instead). Run `npm ci` once in the **dashboard directory** first (`npm run build` is not needed for `connect` or packing, only for `npm run review` or serving).

1. **Preview from the dashboard directory (default, no writes):** Pass the suite's absolute path, canonical trusted HTTPS `/p/<slug>` Team project URL, and actual target browser and viewport (`WIDTHxHEIGHT`). Canonical URLs require lowercase hostnames, HTTPS, and `/p/<slug>` with no credentials, query, fragment, trailing slash, default `:443` port, trailing DNS dots, or hosted/demo Vercel origins. If you already have a dedicated owner-only Ed25519 private key outside the suite, repository, and dashboard, include `--key "/absolute/existing.pem"` in both the preview and `--apply` commands.

   ```sh
   npm run connect -- --suite "/absolute/path/to/web-project" --team https://flow.example.invalid:9443/p/alpha --browser chromium --viewport 900x600
   ```

   Preview writes nothing and does not evaluate `e2e.config.ts`. Review the disclosed paths, dependency/lockfile changes, and evidence types:
   - **Ordinary evidence:** test/flow/step labels, status, durations, source locations, error messages, run/CI metadata, named `checkpoint()` data (if tests call it), and native e2e screenshots (an existing project reference PNG may also be uploaded when a passing screenshot matcher has no attached actual image). Video files, trace files, private key files, and `.env.local` files are not collected as evidence, but the reporter does not redact sensitive values embedded in test output, errors, or screenshots (use synthetic data and mask sensitive content before capture).
   - **Optional action observations (`observeWeb`):** OFF by default and not enabled by `connect`.

2. **Apply after reviewing the preview:** Re-run the exact same command with `--apply` (keeping the same `--key "/absolute/existing.pem"` argument if you included it in preview):

   ```sh
   npm run connect -- --suite "/absolute/path/to/web-project" --team https://flow.example.invalid:9443/p/alpha --browser chromium --viewport 900x600 --apply
   ```

   `--apply` performs these verified steps without clobbering existing differing artifacts or settings (re-running the exact same command resumes safely and idempotently):
   - Stages a fresh source pack (`e2e-flow-reporter-0.1.0-rc.3.source.1.tgz` and `.sha256`) using `extension/pack.mjs`, verifies that the printed SHA-256 matches both the staged tarball bytes and the `.sha256` sidecar, copies both into `<suite>/vendor/`, and re-verifies before installation.
   - Installs the relative `file:vendor/e2e-flow-reporter-0.1.0-rc.3.source.1.tgz` devDependency with `npm install --save-dev --ignore-scripts`, updating `package.json` and `package-lock.json` so a later clean `npm ci` resolves the retained tarball. Both pre-install/resume checks and post-install confirmation require the lockfile entry to match `file:vendor/e2e-flow-reporter-0.1.0-rc.3.source.1.tgz` and the exact `sha512-` integrity of the verified tarball bytes, refusing stale or mismatched lockfile records without clobbering them. Only this setup install passes `--ignore-scripts`; a subsequent `npm ci` does not inherit `--ignore-scripts` unless you pass it explicitly.
   - After installation, generates a dedicated owner-only Ed25519 private key (`0600`) and `public.spki` (`0600`) outside the suite, repository, and dashboard under `$HOME/.config/e2e-flow/runners/<project>-<hash>/` (or verifies your `--key` file and writes a `public.spki` copy there). Existing key storage directories under `$HOME/.config/e2e-flow/` must already be owner-only (`0700`) and are never silently chmodded; if `$HOME` overlaps the suite, repository, or dashboard, run with `HOME` outside those paths. Private key bytes are never printed or written into the suite. For a newly generated key, the printed registration runner ID (`suite-` plus 20 hex characters derived from the Ed25519 public key fingerprint) is assigned only after key generation on `--apply`, avoiding collisions across machines sharing a suite path.
   - Writes the private nonsecret connection file `<suite>/.e2e-flow/team-connection.json` (`0600`, recording the destination, target, external key path, public SPKI path, and key fingerprint). `.env.local`, test files, and `e2e.config.ts` are not modified automatically.

3. **One-time operator registration (skip if `--key` is already registered):** Transfer **only** the printed `public.spki` file to your Team operator (never the private key). On the **Team server**, the operator registers it using the fingerprint-derived runner ID printed by `connect` (shown below as `suite-0123456789abcdef0123`) and the server-side path to the copied `public.spki` file:

   ```sh
   npm run team:admin -- runner alpha suite-0123456789abcdef0123 < /absolute/server/path/to/public.spki
   ```

4. **One manual edit in `e2e.config.ts`:** Paste the printed import and reporter entry into your suite's `e2e.config.ts`, preserving any existing reporters (keep `'list'` if you previously relied on e2e's default console output, and add `'junit'` only if your suite already uses it):

   ```ts
   import { flowReporter } from 'e2e-flow-reporter'

   // Inside your existing defineConfig({ ... }), preserving any existing reporters:
   reporters: [
     'list',
     flowReporter({
       team: 'https://flow.example.invalid:9443/p/alpha',
       browser: 'chromium',
       viewport: { width: 900, height: 600 },
     }),
   ],
   ```

   Specifying `team` opts into automatic signed Team delivery even without `project` (unless you set `sync: false`). Do not specify both `team` and `project`.

5. **Run your ordinary suite command thereafter:** From the **test project root**, run your normal command (for example `npm run test:web` or `npx --no-install e2e run`). If your Team server uses a private CA, set `NODE_EXTRA_CA_CERTS` to its public PEM path before starting Node; never disable TLS verification.
   - Each guided run saves `.e2e-flow/bundles/gt-<uuid>/` locally first (`run.json`, verified PNGs, and `delivery-binding.json` binding the `gt-` run ID, `run.json` SHA-256 digest, project, origin, host, and Team URL) before attempting delivery.
   - Automatic delivery is attempted, not guaranteed. Your suite's native test exit code is unaffected by network outages, rejections, or receipt storage failures.
   - Check the printed `Run:` URL and `<bundle>/delivery.json` (`uploaded`, `pending`, or `failed` with `"mode": "team-guided"`). An absent or stale receipt is not confirmation, including whenever a receipt storage error occurs: if updating `delivery.json` fails, the reporter surfaces a separate receipt storage error (without changing the native test exit code) and `retry` exits `1`.
   - **Upload-only retry without rerunning tests:** Restore or keep the original bundle directory (including `run.json`, PNGs, and `delivery-binding.json`), fix connectivity or registration, and run from the **test project root**:

     ```sh
     npx --no-install e2e-flow retry RUN_ID
     ```

   - **Fail-closed destination binding:** Before any network call on first upload or retry, guided delivery verifies the `gt-` run ID, `run.json` digest, `delivery-binding.json`, `.e2e-flow/team-connection.json`, external key fingerprint, and rejects any conflicting Team variables (`E2E_FLOW_PROJECT`, `E2E_FLOW_URL`, `E2E_FLOW_TRUSTED_HOST`, `E2E_FLOW_UPLOAD_PRIVATE_KEY_FILE`) or disallowed variables (`E2E_FLOW_UPLOAD_TOKEN`, `E2E_FLOW_UPLOAD_PUBLIC_KEY`, `VERCEL`, `VERCEL_URL`, `VERCEL_AUTOMATION_BYPASS_SECRET`, `E2E_FLOW_PROTECTED`, `BLOB_STORE_ID`, `BLOB_READ_WRITE_TOKEN`) in the environment or `.env.local`. Guided runs never fall back to manual uploads on missing or mismatched bindings. Earlier plain-UUID manual or imported bundles in the same suite continue to work with legacy retry.

For manual `project` + environment variables and CI job scripts, see [Team setup](team.md#connect-an-existing-suite) and [Run the CI job](team.md#run-the-ci-job).

## Open a saved run

From the **dashboard directory** (your `e2e-flow` checkout or extracted directory), point to a trusted, completed `e2e@0.26.1` `report-1` JSON file from a web suite (`@e2e-dev/web@0.17.2`). You don't need a reporter, account, upload token, or running server. On a fresh dashboard checkout, run `npm ci` and `npm run build` once first.

```sh
npm run review -- "/absolute/path/to/web-project/.e2e/report.json"
```

Open the printed `http://127.0.0.1:…/#map?run=…` link on this computer. Review the recorded actions, assertions, failures, and retries. The command doesn't load your suite's config, replay tests, upload evidence, or file issues. It stages a temporary copy in a private scratch directory under `~/.cache/e2e-flow/` and starts the built dashboard on a free loopback port with an isolated temporary history and Board, ignoring `.env.local` and any persistent local store. Press **Ctrl+C** to stop it and delete that temporary review directory, including any edits; if terminated abruptly, inspect `~/.cache/e2e-flow/` and remove the leftover review directory manually. Keep the link private on a trusted machine. Don't tunnel it.

- **Missing or outdated report?** Use the actual `output` or `--output` directory, not necessarily `.e2e`. Check the printed start time. If e2e stopped before executing tests, the previous report may still be there. Choose a complete `report-1` JSON file with selected web tests, up to 64 MiB, without hard links or symlinks.
- **No image?** Keep the original `results/` beside `report.json`. A passing action need not have a screenshot. Failure images are best effort. Missing, damaged, unsafe, or oversized PNGs (over 4,000,000 bytes) can leave gaps. Saved review never substitutes today's snapshot for a missing historical image.

## Save a local bundle on every run

For local-only bundles without Team sync in a trusted ESM test project using `e2e@0.26.1` and `@e2e-dev/web@0.17.2`, you don't need a delivered release ZIP. You can pack the reporter directly from the current dashboard checkout into your suite's `vendor/` directory.

**Build vs packing dependencies:** In the **dashboard directory**, `npm run pack:reporter` requires only `npm ci` (it uses TypeScript `tsc` and `npm pack`, not `npm run build`). You still need `npm run build` once in the dashboard directory to open saved reports or bundles with `npm run review`. In your **test project**, installing the tarball resolves its runtime dependencies (`zod@4.6.7`, `ajv@8.20.0`, `ajv-formats@3.0.1`) alongside your existing `e2e@0.26.1` and `@e2e-dev/web@0.17.2` peers; no dashboard build, copied source, or `tsx` loader is needed in the suite.

**Pack from the current checkout (no delivered ZIP needed):** From the **dashboard directory**, pack directly to the quoted absolute path of your suite's `vendor` directory:

```sh
npm run pack:reporter -- "/absolute/path/to/web-project/vendor"
```

This writes `e2e-flow-reporter-0.1.0-rc.3.source.1.tgz` and `e2e-flow-reporter-0.1.0-rc.3.source.1.tgz.sha256` (manifest version `0.1.0-rc.3.source.1`) and prints the SHA-256 digest and tarball path. Compare the printed digest against `vendor/e2e-flow-reporter-0.1.0-rc.3.source.1.tgz.sha256`. Then, from your **test project root**, verify the sidecar and install (the `&&` chain stops installation if checksum verification fails):

```sh
(cd vendor && sha256sum -c e2e-flow-reporter-0.1.0-rc.3.source.1.tgz.sha256) &&
npm install --save-dev ./vendor/e2e-flow-reporter-0.1.0-rc.3.source.1.tgz &&
npm ls e2e @e2e-dev/web e2e-flow-reporter
```

**Or use a delivered `0.1.0-rc.3` release archive (local and manual/CI modes only):** If your operator delivered the `0.1.0-rc.3` reporter ZIP instead, extract it into `vendor/` under your **test project root**. The current source checkout produces `0.1.0-rc.3.source.1` and cannot regenerate or substitute for the delivered `0.1.0-rc.3` tarball or match its digest; the older delivered `0.1.0-rc.3` package does not support guided `team:` mode. Compare the tarball SHA-256 against the delivered `0.1.0-rc.3` digest (`95b3ec392b5bccba2cd9cc0724f7c2ad554735130761c6fe95a7d8d7843ffdf3`) from your operator's trusted release record, then verify the `0.1.0-rc.3` sidecar and install from the **test project root**:

```sh
(cd vendor && sha256sum -c e2e-flow-reporter-0.1.0-rc.3.tgz.sha256) &&
npm install --save-dev ./vendor/e2e-flow-reporter-0.1.0-rc.3.tgz &&
npm ls e2e @e2e-dev/web e2e-flow-reporter
```

Keep the verified tarball with your lockfile (`file:vendor/`). In `e2e.config.ts`, append `flowReporter()` to your existing `reporters` array. Preserve any reporters you already configure (add `'junit'` only if your suite already uses it), and keep `'list'` if you previously used the default console output. Leave the tests, engine, and normal command alone.

```ts
import { flowReporter } from 'e2e-flow-reporter'

// Inside your existing defineConfig({ ... }), preserving any existing reporters:
reporters: ['list', flowReporter()],
```

Run your usual `e2e run` from the **test project root**. Copy the printed `npm run review -- --bundle '…'` command into a terminal in the built **dashboard directory**. This opens that exact bundle, even after a later run replaces `report.json`. Plain `flowReporter()` (without `team` or `project`) always saves locally under `.e2e-flow/bundles/` and never uploads, even if upload settings or a Team connection file exist. It takes the project label from the report and doesn't guess a browser or viewport.

## Optional: more images or private sharing

To capture extra action images without editing tests, import `observeWeb` alongside `flowReporter`. Wrap the existing engine in `observeWeb(web(webOptions), { enabled: true, allowedOrigins: [origin] })` and pass `observations: true` to `flowReporter` alongside your existing reporters. Keep the existing web options. Set `origin` to the exact trusted HTTPS or loopback HTTP origin, including any nondefault port. See the [complete config example](../extension/observations.md).

These observations follow supported actions such as opens and clicks. They belong to a standalone attempt, not an exact step or a guaranteed settled screen. `enabled` controls local capture; `observations` includes the images in the bundle. Disable the wrapper to stop local capture. Without `team` or `project`, bundles still stay local only. Use an optional [checkpoint](../extension/README.md#capture-a-checkpoint) for a precise screen link, brand, or motion.

To sync to a local loopback dashboard server, see [Instrument your tests](../README.md#instrument-your-tests). To configure manual environment-variable Team delivery or CI jobs instead of guided `connect`, see [Team setup](team.md#connect-an-existing-suite) and [extension/PACKAGE.md](../extension/PACKAGE.md#send-results-to-a-private-team-workspace). Supply the actual project, browser, and viewport for one target at a time. **Specifying `team` or `project` enables sync unless you set `sync: false`.** Preserve the original test exit code and retain the entire bundle for retry from the **test project root** after interrupted delivery.

Keep `.e2e/`, `.e2e-flow/`, `.env.local`, and keys private, untracked, and off web servers. Screenshot assertion masks don't apply to other captures. Secure-field masking doesn't hide ordinary text, reflected input, or sensitive labels. Use trusted synthetic data.
