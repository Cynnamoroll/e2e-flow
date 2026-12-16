# Run a web suite in CI

`sh job.sh` runs `npm run test:web` once, retains private evidence, and returns the test exit code. Check `.e2e-flow/ci.json` separately for delivery. Use a clean Linux job with Node.js 24.8 or later in the 24.x line, npm, Chromium dependencies, and GNU `cp`.

## Use an existing suite

For a first look without CI, run `npm run review -- /absolute/path/to/.e2e/report.json` from the built dashboard. For ongoing local review, use `flowReporter()` and the printed bundle command. Neither path requires a team connection.

For signed delivery, keep your tests and target. Install `e2e-flow-reporter@0.1.0-rc.3` from the verified release tarball, append the explicit project reporter shown in `e2e.config.ts`, and copy only `job.sh` and `run.mjs` to the suite root. Change `test:web` in `run.mjs` if your npm script has another name. If you changed `.e2e/` or `reports/junit.xml`, adjust the paths in `job.sh` to retain those outputs. Follow **Run the CI job** in the team setup guide (`docs/team.md` in the source). Run `sh job.sh` from the suite root.

## Try a synthetic receipt

1. Copy this directory outside the server checkout, or extract the CI ZIP into a fresh directory. Work from the directory containing `job.sh`. Extract the reporter ZIP into `vendor/`. Compare the tarball's SHA-256 (`95b3ec392b5bccba2cd9cc0724f7c2ad554735130761c6fe95a7d8d7843ffdf3`) with the trusted release record, then run:

   ```sh
   (cd vendor && sha256sum -c e2e-flow-reporter-0.1.0-rc.3.tgz.sha256) &&
   npm install --save-dev ./vendor/e2e-flow-reporter-0.1.0-rc.3.tgz &&
   npm ci &&
   npx --no-install e2e-web install chromium
   ```

2. Choose an isolated test project. For delivery, register its runner key and set the team job variables from the setup guide. Never expose the private key to untrusted jobs. To test **without a workspace**, use a clean environment with no upload settings or `.env.local`. Set only the following:

   ```sh
   export E2E_FLOW_PROJECT=alpha
   export FLOW_ARTIFACT_ROOT="$(mktemp -d)"
   ```

3. Run `node receipt.mjs fail`. The sample serves a synthetic app on loopback, sets `PAPER_APP` for `job.sh`, then stops the app. **Receipt total** expects $24.00 and sees $42.00 twice (one native retry). **Invoice status** passes. Expect exit `1`.

4. In a separate invocation, run `node receipt.mjs pass`. The receipt now shows $24.00. Both tests pass and the exit is `0`. Each invocation creates a new private artifact directory. Without upload settings, both summaries report `"delivery":"failed"` and include a `retry` command. With successful delivery, both report `"delivery":"uploaded"` and include a private `url`. Inspect the failed run's issue before verifying the later pass.

Keep logs and artifacts private, including hidden directories. In CI, retain the printed directory even on failure. For `pending` or `failed`, restore the bundle under `.e2e-flow/bundles/` in the same project and use the summary's retry command with valid credentials. For `unknown`, inspect the current job's report and logs before retrying. Never interpret an earlier run's receipt as the result of a new job.
