# e2e flow

Inspect browser journeys from `e2e@0.26.1` and `@e2e-dev/web@0.17.2`. Compare screenshots, motion and brand observations with a run your team approves. Open a bug on Board with a link back to its evidence.

**Private demo only.** The demo uses synthetic data and shared team access. Demo credentials don't expire automatically. Before allowing public access, replace the secrets, require sign-in, enforce workspace and project permissions on the server for all data, API requests and Board operations, and give each project's runner a separate identity.

## Run locally

Use Node.js 24.8.0 or later in the 24.x line and npm. From the checkout:

```sh
npm ci
npm run dev
```

Open [the dashboard](http://127.0.0.1:5173). Next.js serves the dashboard and API on loopback. No Vercel account is required. Don't expose the server through a tunnel or reverse proxy: local readers and editors on your computer are trusted.

For a production build on your computer, run `npm run build` followed by `npm start`. Both `npm run dev` and `npm start` use the project's loopback launcher. Direct `next start` won't authorize local API calls. To change the port, append `-- --port 5174` to either start command and update the runner URL to match.

Before uploading a run locally, set `E2E_FLOW_UPLOAD_TOKEN` to the same high-entropy secret in the server and runner environments. Restart the server after changing it. You can use an untracked `.env.local`. Never prefix a secret with `NEXT_PUBLIC_`. Set `E2E_FLOW_STORE_DIR` to override `.e2e-flow/store` and `E2E_FLOW_BOARD_DIR` to override `.e2e-flow/board`.

## Sync a run

To try the complete flow, start the local server as above with an upload token. In another terminal with the same token, run:

```sh
npx e2e-web install chromium
E2E_FLOW_URL=http://127.0.0.1:5173 npm run pilot
```

The pilot serves a synthetic shop on loopback, records a passing reference, then deliberately changes the receipt and total. The second run **should** fail its screenshot and text assertions. The pilot command checks both runner exit codes. Look for two `e2e-flow: uploaded` messages. Refresh the dashboard, approve the passing run, then select the failed run and **Checkout → Confirm**. The button changes from green to red and its animation changes from 220 ms to 650 ms.

To instrument your tests, adapt [the runner configuration](examples/e2e.config.ts) and [the checkout test](examples/checkout.e2e.ts). Register `flowReporter` alongside existing reporters with a stable project, browser and viewport. Enable `observeMotion` in the web engine's `initScripts`. Call `await checkpoint({ app, browser }, 'Confirm')` at the point of interest, after the relevant browser events. The default selector `[data-flow]` samples computed foreground and background colors, fonts and image references. Pass a CSS selector as the third argument to change the sample. The probe samples up to 64 elements and 128 browser animation or transition events per interval. It doesn't inspect canvas or video internals.

Set `E2E_FLOW_URL` in the runner to `http://127.0.0.1:5173` for local sync or your protected HTTPS origin for hosted sync. Don't include a path, query, credentials or fragment. Without an upload destination, use the saved bundles under `.e2e-flow/bundles/`.

The uploader verifies SHA-256 hashes, sends each PNG, then publishes the run manifest. If an upload fails, correct the URL, credentials or connection and run `npm run retry -- RUN_ID` from the same directory. Replace `RUN_ID` with the bundle directory name. Each PNG and JSON manifest must fit within 4,000,000 bytes. For an oversized capture, reduce the viewport or amount of evidence and record a new run. Don't edit an existing bundle.

## Read the journey map

The dashboard opens on **Map** with the latest run. Select **Review cart** to see visits from different flows, including the visit after **Edit quantity → Save changes**. Filter by flow, zoom or fit the graph, and use **Open step** for a particular visit. **Back to map** restores the selection. Open **Runs** to approve a reference. Standalone assertions remain separate from screen visits.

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

**Issues** lists failures before changes. Search by flow, step or failure and filter by evidence type or run. On a desktop, the selected issue opens alongside the list. On mobile, choose **Back to issues** to return to the filtered list. **Open in Runs** takes you to the recorded step.

1. In **Runs**, choose a run, flow and step. Without a baseline, the viewer shows observations only. Missing screenshots and incompatible dimensions are not passing comparisons.
2. Check the whole reference run. Choose **Approve as baseline** and confirm to change the reference for the entire team. Uploading a newer run doesn't replace it.
3. Choose a different run. **Highlight diff** marks changed RGBA pixels in pink. The viewer compares decoded images of equal dimensions without a tolerance. Browser, font and viewport differences can change rendering even when application code hasn't changed.
4. Use **Issues** to open a specific failure or change. Review bug text before sharing it on **Board**. A link points to the dashboard; it does not grant access or include screenshots.

Board shows app-managed tasks in `work/factory-hackathon`. Local tasks are independent of hosted Vercel Board tasks. Human assignments and workflow states are labels, not native agent ownership. Optionally set `BOARD_MEMBERS` in the server environment to a comma-separated list of allowed handles. Without a roster the server checks handle syntax only.

Comparison uses project, browser and viewport, then flow ID, attempt number, step name and checkpoint name. Repeated names match by occurrence. A different screenshot hash flags a different capture, even if the decoded pixels match. Motion bars show start and delay on the browser timeline. Duration, delay, easing and added or removed animations flag changes; start times can vary between runs. Brand values follow DOM observation order. Missing instrumentation can't be reconstructed from an old run.

## Move run history

Choose **Export** to download `e2e-flow.zip` with `runs/`, referenced `assets/` and the optional `baseline.json`. Board tasks aren't part of run history. Extract a trusted export into a **new empty directory** outside your checkout and start the dashboard with `E2E_FLOW_STORE_DIR=/absolute/path/to/that/directory npm run dev`. Select **Runs** to verify that the saved runs and approved reference are present. This uses the filesystem adapter and doesn't modify hosted storage.

## Host privately on Vercel

1. Create an empty, isolated project without automatic deployments. **Before the first deployment**, enable Vercel Authentication for **All Deployments**, including production and custom domains. If you can't verify that protection, stop. This prototype has no separate app sign-in.
2. Connect a private Blob store to the intended environments. Grant the Vercel project read and write access through OIDC and set `BLOB_STORE_ID` to that store's ID. The Blob SDK uses the project's OIDC token with this ID. If you use `BLOB_READ_WRITE_TOKEN` instead, keep it server-side. Confirm the project identity also has Board access for the channel above. Never send either service's credentials to the browser.
3. Set `E2E_FLOW_PROTECTED=1` only after verifying the protection settings. This flag is a deployment guard, not authentication. Anyone admitted by the deployment boundary can inspect runs, change baselines and edit Board tasks.
4. Use the Next.js preset, `npm run build`, the default output directory and Node.js 24.x (at least 24.8.0). The dashboard uses the App Router in `app/` and Node.js API routes in `pages/api/`. Don't deploy a static export. Check that anonymous requests to the dashboard and API cannot access content on any domain.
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
