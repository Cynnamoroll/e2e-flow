# Run a private e2e flow workspace

Use **team mode** for a shared dashboard with individual sign-in, project membership, and signed CI uploads. Run one production server on a Linux host you control. Keep your existing e2e tests and reporters. You don't need a hosted account, a second test runner, or an npm publication.

**Match the server to the workspace.** This release candidate requires workspace v2. The reporter version doesn't tell you the workspace version.

- **Operators:** [Start a new server](#start-the-server) or [upgrade a v1 workspace](#upgrade-a-v1-workspace), [register a runner](#register-a-runner), and [back up the workspace](#back-up-and-restore).
- **Test owners:** [Review a saved report locally](adoption.md), [connect a suite](#connect-an-existing-suite), or [run the CI example](#run-the-ci-job).
- **Reviewers:** [Review and verify a failure](#review-and-verify-a-failure).

The [single-user launcher](../README.md#run-locally) trusts its local machine. Don't expose it through a proxy. The public walkthrough contains synthetic samples only. Never send it credentials or test results.

Leave `FLOW_REPAIRS_FILE` unset for ordinary team use. [Private repairs](repairs.md) require separate setup and approval before contacting providers.

## Start the server

Use Node.js 24.8 or later in the 24.x line, npm, OpenSSL, and a dedicated unprivileged Linux user. Keep the source, persistent workspace, backups, and TLS keys in separate locations. Use local disk for SQLite, not a shared network filesystem. One process serves a workspace. Plan downtime for backups and restarts. Allow disk space for the build, history, screenshots, backups, and temporary database checks.

1. Verify the release checksums against the trusted release record. Extract the server source into a fresh directory. From its root, run:

   ```sh
   npm ci
   npm run build
   ```

   Use the full build, not `npm run build:demo`. Don't set `VERCEL` or use private hosted adapter settings. No external Board, Blob, or Factory service is required.

2. Configure the service environment. Replace the example paths with absolute paths owned by the service user. Supply the certificate chain and matching PEM key separately. Keep the private key readable only by the service user. The certificate must cover the exact hostname or IP and be trusted by browsers and runners.

   ```sh
   umask 077
   export E2E_FLOW_TEAM_DIR="$HOME/flow-workspace"
   export E2E_FLOW_TEAM_ORIGIN=https://127.0.0.1:9443
   export E2E_FLOW_TLS_CERT="$HOME/tls/server.crt"
   export E2E_FLOW_TLS_KEY="$HOME/tls/server.key"
   ```

   This example serves only the same host. For a private network, set `E2E_FLOW_TEAM_BIND` to the host's private interface IP and set `E2E_FLOW_TEAM_ORIGIN` to the corresponding canonical HTTPS origin, including any nondefault port. Omit the trailing slash and path. Limit reachability to trusted machines. The launcher terminates TLS itself and rejects forwarded headers. Don't put a shared cache in front of it.

3. For a **new** workspace, `init` creates v2. Use a new path or an empty owner-only directory (mode `0700`). For an existing v1 workspace, [upgrade it separately](#upgrade-a-v1-workspace). Run administration commands under the same account with `E2E_FLOW_TEAM_DIR` set. Use Bash with tracing off. This function reads a single password from the terminal and sends it on stdin, not as a command argument. Use distinct passwords of 12–256 characters.

   ```bash
   set +x
   flow_password() {
     local password
     IFS= read -r -s -p "Password for $2: " password || return 1
     printf '\n' >&2
     printf '%s\n' "$password" | npm run team:admin -- "$1" "$2"
   }
   flow_password init owner
   flow_password user sam
   npm run team:admin -- project alpha
   npm run team:admin -- grant alpha owner reviewer
   npm run team:admin -- grant alpha sam contributor
   npm run team:admin -- list
   ```

   Handles, project slugs, and runner IDs start with a lowercase letter and contain up to 48 lowercase letters, digits, or hyphens. Creating an account doesn't grant project access. Use the CLI to grant membership even to the initial administrator.

4. Start the server with `npm run team:start`. Keep it running. Open the configured HTTPS origin, sign in, and choose **alpha** under **Choose a project**. Expect no runs until a runner delivers one. If the browser warns about trust, fix the certificate or client trust store before signing in.

## Register a runner

Create a separate Ed25519 key for each project and trusted runner. Don't use the TLS key. On the **runner**, outside its checkout and artifact directories, use a new private directory:

```sh
umask 077
mkdir -m 700 "$HOME/alpha-runner" &&
openssl genpkey -algorithm ED25519 -out "$HOME/alpha-runner/upload.pem" &&
openssl pkey -in "$HOME/alpha-runner/upload.pem" -pubout -outform DER -out "$HOME/alpha-runner/public.der" &&
openssl base64 -A -in "$HOME/alpha-runner/public.der" -out "$HOME/alpha-runner/public.spki"
```

Transfer **only `public.spki`** to the operator. On the **server**, from the release root, register the base64 public key:

```sh
npm run team:admin -- runner alpha build < /absolute/path/to/public.spki
```

The private file must be a regular file owned by the runner, mode `0400` or `0600`, with no symbolic or hard links. A runner can submit manifests, negotiate missing assets, and send screenshots to its project. It can't read the dashboard, approve a baseline, or edit a card.

## Connect an existing suite

For a guided private Team setup in a separate ESM npm suite (using `npm run connect` from the dashboard checkout, server-side `team:admin -- runner` registration of only the copied `public.spki`, and `flowReporter({ team, browser, viewport })` with `0.1.0-rc.3.source.1`), follow [Connect a suite to a private Team project](adoption.md#connect-a-suite-to-a-private-team-project). The rest of this section covers saved-report first look, manual `project` + environment variables, and CI setups.

For a first look, run `npm run review -- /absolute/path/to/.e2e/report.json` from your own built dashboard directory. Keep the report's `results/` directory beside it. You don't need a runner key, a test project change, or a team server. The printed loopback link opens a temporary review of that saved run.

If a failed `test.step` has no error or screenshot of its own, the review can open directly on the nested assertion. **Failed steps** retains the parent and retries. Select **Step details** for the runner error and any attempt observations.

For ongoing manual or CI use, install the reporter in the **test project**, not the server checkout. Use an ESM project with `e2e@0.26.1` and `@e2e-dev/web@0.17.2` as peers. Upgrade the team server before switching reporters. Older servers may reject the new optional fields.

**Delivered `0.1.0-rc.3` release archive (local and manual/CI modes only):** Extract the delivered reporter ZIP into `vendor/` under the test project root. The delivered release tarball `e2e-flow-reporter-0.1.0-rc.3.tgz` has SHA-256 `95b3ec392b5bccba2cd9cc0724f7c2ad554735130761c6fe95a7d8d7843ffdf3`. It does not support guided `team:` mode. Check that digest against your trusted release record, then verify the `0.1.0-rc.3` sidecar and install:

```sh
(cd vendor && sha256sum -c e2e-flow-reporter-0.1.0-rc.3.tgz.sha256) &&
npm install --save-dev ./vendor/e2e-flow-reporter-0.1.0-rc.3.tgz &&
npm ls e2e @e2e-dev/web e2e-flow-reporter
```

**Source build from the current checkout:** Running `npm run pack:reporter -- "/absolute/path/to/web-project/vendor"` from this checkout produces `e2e-flow-reporter-0.1.0-rc.3.source.1.tgz` and `e2e-flow-reporter-0.1.0-rc.3.source.1.tgz.sha256` (manifest version `0.1.0-rc.3.source.1`). This checkout cannot regenerate or substitute for the delivered `0.1.0-rc.3` tarball or match its SHA-256 digest because the compiled package includes slash-ID validation and guided Team delivery support. Check the digest printed by `pack:reporter` against the `.sha256` sidecar, then verify that build's sidecar and install from the **test project root**:

```sh
(cd vendor && sha256sum -c e2e-flow-reporter-0.1.0-rc.3.source.1.tgz.sha256) &&
npm install --save-dev ./vendor/e2e-flow-reporter-0.1.0-rc.3.source.1.tgz &&
npm ls e2e @e2e-dev/web e2e-flow-reporter
```

Check for a single shared runner and adapter. Keep the verified tarball at the same relative path alongside the updated `package.json` and `package-lock.json` in every clean CI checkout. Ignore `.e2e/`, `.e2e-flow/`, `reports/`, credentials, and local environment files in version control and public build contexts.

In `e2e.config.ts`, import `flowReporter` from `e2e-flow-reporter`. Keep your test definitions, target, retries, and other reporters. Choose **one** entry:

- **Local only:** append `flowReporter()` to `reporters`. If you used the default console output, set `reporters: ['list', flowReporter()]`. Run your usual command, then follow the printed `npm run review -- --bundle …` command from the dashboard directory. This shorthand never uploads, even if team settings exist.
- **Guided team delivery (`0.1.0-rc.3.source.1`):** paste the `flowReporter({ team, browser, viewport })` snippet printed by `npm run connect` ([details](adoption.md#connect-a-suite-to-a-private-team-project)).
- **Manual/CI signed team delivery:** append the following entry. Replace `alpha`, `chromium`, and the viewport with your project slug and the actual environment.

```ts
flowReporter({
  project: 'alpha',
  browser: 'chromium',
  viewport: { width: 900, height: 600 },
})
```

The project must match `E2E_FLOW_PROJECT` exactly. The [complete example](../examples/team-ci/e2e.config.ts) reads the slug from the environment and keeps the list and JUnit reporters. If you use that config, set `PAPER_APP` to the URL of the application **under test**, never the dashboard. To try the job without an existing app, use the [synthetic receipt suite](../examples/team-ci/README.md) in a separate directory.

Set the actual `browser` and `viewport` on every run. Split a browser or viewport matrix into separate jobs. If either value is missing, you can review the run, but you can't compare it, approve it as a baseline, or use it for automatic issue matching or fix verification. Two unknown environments don't match.

To save a bundle with the explicit team settings but defer delivery, set `sync: false`. Ordinary tests keep their native steps without checkpoints. [Optional action images](../extension/observations.md) require an origin allowlist and explicit opt-in. Use `checkpoint` and `observeMotion` for named evidence, screen IDs, and motion. Review screenshots, source labels, assertions, and errors for sensitive data before sharing them.

## Run the CI job

Use a trusted, isolated Linux job with Node 24 and browser dependencies. **Never mount signing keys in untrusted jobs or fork builds.** Test code and dependencies can read job credentials. Keep logs and artifacts private. Give concurrent jobs separate working directories.

1. Copy [job.sh](../examples/team-ci/job.sh) and [run.mjs](../examples/team-ci/run.mjs) to the test project root. This Linux shell job uses GNU `cp` and assumes `"test:web": "e2e run"` under `scripts`. If your suite uses another npm script, substitute its name in `run.mjs`. Start with a clean checkout. Install dependencies before mounting the signing key:

   ```sh
   npm ci
   npx --no-install e2e-web install chromium
   ```

2. Set the following variables in the trusted job. Substitute your server origin and exact host, including the port. For a private CA, set `NODE_EXTRA_CA_CERTS` to the absolute path of its public PEM certificate **before** starting Node. Never disable TLS verification. Use safe source labels; do not include credentials in URLs.

   ```sh
   export E2E_FLOW_PROJECT=alpha
   export E2E_FLOW_URL=https://127.0.0.1:9443
   export E2E_FLOW_TRUSTED_HOST=127.0.0.1:9443
   export E2E_FLOW_UPLOAD_PRIVATE_KEY_FILE="$HOME/alpha-runner/upload.pem"
   export E2E_FLOW_BRANCH="$CI_COMMIT_REF_NAME"
   export E2E_FLOW_COMMIT="$CI_COMMIT_SHA"
   export E2E_FLOW_JOB="$CI_JOB_ID"
   export FLOW_ARTIFACT_ROOT="$HOME/private-ci-artifacts"
   mkdir -p -m 700 "$FLOW_ARTIFACT_ROOT" &&
   sh job.sh
   ```

   Map `E2E_FLOW_BRANCH`, `E2E_FLOW_COMMIT`, and `E2E_FLOW_JOB` to your provider's source labels, or omit them if unavailable. No hosted bypass secret or bearer token belongs in team jobs.

3. The job copies `.e2e-flow/ci.json`, `.e2e-flow/bundles/`, `.e2e/report.json`, `.e2e/results/`, and `reports/junit.xml` when present into a fresh private directory, even on test failure. If you changed e2e's output directory or JUnit path, update those paths in `job.sh`. Use an absolute artifact root outside the checkout. On disposable runners, configure an **always-run** step to retain that directory privately before teardown. Include hidden directories explicitly. Check for storage warnings. Don't archive keys, `.env.local`, or the whole checkout. Restrict access and set a retention period.

`run.mjs` runs the configured suite once with `CI=1`. It returns the test exit code and writes a separate delivery summary to `.e2e-flow/ci.json`. A failing test can upload successfully; a passing test can fail delivery. Use `testExit` for the test gate and `delivery` for a separate notification or delivery gate. When available, `url` links to the exact private result and `retry` gives the upload-only command. Opening the link requires project membership.

| Delivery | Next step |
| --- | --- |
| `uploaded` | Open the private run link and inspect the attempts. |
| `pending` | The run arrived but issue filing is incomplete. Retry the same bundle. |
| `failed` | Check server availability, CA trust, clock sync, project, host, and active key. Retry the same bundle. |
| `unknown` | The job couldn't identify one fresh bundle and receipt. Inspect the current job's logs and retained files. Don't use a previous run's status. |

## Recover without rerunning tests

Restore the original `.e2e-flow/bundles/RUN_ID/` under the test project root, including `run.json` and its PNGs. Use the same project, active runner key, and trusted server settings. Replace `RUN_ID` with the ID printed by the job:

```sh
npx --no-install e2e-flow retry RUN_ID
```

The retry exits 0 after delivery or 1 on an error or pending filing. Check the updated `delivery.json` inside the bundle. The CI summary records the original job. Don't edit the manifest or run the suite again to recover delivery. A retry reuses the run ID and sends only PNGs missing from this project.

For `HTTP 401`, check the project, registered public key, and clock on both machines. For a PNG digest mismatch, restore the original bytes from private storage. The upload limit is 4,000,000 bytes per PNG or manifest. Retrying an oversized file won't fix a `413` error. Keep the local evidence and reduce capture size for future runs.

If you only have a trusted, completed e2e 0.26.1 `report-1` document, restore its `.e2e/results/` beside it, preserving paths. Run the following from the original project layout. Supply the original browser and viewport, not the current defaults. If you can't establish both, don't guess. Leave unknown values out and treat the import as review-only.

```sh
npx --no-install e2e-flow import .e2e/report.json --project alpha --browser chromium --viewport 900x600
```

Import creates a **new** bundle. Keep the original job labels or unset them. Inspect the evidence before uploading with the retry command above. Add `--sync` only for immediate upload. A successful import doesn't turn a failed test into a pass.

Missing evidence can't be reconstructed. For checkpoint probes, also retain and restore `.e2e-flow/probes/`. For opt-in observations, retain `.e2e-flow/observations/` privately and pass `--observations` on import. These extra directories aren't copied by the example job.

## Review and verify a failure

Follow the private link to **Runs**. Check the branch, job, target, failed attempt, assertion, and available evidence. Choose **Open issue** on the failed step. On **Board**, select **Edit**, assign a project member, and **Save**. Each native retry is another attempt in the same run. A repeated matching failure can add occurrences to one issue without replacing the assignee or notes.

After a change, run the same test and target again in the same project, browser, and viewport. A skipped, missing, flaky, ambiguous, or unrelated result isn't proof. For `test.fail`, the reporter marks the attempt without copying the reason. An expected failure that e2e counts as a pass neither files an issue nor provides evidence of a fix.

The reporter hashes each native step's actor and execution phase instead of recording the actor name. It omits this hash for unstable session IDs such as `launch-1`. A changed context, or a missing hash on the step or any parent, prevents automatic matching across runs. This also applies to older bundles.

On the card, inspect **Later matching pass**. A contributor or reviewer can choose **Verify fix**, then **Confirm fix**. A pass alone doesn't close the issue. A recurrence can reopen it while retaining earlier evidence, notes, and the assignee.

Baseline approval is separate. In **Runs**, a reviewer checks the proposed reference for this project, browser, and viewport, then chooses **Approve as baseline** and **Confirm approval**. If another reviewer changed it first, choose **Compare again**. Use **Approval history** to see who approved each reference.

## Change access and rotate keys

Run `npm run team:admin -- list` as the operator. A viewer reads project evidence, a contributor can also triage and verify issues, and a reviewer can also approve baselines. Set the narrowest role needed. These examples are independent changes:

```sh
npm run team:admin -- grant alpha sam viewer
npm run team:admin -- revoke alpha sam
npm run team:admin -- disable sam
```

`revoke` removes one membership. `disable` invalidates sign-in and removes all memberships. Use `flow_password user sam` from setup to reset a password or re-enable the user. Resetting the password invalidates old sessions. Re-grant memberships after disabling. Sessions expire after eight hours or on server restart. Revoking access can't recall downloaded files.

Revoking a reviewer, changing their role, or granting access again invalidates the earlier repair approval for that project. Restoring reviewer access doesn't restore the approval. Review the patch and retest evidence again before authorizing a draft.

To rotate, create a fresh key pair in a new runner directory. Register the public key with a new runner ID, switch the trusted job to the new private file, check delivery, then run `npm run team:admin -- revoke-runner alpha build` to retire the old runner. For a compromised key, revoke first. A project can have up to 16 active runner keys. Don't reuse retired IDs or public keys.

## Back up and restore

`npm run team:ops -- disk` gives a read-only usage preview while the server is running. Unmatched files are uncertain, not safe to delete. Keep approved and issue-linked evidence. A project export is not a workspace backup.

1. Pause CI, new jobs, automatic restarts, and administration. Stop the Team server. If repairs are enabled, also stop Eve and the verifier controller. Keep `E2E_FLOW_TEAM_DIR` set. Allow space for the complete backup and private temporary space for the largest database check.
2. Select **new**, absolute, nonoverlapping paths outside the workspace, under an existing private directory. Run:

   ```sh
   npm run team:ops -- backup "$HOME/flow-backup" &&
   npm run team:ops -- verify "$HOME/flow-backup"
   ```

   Protect the entire backup, including the manifest and checksums. It contains accounts, memberships, public runner registrations, runs, baselines, screenshots, and Board data. If you use repairs, each project's `repairs.sqlite` also contains patches, decisions, and private retest evidence.

   The Team backup excludes service settings, TLS material, the repairs operator file, Eve state, and controller state. While all services are stopped, separately back up the entire `FLOW_EVE_HOME` and `FLOW_VERIFIER_DIR` at the same point. Protect credentials and keys separately. Runner private keys stay with the runner.
3. Verify the trusted backup and restore to a **new** target. Never replace the live directory in place.

   ```sh
   npm run team:ops -- restore "$HOME/flow-backup" "$HOME/flow-restored" &&
   export E2E_FLOW_TEAM_DIR="$HOME/flow-restored"
   ```

4. Continue only if restore succeeded. Restoring a v1 backup leaves it at v1. Before starting this server, [upgrade that stopped copy](#upgrade-a-v1-workspace). Check `npm run team:admin -- list` and reapply account, membership, and runner revocations made after the backup. Keep the original workspace stopped for rollback.
5. Keep integrations disabled. Leave `FLOW_REPAIRS_FILE` unset and start only the restored Team server with `npm run team:start` on an isolated interface. Sign in again. Check project access, a known run and image, the baseline, an assigned issue, and any saved repair history. Only one copy should run.
6. Before reconnecting repairs, restore matching Eve and controller versions, state, and paths. Reconcile outstanding jobs, usage, branches, and drafts against provider records. A restore doesn't authorize replaying actions or resetting spending limits. Follow [repair recovery](repairs.md#recover-without-duplicating-work) before enabling connections. Update the service environment and resume CI only after verification.

Don't point team mode at an existing single-user store or a project export. Start a fresh workspace and [import compatible reports](#recover-without-rerunning-tests) with their original browser and viewport. That does not migrate existing memberships, assignments, or approvals.

## Upgrade a v1 workspace

This release candidate requires workspace v2 and won't start on v1. The `list`, `disk`, `backup`, `verify`, and `restore` commands still support v1 without upgrading it. This is a workspace format change, not a reporter or run manifest version.

1. Keep the matching old release. [Stop all enabled services, back up, and verify](#back-up-and-restore) the v1 workspace before upgrading. If verification fails, stop.
2. Restore the verified v1 backup into a new private directory. Keep the original stopped workspace and backup intact. Never test the upgrade against live data.
3. From the new release root, set `E2E_FLOW_TEAM_DIR` to that **stopped copy** and upgrade explicitly. Use the actual restore path:

   ```sh
   export E2E_FLOW_TEAM_DIR="$HOME/flow-restored"
   npm run team:admin -- upgrade &&
   npm run team:admin -- list
   ```

4. Expect `Workspace schema v2 ready.` An upgrade assigns a new grant ID to each existing membership. Older approvals can't authorize drafts. Reapply revocations, then [verify the restored copy with integrations disabled](#back-up-and-restore) before resuming work.

There is no downgrade. To roll back, stop all enabled services, restore the verified **v1** backup to another new directory, and use the matching old release with that restore. Changes made since the backup won't be there. Reapply revocations and reconcile outstanding work before reopening access.
