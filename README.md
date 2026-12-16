# e2e flow

Explore recorded user flows and compare screenshots, brand tokens, motion, and test assertions against an approved run for web suites using `e2e@0.26.1` and `@e2e-dev/web@0.17.2` on Node.js `24.8.0` or later in the `24.x` line (`>=24.8.0 <25`).

## Connect an existing suite to a private Team project

For an existing private Team project and a compatible separate ESM npm suite (`"type": "module"`, `e2e@0.26.1`, `@e2e-dev/web@0.17.2`), run `npm ci` once in the **dashboard directory**, then preview the guided setup using the suite's actual browser, viewport, and canonical trusted HTTPS project URL:

```sh
npm run connect -- --suite "/absolute/path/to/suite" --team https://flow.example.invalid:9443/p/alpha --browser chromium --viewport 900x600
```

Preview makes no writes and does not evaluate suite config. After reviewing the planned paths, dependency/lockfile changes, and evidence disclosure, re-run the exact same command with `--apply`:

```sh
npm run connect -- --suite "/absolute/path/to/suite" --team https://flow.example.invalid:9443/p/alpha --browser chromium --viewport 900x600 --apply
```

Follow the [canonical guided adoption procedure](docs/adoption.md#connect-a-suite-to-a-private-team-project) to finish setup: transfer only the generated public SPKI file to your Team operator to register on the Team server from a server-side path via `npm run team:admin`, paste the printed `flowReporter({ team, browser, viewport })` snippet into `e2e.config.ts` (preserving existing reporters or `'list'`), and run your suite's ordinary test command thereafter. `team` opts into an automatic Team delivery attempt even without `project` (unless `sync: false` is set). Delivery is attempted, not guaranteed, and native test exits are unaffected; check `delivery.json` (an absent or stale receipt is not confirmation, including on a receipt storage error) and run manual upload-only retry from the suite root with `npx --no-install e2e-flow retry RUN_ID` if needed.

For Team server setup, manual `project` + environment variables, and CI jobs, see the [Team operator guide](docs/team.md) and [CI example](examples/team-ci/README.md).

## Other ways to explore or run locally

- **Static Kestrel guest map:** Open [https://e2e-flow.vercel.app/](https://e2e-flow.vercel.app/) to browse the read-only synthetic **Kestrel** 108-screen guest map (`kestrel-248` compared against approved baseline `kestrel-247`) across **Map**, **Runs**, and **Issues**. No sign-in or uploads. The [static guest build](#build-the-public-walkthrough) has no API, live Board, Factory sync, or private team data.
- **Review a saved web report locally:** Open a trusted, completed `e2e@0.26.1` `report-1` JSON file without editing tests or installing a reporter. See [Open a saved run](docs/adoption.md#open-a-saved-run).
- **Save local bundles only:** Append plain `flowReporter()` (without `team` or `project`) to `e2e.config.ts` to keep every run local under `.e2e-flow/bundles/` without uploading. See [Save a local bundle on every run](docs/adoption.md#save-a-local-bundle-on-every-run).
- **Local single-user dashboard:** [Run locally](#run-locally) on loopback (`http://127.0.0.1:5173`) to sync your own tests, approve baselines, and track bugs on your local Board, or try the [optional Paper Shop pilot](#optional-paper-shop-pilot).

## Run locally

Use Node.js `24.8.0` or later in the `24.x` line (`>=24.8.0 <25`) and npm. Run the commands below from the **dashboard directory** (your `e2e-flow` checkout or extracted directory). The dashboard, API, and Board run locally on loopback; you don't need a Vercel project, a paid plan, or a login. Keep Team (`E2E_FLOW_TEAM_*`), signing (`E2E_FLOW_UPLOAD_PUBLIC_KEY`, `E2E_FLOW_UPLOAD_PRIVATE_KEY_FILE`), `E2E_FLOW_PROJECT`, and hosted/Vercel (`VERCEL*`, `BLOB_*`, `E2E_FLOW_PROTECTED`) variables unset for single-user local mode.

**For your own local uploads or the optional pilot**, create a private, untracked `.env.local` in the dashboard directory before starting the server. This command generates a local token without printing it and won't overwrite an existing file:

```sh
node -e "require('node:fs').writeFileSync('.env.local', 'E2E_FLOW_UPLOAD_TOKEN=' + require('node:crypto').randomBytes(32).toString('hex') + '\n', { mode: 0o600, flag: 'wx' })"
```

If `.env.local` already exists, set `E2E_FLOW_UPLOAD_TOKEN` to a secret generated from at least 32 random bytes. Both the local server and runner read `.env.local` from their own working directory; shell variables take precedence. Restart the server if you change the token. Never prefix a secret with `NEXT_PUBLIC_`, and never commit `.env.local`. Skip the token if you only want to browse existing local history.

**Start the full app** in the first terminal (from the **dashboard directory**):

```sh
npm ci
npm run dev
```

Open the URL printed by the launcher, normally [http://127.0.0.1:5173](http://127.0.0.1:5173). Next.js serves the dashboard and API on loopback. The token protects uploads only, not local viewing or editing. Don't expose the server through a tunnel or reverse proxy.

An empty dashboard is expected on first launch. Leave it running and [connect your own tests](#instrument-your-tests), [restore an export](#move-run-history), or try the [optional Paper Shop pilot](#optional-paper-shop-pilot).

For a local production build, stop the development server, run `npm run build`, then run `npm start`. Use the project's launchers, not `next dev` or `next start`: local history requires the launcher's loopback checks. To use another port, run `npm run dev -- --port 5174` or `npm start -- --port 5174` and change the runner URL to match.

The server stores run history in `.e2e-flow/store` and local Board tasks in `.e2e-flow/board` under the dashboard directory. Set `E2E_FLOW_STORE_DIR` or `E2E_FLOW_BOARD_DIR` before launch to use a different directory.

## Optional: Paper Shop pilot

Use this optional synthetic pilot only to test local loopback sync, baseline comparison, and local Board filing without connecting your own suite.

Leave the local server from [Run locally](#run-locally) running. Open a second terminal in the **same dashboard directory** so it reads the same `.env.local` upload token. Before running, keep `E2E_FLOW_PROJECT` unset (run `unset E2E_FLOW_PROJECT` if set) and ensure no Team or hosted/Vercel settings (`E2E_FLOW_TEAM_*`, `E2E_FLOW_UPLOAD_PRIVATE_KEY_FILE`, `E2E_FLOW_UPLOAD_PUBLIC_KEY`, `E2E_FLOW_TRUSTED_HOST`, `VERCEL*`, `BLOB_*`, `E2E_FLOW_PROTECTED`) are set in the shell or `.env.local`. Point `E2E_FLOW_URL` at the loopback URL printed by the launcher (change the port if needed). **Never use `https://e2e-flow.vercel.app/` for `E2E_FLOW_URL`.**

```sh
npx --no-install e2e-web install chromium
export E2E_FLOW_URL=http://127.0.0.1:5173
npm run pilot
```

The pilot serves a synthetic shop on loopback and executes two runs back to back. All three tests pass in the first run. The pilot then changes the receipt and total: the screenshot and text assertions **should fail** while the cart test still passes. **Verify both uploads:** `npm run pilot` checks only the runner exit codes (`0` then `1`), not delivery. Confirm the terminal prints two `e2e-flow: uploaded` messages before opening the dashboard. If either run prints `e2e-flow: sync failed` or `Board bugs pending`, check your URL, token, and unset variables, then run `npm run retry -- RUN_ID` from the dashboard directory.

1. Open **Runs**. Both runs appear automatically. Select the passing run, review it, then choose **Approve as baseline** and **Confirm approval**.
2. Select the failed run and open **Map**. On desktop, use **Next bug** and **Previous bug** to inspect the screenshot mismatch and the two steps reporting the same receipt total error. The test expected `$24.00` and saw `$42.00`.
3. At **Receipt total → Confirm**, choose **Compare** to see where the receipt changed. Close the viewer and inspect **Motion** under **More evidence** to compare the approved 220 ms ease-out animation with the current 650 ms ease-in animation.
4. Open **Board**. Look for two unassigned bugs in **To do**, one for the screenshot assertion and one for the total. Choose **Open evidence** to see the corresponding failure in **Issues**. Map counts failed steps, not separate defects.

## Team operator guide

For a shared private deployment on one Linux host, follow the separate [Team operator guide](docs/team.md) and [CI example](examples/team-ci/README.md). Team mode is a release candidate that runs a dedicated HTTPS launcher (`npm run team:start`) with workspace v2, TLS, individual sign-in, project roles, and project-scoped Ed25519 runner keys, separate from the local loopback launcher (`npm run dev` / `npm start`) and bearer upload token above. Never expose the local launcher, full backend, or private results on the public guest domain.

## Follow incoming runs

The public walkthrough shows a fixed sample. Team mode checks membership before serving project data. In single-user mode, Next.js checks local access before rendering history into the page. The local dashboard checks for updates every 10 seconds while the tab is visible. It pauses those checks in hidden tabs and checks again when you return. You don't need to reload the page.

**Map** and **Runs** follow the latest run by start time. If you select a run, screen, or step, the dashboard keeps your selection when a newer run arrives. Choose **New run available** to switch when you're ready. Uploads never change the approved baseline.

## Instrument your tests

**Upgrade the server first.** The manifest version is still `1`, but older servers reject the new optional fields. Deploy the updated dashboard and API before updating reporters. Existing reports remain readable, but they can't supply step relationships or images they never recorded.

### Review existing web tests

For ongoing local review in an ESM suite using `e2e@0.26.1` and `@e2e-dev/web@0.17.2`, [install the reporter tarball](docs/adoption.md#save-a-local-bundle-on-every-run) (or see [extension/PACKAGE.md](extension/PACKAGE.md)) in your **test project** and import `flowReporter` from `e2e-flow-reporter`. Append `flowReporter()` to your existing `reporters` in `e2e.config.ts`, preserving any reporters you already configure; if you used the default console output, set `reporters: ['list', flowReporter()]`. Keep your command, tests, retries, and web engine. Run your suite as usual from the **test project**, then run the printed `npm run review -- --bundle …` command from the built **dashboard directory**. Calling `flowReporter()` without `team` or `project` always saves locally under `.e2e-flow/bundles/` and never uploads, even if upload settings exist.

For each attempt, **Runs** keeps the recorded step order, parent relationships, step kinds, and API names when available. You can distinguish actions from assertions and inspect nested `test.step` groups. The runner decides which checks passed or failed. A missing image doesn't change the result.

Use a stable project and the actual browser and viewport of one target per run. For a [saved report](docs/team.md#recover-without-rerunning-tests), pass the original `--browser` and `--viewport` on import. In team mode, a run missing either value is review-only. You can't compare it, approve it as a baseline, or use it to verify a fix.

Specifying `team` in `flowReporter({ team, browser, viewport })` opts into guided Team delivery even without `project` (unless you set `sync: false`); see [Connect a suite to a private Team project](docs/adoption.md#connect-a-suite-to-a-private-team-project). Specifying an explicit `project` in `flowReporter({ project, browser, viewport })` enables delivery by default unless you set `sync: false`. For single-user loopback sync, leave `E2E_FLOW_PROJECT` and Team/signing/hosted settings unset, set `E2E_FLOW_URL` in the runner to `http://127.0.0.1:5173`, and use the same `E2E_FLOW_UPLOAD_TOKEN` as the local server. If your tests live in another directory, set both values in that directory's environment or its own private, untracked `.env.local`. Don't include a path, query, credentials, or fragment in the URL. For manual or CI team sync, use [project-scoped signing keys](docs/team.md#register-a-runner) and the private HTTPS origin instead.

Set `sync: false` with `team` or an explicit `project` to save bundles under `.e2e-flow/bundles/` without uploading. The pilot sets `sync` from `PILOT_SYNC`.

### Add optional action images

Action images are off by default. Enable them only for synthetic tests on trusted pages. The web adapter uses e2e's secure-field masking, but visible text, echoed values, and other page content can still appear. Hide sensitive content before capture. The adapter doesn't upload video.

In `e2e.config.ts`, wrap the web engine and enable `observations` on the reporter. `allowedOrigins` must list the exact HTTPS or loopback HTTP origins of the app under test and its frames, not the dashboard. This example assumes the reporter package is installed and the app is already running:

```ts
import { defineConfig } from 'e2e'
import { web } from '@e2e-dev/web'
import { flowReporter, observeWeb } from 'e2e-flow-reporter'

const origin = 'http://127.0.0.1:3000'
const viewport = { width: 900, height: 600 }

export default defineConfig({
  targets: [{
    name: 'chromium',
    app: { url: origin },
    engine: observeWeb(web({ viewport }), { enabled: true, allowedOrigins: [origin] }),
  }],
  reporters: ['list', flowReporter({ observations: true })],
})
```

`enabled` controls local capture. `observations` includes the images in the bundle. Turning off only the reporter option doesn't stop local capture. This example keeps the bundle on disk. Follow the printed local review command. For [signed delivery](docs/team.md#connect-an-existing-suite), add `observations: true` to the explicit project configuration instead.

In **Runs**, the attempt gallery shows images after supported actions such as opening a page or clicking a button. These images don't identify an exact step or prove the destination finished loading. The reporter requires matching run and attempt IDs and excludes shared serial sessions. See [web observations](extension/observations.md) for supported actions, origin checks, and limits.

### Capture a named checkpoint

Use a checkpoint when you need evidence at a particular step, a shared screen on **Map**, or brand and motion comparisons. Wait for the state you want, then call `await checkpoint({ app, browser }, 'Confirm')`. To validate that state, pass a `verify` callback in the checkpoint options. See the [checkout test](examples/checkout.e2e.ts) and [runner configuration](examples/e2e.config.ts).

Enable `observeMotion` in the web engine's `initScripts` for motion. The default selector `[data-flow]` samples computed foreground and background colors, fonts, and image references. Pass a CSS selector as the third argument to change the sample. The probe samples up to 64 elements and 128 browser animation or transition events per interval. It doesn't inspect canvas or video internals.

## Troubleshoot missing runs

For team runs, check [CI delivery status and recovery](docs/team.md#recover-without-rerunning-tests). The commands below use the single-user source checkout.

The uploader verifies SHA-256 hashes, sends each PNG, then publishes the run manifest. Only published runs appear in the dashboard.

- **Saved but not uploaded:** Check `E2E_FLOW_URL` in the runner terminal. Without a destination, the pilot saves local bundles only. If you see `e2e-flow: sync failed`, check the server URL, connection, and matching upload tokens. After correcting the settings, run `npm run retry -- RUN_ID` from the same directory. Replace `RUN_ID` with the directory name under `.e2e-flow/bundles/`. Look for `Uploaded` followed by the ID.
- **Run uploaded. Board bugs pending:** The run is available for review. Check Board access, then run `npm run retry -- RUN_ID` with the original bundle and destination. Retrying won't duplicate automatic bugs or reset assignments or status. Starting the pilot again creates a new run instead.
- **Upload exceeds the size limit:** Each PNG and JSON manifest must fit within 4,000,000 bytes. Reduce the viewport or amount of evidence and record a new run. Don't edit an existing bundle.
- **Uploaded but not visible:** Compare the runner URL with the dashboard origin. In **Runs**, check the run selector: an older run won't replace a newer one. For local history, check which `E2E_FLOW_STORE_DIR` the server uses.
- **Run history unavailable:** The dashboard keeps the last known runs, if any, and retries automatically. Check that you used the loopback launcher locally. For a private Vercel deployment, check your team sign-in and the project's private Blob access. Don't disable deployment protection to troubleshoot.

## Read the journey map

The dashboard opens on **Map** with the latest run. Choose a project and run, then filter by flow. In the pilot, select the **Review cart** title to inspect visits from different flows, including the return after **Edit quantity → Save changes**. Select a thumbnail instead to open the original screenshot.

On a phone, follow the focused path one screen at a time. Choose **Journey map**, then **View all paths** for the overview.

Failure review includes assertions with no screen of their own. **Step details** opens the exact step in **Runs**. Expand **Runner details** for the original error text or expand a group of runner steps in **Journey** to inspect individual actions. **Back to map** returns to the selected visit when one exists.

To join observations of the same screen, assign a stable `screenId` at each checkpoint. Supply the incoming `action` on the destination after the real interaction:

```ts
await checkpoint({ app, browser }, 'Catalog', { screenId: 'catalog' })
await screen.getByRole('button', { name: 'Add to cart' }).click()
await checkpoint({ app, browser }, 'Review cart', {
  screenId: 'cart',
  action: 'Add to cart',
})
```

Use lowercase identifiers such as `edit-quantity`, not URLs or user data. Keep action labels short and generic. The map joins only explicit IDs within the selected run. Each capture retains its own flow, attempt and step. Directed links follow successive tagged checkpoints in one attempt; an untagged checkpoint breaks the chain. Distinct action labels stay separate. Attempts without screen IDs appear in independent lanes. Counts include the selected run and other runs with the same project, browser and viewport, once per observed screen or transition per run. The map shows recorded paths, not a crawl of every possible route.

## Review evidence

A passing `toHaveScreenshot` can leave only the test project's reference PNG. If you approve that run, the reference can supply the approved side of a comparison, never **Current**. The matcher can allow differences, so a pass doesn't establish pixel equality. For older passing matcher images without a recorded source, the dashboard marks the source unverified. Use a checkpoint for an independent image of the step.

Click a screenshot thumbnail in **Map**, **Runs** or **Issues** to open the full-window viewer. Click a title instead to inspect the screen or issue. Check the flow, step and failure details for the selected image. Use the nearby thumbnails or arrow keys to switch images. When a comparison is available, switch between **Approved** and **Current**. Press `+` or `-` to zoom, `1` for actual size and `0` to fit. Drag a zoomed image to pan. Press Escape or choose **Close screenshot** to return to your selection.

**Issues** lists failed steps first, followed by steps that only changed. A step that both failed and changed appears once. Choose **All runs** to search across runs, or narrow the list by flow, evidence, or search text. Filtering by **Motion** opens the motion timeline unless a direct link specifies another view. On a desktop, details open alongside the list. On a phone, choose **Back to issues** to return to the filtered list. **Open in Runs** takes you to the recorded step.

1. In **Runs**, choose a run, flow and step. Without a baseline, the viewer shows observations only. Missing screenshots and incompatible dimensions are not passing comparisons.
2. Check the whole reference run. Choose **Approve as baseline** and confirm. Team mode requires a reviewer and keeps references separate by project, browser, and viewport. Uploading a newer run doesn't replace the reference.
3. Choose a different run. **Highlight diff** marks changed RGBA pixels in pink. The viewer compares decoded images of equal dimensions without a tolerance. Browser, font and viewport differences can change rendering even when application code hasn't changed.

Comparison uses project, browser and viewport, then flow ID, attempt number, step name and checkpoint name. Repeated names match by occurrence. A different screenshot hash flags a different capture, even if the decoded pixels match. Motion bars show start and delay on the browser timeline. Duration, delay, easing and added or removed animations flag changes; start times can vary between runs. Brand values follow DOM observation order. Missing instrumentation can't be reconstructed from an old run.

## Track failures on Board

In [team mode](docs/team.md#review-and-verify-a-failure), repeated matching failures can add occurrences to the same issue. Assign the work, inspect a later matching pass, and explicitly verify the fix. The project Board is part of the workspace; no external Board or Factory service is required.

When you upload a new failed web run, the server creates one unassigned bug per distinct failure on your local Board or, for the private hosted app, in `work/factory-hackathon`. A change on a passing step doesn't create a bug. A later run can file the same failure again. Automatic cards use a safe title and a link to the recorded step when available. They don't copy raw logs, screenshots, or customer values, and they don't opt into Factory sync. A link doesn't grant dashboard access.

When a `test.step` group propagates a nested assertion's failure, both entries stay in the journey. With the recorded parent link, only the assertion gets a bug. A group with its own independent error can still file a bug, as can separate assertions with identical messages. For a failed checkpoint with a nested assertion, the bug links to the captured checkpoint.

Check **Board** before adding another bug. To report a change manually, choose **Draft bug** from a failure or step. Review the text and link, then choose **Create card** to post it. Opening the draft doesn't post anything. Use the return link above the Board to resume your inspection. See the [Board guide](docs/board.md) for assignment, privacy, and retry instructions.

Local cards stay on your computer. The hosted Board and Factory instructions in the Board guide apply only to private deployments. Check the Board audience before uploading to one. The project selector changes which run you inspect, not who can read the data. Use opaque run IDs because evidence links contain them.

## Move run history

For a team installation, [back up the stopped workspace](docs/team.md#back-up-and-restore). The single-user export below isn't a backup of accounts, access, or Board state.

Choose **Export** from Map, Runs, or Issues. On narrow screens, open **Run actions** first. The downloaded `e2e-flow.zip` contains `runs/`, referenced `assets/`, and the optional `baseline.json`. Board cards aren't part of run history.

Extract a trusted export into a **new empty directory** outside your checkout and start the dashboard with `E2E_FLOW_STORE_DIR=/absolute/path/to/that/directory npm run dev`. Select **Runs** to verify that the saved runs and approved reference are present. Restoring the files doesn't post bugs or modify hosted storage.

## Build the public walkthrough

The repository's `vercel.json` configures the public site ([https://e2e-flow.vercel.app/](https://e2e-flow.vercel.app/)) to serve a static Next.js export of the reviewed synthetic **Kestrel** 108-screen guest map (`kestrel-248` compared against approved baseline `kestrel-247`; 2 runs and 118 PNGs). No additional Vercel project, visitor accounts, or paid upgrade is required. To build the same static guest site locally, run these commands from the **dashboard repository root** with Node.js `24.8.0` or later in the `24.x` line:

```sh
npm ci
npm run build:demo
```

`npm run build:demo` verifies the Kestrel fixture (`demo/verify-fixture.mjs`), strips project secrets and service settings from the build environment, checks that no server markers or unexpected files enter the output, and writes the static export to `demo/out/`. Publish only `demo/out/` after a successful build. It contains only the reviewed synthetic Kestrel history and images, with no sign-in, API, uploads, live Board, Factory sync, or private team data. Don't include credentials, private screenshots, or real run bundles. To work with your own data, follow **Run locally & source** or **Team setup guide** on the landing page (or [Run locally](#run-locally) / [docs/team.md](docs/team.md)).

**Never deploy the full app to a public domain.** `npm run build` builds the full dashboard and API, not the static guest site. Don't route public requests to a private server or roll a public domain back to a private build. Before opening access, verify that every public domain serves only the sample and that prior team deployments remain protected.

## Host privately on Vercel

**Legacy private deployments only.** Skip this section for the public walkthrough, local use, and the [self-hosted team workspace](docs/team.md). The hosted adapter and the Vercel instructions in the [server guide](server/README.md) require a separate private deployment. Never apply them to the public demo project. Shared credentials don't expire automatically. Before expanding access, rotate the secrets, require sign-in, enforce workspace and project permissions on the server for all data, API requests, and Board operations, and give each project's runner a separate identity.

1. Use an isolated private project without automatic deployments. **Before the first deployment**, enable Vercel Authentication for **All Deployments**, including production and custom domains. If you can't verify that protection, stop. This prototype has no separate app sign-in.
2. Connect a private Blob store to the intended environments. Grant the Vercel project read and write access through OIDC and set `BLOB_STORE_ID` to that store's ID. The Blob SDK uses the project's OIDC token with this ID. If you use `BLOB_READ_WRITE_TOKEN` instead, keep it server-side. Confirm the project identity also has Board access for the channel above. Never send either service's credentials to the browser.
3. Set `E2E_FLOW_PROTECTED=1` only after verifying the protection settings. This flag is a deployment guard, not authentication. Anyone admitted by the deployment boundary can inspect runs, change baselines and edit Board tasks.
4. In the isolated private deployment only, use a separate configuration instead of the repository's public `vercel.json`. Use the Next.js preset, `npm run build`, the default output directory and Node.js 24.x (at least 24.8.0). The dashboard uses the App Router in `app/` and Node.js API routes in `pages/api/`. The initial page can contain private run data. Don't use a static export or a shared cache for page or API responses. Verify that anonymous requests can't read the page, its React Server Component payload, or the API on any domain.
5. Configure [signed uploads](server/README.md#signed-uploads) from trusted CI. Keep the signing key and `VERCEL_AUTOMATION_BYPASS_SECRET` on the trusted runner, never in fork jobs, test output, links or client code. Don't disable deployment protection for the runner.

Screenshots can expose typed text, personal data, access tokens and third-party content. Use synthetic accounts and mask sensitive elements before capture. Review test names, failure messages and exported data as private evidence. Never commit run bundles or credentials.

## Development

- `npm run typecheck` generates Next.js route types and checks TypeScript.
- `npm run test:sync` checks run storage and HTTP behavior.
- `npm run test:board` checks the Board adapter.
- `npm run test:dashboard` checks graph identity, history counts, navigation, baseline matching and missing evidence.
- `npm run test:extension` checks the reporter and upload behavior.
- `npm run build` builds the dashboard and API routes. Run it before the browser tests.
- `node server/verify-next.mjs` checks the production build locally, including loopback access, signed uploads and all five API routes.
- `npx playwright install chromium` prepares the browser for `npm run test:journey -- PASSING_PILOT_ID FAILING_PILOT_ID`. Substitute the two bundle directory names printed by the pilot. This test uses temporary local storage and two browser contexts.

MIT licensed. See [LICENSE](LICENSE).
