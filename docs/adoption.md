# Review an existing e2e suite without editing tests

## Open a saved run

From the **dashboard directory**, point to a trusted, completed `e2e@0.26.1` report. You don't need a reporter, account, upload token, or running server. On a fresh dashboard checkout, use Node.js 24.8 or later within 24.x and run `npm ci` and `npm run build` once first.

```sh
npm run review -- "/absolute/path/to/web-project/.e2e/report.json"
```

Open the printed `http://127.0.0.1:…/#map?run=…` link on this computer. Review the recorded actions, assertions, failures, and retries. The command doesn't load your suite's config, replay tests, upload evidence, or file issues. It starts the installed dashboard on a free local port with a temporary history and Board. Press **Ctrl+C** to stop it and discard that review, including any edits. Keep the link private on a trusted machine. Don't tunnel it.

- **Missing or outdated report?** Use the actual `output` or `--output` directory, not necessarily `.e2e`. Check the printed start time. If e2e stopped before executing tests, the previous report may still be there. Choose a complete `report-1` JSON file with selected web tests, up to 64 MiB, without hard links or symlinks.
- **No image?** Keep the original `results/` beside `report.json`. A passing action need not have a screenshot. Failure images are best effort. Missing, damaged, unsafe, or oversized PNGs (over 4,000,000 bytes) can leave gaps. Saved review never substitutes today's snapshot for a missing historical image.

## Save a local bundle on every run

For continuing use with `@e2e-dev/web@0.17.2`, extract the reporter ZIP into `vendor/` in your **test project**. Verify the checksum against the release notes, then install once:

```sh
(cd vendor && sha256sum -c e2e-flow-reporter-0.1.0-rc.3.tgz.sha256)
npm install --save-dev ./vendor/e2e-flow-reporter-0.1.0-rc.3.tgz
```

Keep the tarball with your lockfile. In `e2e.config.ts`, append `flowReporter()` to your existing reporters. Keep `list` if you previously used the default. Leave the tests, engine, and normal command alone.

```ts
import { flowReporter } from 'e2e-flow-reporter'

// Inside your existing defineConfig({ ... }):
reporters: ['list', 'junit', flowReporter()],
```

Run your usual `e2e run`. Copy the printed `npm run review -- --bundle '…'` command into a terminal in the **dashboard directory**. This opens that exact bundle, even after a later run replaces `report.json`. `flowReporter()` never syncs. It takes the project label from the report and doesn't guess a browser or viewport.

## Optional: more images or private sharing

To capture extra images without editing tests, import `observeWeb` alongside `flowReporter`. Wrap the existing engine in `observeWeb(web(webOptions), { enabled: true, allowedOrigins: [origin] })` and use `flowReporter({ observations: true })`. Keep the existing web options. Set `origin` to the exact trusted HTTPS or loopback HTTP origin, including any nondefault port. See the [complete config example](../extension/observations.md).

These observations follow supported actions such as opens and clicks. They belong to a standalone attempt, not an exact step or a guaranteed settled screen. Disable the wrapper to stop local capture. Use an optional [checkpoint](../extension/README.md#capture-a-checkpoint) for a precise screen link, brand, or motion.

For mobile (`@e2e-dev/mobile`), desktop (`@e2e-dev/desktop`), Electron (`@e2e-dev/electron`), or custom engines, wrap the engine with `observeEngine(engine, { enabled: true })` and use the same `checkpoint({ app, browser?, screen? }, ...)` helper. Deterministic overlap, viewport-clipping, broken-UI, and optional `brandProfile` checks run locally on every capture. To add opt-in pixel inspection with a Vision AI model, pass `vision: { enabled: true }` to `flowReporter(...)` and configure `E2E_FLOW_VISION_PROVIDER`, `E2E_FLOW_VISION_API_KEY`, `E2E_FLOW_VISION_MODEL`, and `E2E_FLOW_VISION_BASE_URL`.

To share with a private project, [register a signing key and configure delivery](../extension/PACKAGE.md#send-results-to-a-private-team-workspace). Supply the actual project, browser, and viewport for one target at a time. **Specifying `project` enables sync unless you set `sync: false`.** Preserve the original test exit code and retain the entire bundle for `e2e-flow retry RUN_ID` after interrupted delivery.

Keep `.e2e/`, `.e2e-flow/`, and keys private and untracked. Screenshot assertion masks don't apply to other captures. Secure-field masking doesn't hide ordinary text, reflected input, or sensitive labels. Use trusted synthetic data.
