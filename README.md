# e2e flow

Inspect browser journeys from `e2e@0.26.1` and `@e2e-dev/web@0.17.2`. Compare screenshots, motion, and brand observations with a run your team approves. Each new failed run files a private Board bug for each distinct failure, with a link back to the evidence.

**Private demo only.** The demo uses synthetic data and shared team access. Demo credentials don't expire automatically. Before allowing public access, replace the secrets, require sign-in, enforce workspace and project permissions on the server for all data, API requests and Board operations, and give each project's runner a separate identity.

## Run locally

Use Node.js 24.8.0 or later in the 24.x line and npm. Run the commands below from the checkout or extracted `e2e-flow/` directory. You don't need a Vercel account.

To try the pilot, create a private, untracked `.env.local` in this directory before starting the server. Set `E2E_FLOW_UPLOAD_TOKEN` to a secret generated from at least 32 random bytes. Both the server and runner read this file. Shell variables take precedence. Restart the server if you change the token. Never prefix a secret with `NEXT_PUBLIC_`. You can skip the token to browse existing local history.

```sh
npm ci
npm run dev
```

Open the URL printed by the launcher, normally [http://127.0.0.1:5173](http://127.0.0.1:5173). Next.js serves the dashboard and API on loopback. The token protects uploads, not local viewing or editing. Don't expose the server through a tunnel or reverse proxy.

For a local production build, stop the development server, run `npm run build`, then run `npm start`. Use the project's launchers, not `next dev` or `next start`: local history requires the launcher's loopback checks. To use another port, run `npm run dev -- --port 5174` or `npm start -- --port 5174` and change the runner URL to match.

The server stores run history in `.e2e-flow/store` and local Board tasks in `.e2e-flow/board`. Set `E2E_FLOW_STORE_DIR` or `E2E_FLOW_BOARD_DIR` before launch to use a different directory.

## Sync a run

Leave the server running. In a second terminal in the same directory, install Chromium for the web runner and point the pilot at your local server. The pilot creates two bugs on the local Board. Check the destination before running it: a hosted upload writes to the team's Board instead.

```sh
npx e2e-web install chromium
export E2E_FLOW_URL=http://127.0.0.1:5173
npm run pilot
```

The pilot serves a synthetic shop on loopback. All three tests pass in the first run. The pilot then changes the receipt and total: the screenshot and text assertions **should fail** while the cart test still passes. The pilot checks the runner exit codes, not delivery. Look for two `e2e-flow: uploaded` messages. If you see `Board bugs pending`, the run reached the dashboard but filing needs a retry.

1. Open **Runs**. Both runs appear automatically. Select the passing run, review it, then choose **Approve as baseline** and **Confirm approval**.
2. Select the failed run and open **Map**. Choose **Review 3 failed steps**. Use **Next failure** and **Previous failure** to inspect the screenshot mismatch and the two steps reporting the same receipt total error. The test expected `$24.00` and saw `$42.00`.
3. At **Receipt total → Confirm**, choose **Open diff** to see where the receipt changed. Close the viewer and choose **Motion** to compare the approved 220 ms ease-out animation with the current 650 ms ease-in animation.
4. Open **Board**. Look for two unassigned bugs in **To do**, one for the screenshot assertion and one for the total. Choose **Open evidence** to see the corresponding failure in **Issues**. Map counts failed steps, not separate defects.

## Follow incoming runs

On the first request, Next.js checks read access before rendering private run history into the page. The dashboard checks for updates every 10 seconds while the tab is visible. It pauses those checks in hidden tabs and checks again when you return. You don't need to reload the page.

**Map** and **Runs** follow the latest run by start time. If you select a run, screen, or step, the dashboard keeps your selection when a newer run arrives. Choose **New run available** to switch when you're ready. Uploads never change the approved baseline.

## Instrument your tests

Adapt [the runner configuration](examples/e2e.config.ts) and [the checkout test](examples/checkout.e2e.ts). Register `flowReporter` alongside existing reporters with a stable project, browser, and viewport. The pilot sets `sync` from `PILOT_SYNC`. For your own runs, omit `sync` to upload by default or set `sync: false` to save bundles only.

Enable `observeMotion` in the web engine's `initScripts`. Call `await checkpoint({ app, browser }, 'Confirm')` at the point of interest, after the relevant browser events. The default selector `[data-flow]` samples computed foreground and background colors, fonts and image references. Pass a CSS selector as the third argument to change the sample. The probe samples up to 64 elements and 128 browser animation or transition events per interval. It doesn't inspect canvas or video internals.

Set `E2E_FLOW_URL` in the runner to `http://127.0.0.1:5173` for local sync or your protected HTTPS origin for hosted sync. Don't include a path, query, credentials or fragment. Without an upload destination, use the saved bundles under `.e2e-flow/bundles/`.

## Troubleshoot missing runs

The uploader verifies SHA-256 hashes, sends each PNG, then publishes the run manifest. Only published runs appear in the dashboard.

- **Saved but not uploaded:** Check `E2E_FLOW_URL` in the runner terminal. Without a destination, the pilot saves local bundles only. If you see `e2e-flow: sync failed`, check the server URL, connection, and matching upload tokens. After correcting the settings, run `npm run retry -- RUN_ID` from the same directory. Replace `RUN_ID` with the directory name under `.e2e-flow/bundles/`. Look for `Uploaded` followed by the ID.
- **Run uploaded. Board bugs pending:** The run is available for review. Check Board access, then run `npm run retry -- RUN_ID` with the original bundle and destination. Retrying won't duplicate automatic bugs or reset assignments or status. Starting the pilot again creates a new run instead.
- **Upload exceeds the size limit:** Each PNG and JSON manifest must fit within 4,000,000 bytes. Reduce the viewport or amount of evidence and record a new run. Don't edit an existing bundle.
- **Uploaded but not visible:** Compare the runner URL with the dashboard origin. In **Runs**, check the run selector: an older run won't replace a newer one. For local history, check which `E2E_FLOW_STORE_DIR` the server uses.
- **Run history unavailable:** The dashboard keeps the last known runs, if any, and retries automatically. Check that you used the loopback launcher locally. On Vercel, check your team sign-in and the project's private Blob access. Don't disable deployment protection to troubleshoot.

## Read the journey map

The dashboard opens on **Map** with the latest run. Choose a project and run, then filter by flow. In the pilot, select the **Review cart** title to inspect visits from different flows, including the return after **Edit quantity → Save changes**. Select a thumbnail instead to open the original screenshot.

On a phone, follow the focused path one screen at a time. Choose **View all paths** for the graph and **Focus path** to return. On the graph, zoom or choose **Fit** to see the full journey.

Failure review includes assertions with no screen of their own. **View step** opens the exact step in **Runs**. Expand **Runner details** for the original error text or expand a group of runner steps in **Journey** to inspect individual actions. **Back to map** returns to the selected visit when one exists.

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

Click a screenshot thumbnail in **Map**, **Runs** or **Issues** to open the full-window viewer. Click a title instead to inspect the screen or issue. Check the flow, step and failure details for the selected image. Use the nearby thumbnails or arrow keys to switch images. When a comparison is available, switch between **Approved** and **Current**. Press `+` or `-` to zoom, `1` for actual size and `0` to fit. Drag a zoomed image to pan. Press Escape or choose **Close screenshot** to return to your selection.

**Issues** lists failed steps first, followed by steps that only changed. A step that both failed and changed appears once. Choose **All runs** to search across runs, or narrow the list by flow, evidence, or search text. Filtering by **Motion** opens the motion timeline unless a direct link specifies another view. On a desktop, details open alongside the list. On a phone, choose **Back to issues** to return to the filtered list. **Open in Runs** takes you to the recorded step.

1. In **Runs**, choose a run, flow and step. Without a baseline, the viewer shows observations only. Missing screenshots and incompatible dimensions are not passing comparisons.
2. Check the whole reference run. Choose **Approve as baseline** and confirm to change the reference for the entire team. Uploading a newer run doesn't replace it.
3. Choose a different run. **Highlight diff** marks changed RGBA pixels in pink. The viewer compares decoded images of equal dimensions without a tolerance. Browser, font and viewport differences can change rendering even when application code hasn't changed.

Comparison uses project, browser and viewport, then flow ID, attempt number, step name and checkpoint name. Repeated names match by occurrence. A different screenshot hash flags a different capture, even if the decoded pixels match. Motion bars show start and delay on the browser timeline. Duration, delay, easing and added or removed animations flag changes; start times can vary between runs. Brand values follow DOM observation order. Missing instrumentation can't be reconstructed from an old run.

## Track failures on Board

When you upload a new failed web run, the server creates one unassigned bug per distinct failure in `work/factory-hackathon`. A change on a passing step doesn't create a bug. A later run can file the same failure again. Automatic cards use a safe title and a link to the recorded step when available. They don't copy raw logs, screenshots, or customer values, and they don't opt into Factory sync. A link doesn't grant dashboard access.

Check **Board** before adding another bug. To report a change manually, choose **Draft bug** from a failure or step. Review the text and link, then choose **Create card** to post it. Opening the draft doesn't post anything. Use the return link above the Board to resume your inspection. See the [Board guide](docs/board.md) for assignment, privacy, and retry instructions.

Local cards stay on your computer. On Vercel, check the Board audience before uploading. The project selector changes which run you inspect, not who can read the data. Use opaque run IDs because evidence links contain them.

## Move run history

Choose **Export** from Map, Runs, or Issues. On narrow screens, open **Run actions** first. The downloaded `e2e-flow.zip` contains `runs/`, referenced `assets/`, and the optional `baseline.json`. Board cards aren't part of run history.

Extract a trusted export into a **new empty directory** outside your checkout and start the dashboard with `E2E_FLOW_STORE_DIR=/absolute/path/to/that/directory npm run dev`. Select **Runs** to verify that the saved runs and approved reference are present. Restoring the files doesn't post bugs or modify hosted storage.

## Host privately on Vercel

1. Create an empty, isolated project without automatic deployments. **Before the first deployment**, enable Vercel Authentication for **All Deployments**, including production and custom domains. If you can't verify that protection, stop. This prototype has no separate app sign-in.
2. Connect a private Blob store to the intended environments. Grant the Vercel project read and write access through OIDC and set `BLOB_STORE_ID` to that store's ID. The Blob SDK uses the project's OIDC token with this ID. If you use `BLOB_READ_WRITE_TOKEN` instead, keep it server-side. Confirm the project identity also has Board access for the channel above. Never send either service's credentials to the browser.
3. Set `E2E_FLOW_PROTECTED=1` only after verifying the protection settings. This flag is a deployment guard, not authentication. Anyone admitted by the deployment boundary can inspect runs, change baselines and edit Board tasks.
4. Use the Next.js preset, `npm run build`, the default output directory and Node.js 24.x (at least 24.8.0). The dashboard uses the App Router in `app/` and Node.js API routes in `pages/api/`. The initial page can contain private run data. Don't use a static export or a shared cache for page or API responses. Verify that anonymous requests can't read the page, its React Server Component payload, or the API on any domain.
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
