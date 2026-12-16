# Independent retests

Run the offline pilot before configuring any live service. The private Team server submits a bounded job to a **separate loopback controller**, not to a model-controlled command or a repository workflow. The controller is one process, private state directory, bearer secret, Vercel project, and approved recipe per Team project. Do not expose the service externally. Use a dedicated OS account on a trusted single-operator host.

## Reproduce the local receipt pilot

Use Linux amd64, Node 24.24.0, and the Team source with its locked dependencies already installed. Start in `repairs/verifier`. Set `REPORTER` to the absolute path of the delivered `e2e-flow-reporter-0.1.0-rc.3.tgz`. These commands use npm, but never contact Vercel or GitHub. The pilot requires Chromium's Linux libraries and Playwright headless shell revision 1255 already installed. Point `PLAYWRIGHT_BROWSERS_PATH` at its cache. Don't run with ambient provider secrets, application data, or a live configuration.

```sh
set -eu
umask 077
test "$(node -v)" = v24.24.0
test -x "$PLAYWRIGHT_BROWSERS_PATH/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell"
export FLOW_PILOT_ROOT="$(mktemp -d "$HOME/.cache/receipt.XXXXXXXX")"
export TMPDIR="$FLOW_PILOT_ROOT/tmp" NODE_OPTIONS=--max-old-space-size=1536
mkdir -p "$TMPDIR" "$FLOW_PILOT_ROOT/recipe/vendor"
cp recipe/package*.json "$FLOW_PILOT_ROOT/recipe/"
cp "$REPORTER" "$FLOW_PILOT_ROOT/recipe/vendor/"
(cd "$FLOW_PILOT_ROOT/recipe" &&
  echo '95b3ec392b5bccba2cd9cc0724f7c2ad554735130761c6fe95a7d8d7843ffdf3  vendor/e2e-flow-reporter-0.1.0-rc.3.tgz' | sha256sum -c - &&
  npm ci --ignore-scripts --no-audit --no-fund)
npm ci --ignore-scripts --no-audit --no-fund
for variant in reference control drift clean; do
  node pilot.mjs "$FLOW_PILOT_ROOT" "$variant"
done
npm test
```

Each invocation creates a fresh directory. The pilot derives the four data variants from `fixture/src/receipt.json`. The only executed app is a trusted page served on an ephemeral loopback port. Every test uses `recipe/receipt.e2e.ts`, one worker, native retries, and the offline reporter. The control **must** exit 1 from e2e with the wrong total. The pilot wrapper exits 0 for this expected outcome. Both fixes must pass the assertions. Only the clean fix should match the independent reference. The tests use retained bundles with the actual Sandbox SDK and a controlled HTTP transport. These tests don't run a real VM.

## Prepare an approved recipe

The [image contract](https://vercel.com/docs/sandbox/concepts/images) is an operator-reviewed, immutable Linux amd64 image. `recipe/Dockerfile` is a template for a future, separately authorized build. Supply `NODE_IMAGE` as a digest-pinned Node 24.24.0 Debian Bookworm image with the `node` user, and put the verified reporter in `recipe/vendor/`. Build from `recipe/` only. Installation and browser provisioning require network access **at image preparation**, never in the test VM. Review package and OS updates, confirm VCR readiness, and pin the final image by its digest. This template and Vercel file ownership have not been validated on a live VM.

For another project, package its original e2e suite and trusted app renderer in its own image. Set a new recipe ID, image, source allowlist, and expected tests in both private configurations. `/opt/flow/check.mjs` must read only the staged `request.json` (`id`, `project`, `base`, `source`), check the source digest and exact file inventory, then run the trusted suite once. Never evaluate candidate scripts, package hooks, test changes, or server code in the verifier. This release supports data-driven static apps only. Keep source data separate from executable templates and never serve the working directory.

Use the reporter with `sync: false`, `commit` set to `base`, and `job` set to the UUID, a colon, and the source tree SHA-256. Leave exactly one fresh `.e2e-flow/bundles/<uuid>/run.json` with its PNGs. Write `result.json` containing `{"exit":0,"run":"<bundle-uuid>"}` and exit with the actual e2e code (0 or 1). Each expected flow needs a stable native assertion and a checkpoint with an actual screenshot, motion and brand probes. Use the same environment for the approved reference. Unexpected retries, skipped checks, optional action galleries, missing probes, or uncomparable evidence cannot authorize a draft.

## Configure the controller only after live approval

Use a freshly generated private token for the Team adapter's `sandbox.token`, distinct from all other credentials. Set `sandbox.url` to the controller's `http://127.0.0.1:PORT` origin. The Team process never needs the Vercel access token. Create an owner-only absolute `FLOW_VERIFIER_DIR` outside the Team store, and a separate owner-only `FLOW_VERIFIER_FILE` containing the shape below. Replace placeholders privately. The file and directory must not be symlinks.

```json
{
  "project": "alpha",
  "token": "<private Team-to-controller token, 32 to 512 printable nonspace characters>",
  "port": 18497,
  "files": ["src/receipt.json"],
  "jobsPerDay": 2,
  "policy": {
    "recipe": "receipt-v1",
    "image": "flow-receipt@sha256:<approved VCR digest>",
    "tests": [
      { "testId": "receipt.e2e.ts::Receipt%20total", "targetId": "chromium" },
      { "testId": "receipt.e2e.ts::Checkout%20summary", "targetId": "chromium" }
    ],
    "browser": "chromium",
    "viewport": { "width": 900, "height": 600 },
    "seconds": 120
  },
  "vercel": {
    "teamId": "<team ID>",
    "projectId": "<project ID>",
    "token": "<private Vercel access token, not an OIDC token>"
  }
}
```

After installing the controller dependencies, run `npm start` in `repairs/verifier` with those two path variables. The service starts no job by itself. The dashboard and controller policies must agree exactly. Require Vercel quota and explicit spend approval for `iad1`, 2 vCPUs and 4 GB, one VM at a time. Bound daily usage by `jobsPerDay` over a rolling 24 hours and `seconds` per job (maximum 600). These are admission and runtime limits, not a currency guarantee. Confirm transfer, image storage, and model charges separately.

On restart, inspect the same job. Completed results persist. Never retry an ambiguous submission automatically. For an interrupted job the controller reports missing, reserves capacity through a conservative expiry window, and will not create that UUID again. If a VM may remain, check `flow-<job UUID>` privately with the operator. Stop the service before backing up the directory. Protect it like Team evidence: it contains run metadata, screenshots and job records, not provider credentials. Keep the ledger across restarts and configuration rotations. Deleting it loses the deduplication and budget history. Reconcile stale jobs after restoring backups before accepting requests.
