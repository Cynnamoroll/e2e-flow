# Private repair model service

Optional, same-host, one process per data directory. The dashboard does not install Eve, hold
the Gateway key or expose the agent to a browser. **Use the synthetic fixture only for local
acceptance.** No live model use, repository disclosure or publication is authorized.

## Run offline

Use Linux, Node 24.24.0 and a private service account. Start with a clean environment, no
provider credentials, no repository or Docker mounts and no public proxy. In `repairs/eve`:

```sh
npm ci --ignore-scripts --no-audit --no-fund
umask 077
export FLOW_EVE_HOME="$HOME/.local/state/e2e-flow-eve"
mkdir -p "$FLOW_EVE_HOME"
export TMPDIR="$FLOW_EVE_HOME"
npm test
npm run build:fixture
export FLOW_EVE_PORT=43861
export FLOW_EVE_FIXTURE=clean
node launch.mjs start fixture
```

Use a free high port. Before starting, provision `FLOW_EVE_TOKEN` privately in the launcher
environment and the project's `eve.token`, never in source, logs, browser data or shell history.
Use a unique, randomly generated URL-safe value of at least 32 characters. Set `eve.url` to
`http://127.0.0.1:43861` (match the chosen port) and `model` to `fixture/receipt-v1`.
The operator's context and `src/receipt.json` must be synthetic. Use exactly
`{"total":"$42.00","accent":"#2563eb"}` followed by one LF. `clean` changes the amount
to `$24.00`. Restart with `FLOW_EVE_FIXTURE=drift` to change the accent too **on a fresh
repair**. An existing job always retains its own result. `npm run start:fixture` invokes the
same launcher. A missing model-catalog or sandbox-provider build warning is expected:
the build blocks the automatic Gateway catalog request, and there are no execution tools.

The installer reads public npm. The test runs both builds, a scripted model through the real
Eve server, restart recovery and an isolated SDK transport check. It needs loopback only.
`npm test` does not boot the dashboard. For app adapter tests with core dependencies installed,
run `node --import tsx --test server/team/repairs/eve.test.ts` at the workspace root.

## Control and recovery

- Only the app calls `POST /jobs/{uuid}`, `GET /jobs/{uuid}` and `DELETE /jobs/{uuid}` with
  the bearer token. A private, separately authenticated Eve child listens on an ephemeral
  loopback port. No attachments, shell, default tools, authored tools or subagents. The
  `eve__reply` protocol carries the JSON patch, not an executable action.
- Limit disclosures to the app's approved editable text (1–4 files up to 8192 UTF-8 bytes
  each) and reviewed issue context (up to 1024 bytes). The service enforces size and shape,
  not GitHub authorization. The app checks the actual patch against pinned bytes and policy.
- Protect `FLOW_EVE_HOME` (absolute path, owner-only permissions, outside the checkout).
  It holds sensitive request and reply data. Stop the service and back up the whole directory,
  including the mode's `jobs.sqlite` and `.eve/.workflow-data`, alongside the corresponding
  app state. Restore them together under the same pinned release and install path. Never run
  two copies, point a second project at the same token, or use old data to authorize publication.
- Retry status reads, never submissions. The ledger records intent before an idle session is
  created and binds it before sending. A delivery receipt lets the service recover from a
  recorded snapshot without sending again. If the receipt is absent, the request times out
  rather than guessing whether it ran. Cancellation blocks new dispatch but cannot retract
  a request already sent. If records expire, a release strands a session or the outcome stays
  unclear, reconcile provider usage first. Cancel or abandon the attempt and explicitly ask
  for a new one. Do not delete the ledger to clear an error. Drain work before upgrades.

## Gateway route, deferred

`npm run build` separately builds the Gateway agent offline. Its **start** requires
`FLOW_EVE_LIVE=enabled`, `FLOW_EVE_MODEL` (a specific `provider/model` with tool calling
and at least 65,536 context tokens), a service-only `AI_GATEWAY_API_KEY`, the private
directory, port and service token above, and no fixture selection. `npm start` uses that
build. Never pass these provider settings to the app or sandbox. Separate the service at
the OS level and enforce egress allowlists independently of the Node connection checks.

`FLOW_EVE_INPUT_TOKENS`, `FLOW_EVE_OUTPUT_TOKENS`, `FLOW_EVE_SECONDS` and
`FLOW_EVE_JOBS_PER_DAY` default to 8192, 1024, 120 and 4 (rolling 24 hours per service).
The project may ask for less. A durable one-send claim guards Gateway requests including
retries. The transport requires the exact model and single reply schema, bounds serialized
request bytes plus a 1024-unit reserve against the input limit, sets `maxOutputTokens`,
rejects redirects and enforces the remaining deadline. The service rejects over-budget or
missing reported usage. Byte budgeting is conservative, not provider tokenization or a hard
monetary cap. Set independent provider spending controls, confirm prices, retention, limits
and the exact synthetic request, and obtain explicit approval **before** live use. Offline
tests cannot establish real routing, accounting, cancellation or model quality.
