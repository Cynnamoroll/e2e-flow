# Set up private repairs for a Team project

**Keep `FLOW_REPAIRS_FILE` unset for ordinary Team use.** Repairs are optional and off by default. The public walkthrough doesn't use these services. A failed test never starts a repair by itself.

This is a **local candidate, not production-validated**. You can test the workflow, Eve runtime, and receipt suite with synthetic data. The GitHub transport and cloud Sandbox were simulated. The Team server has no offline GitHub switch: **even a manual retest in a configured workspace can contact GitHub and incur Sandbox charges**. The Eve fixture replaces only the model.

Two separate permissions are required:

1. Before any live connection, source transfer, image upload, or spend, get approval for the exact synthetic repository, allowed files, model, test image, provider accounts, requests, quotas, and cost ceiling. Independently verify permissions, retention, networking, and billing controls. Local checks grant none of these permissions.
2. Keep `github.publish` false and the installation read-only. Only after reviewing the exact candidate, independent results, destination, and potential CI effects should you seek separate permission to create a branch and draft pull request.

## Prove the local setup first

Use a trusted Linux amd64 host, Node.js 24.24.0, private disk scratch, and a clean environment with no provider credentials. Start with the [Team workspace prerequisites](team.md#start-the-server) and its locked root dependencies. The separate packages below aren't needed for ordinary Team operation. Their `npm ci` steps can contact the package registry.

1. From the repository root, run the offline Team checks. They use disposable workspaces and injected providers, not accounts or a live server.

   ```sh
   node --import tsx --test --test-concurrency=1 server/team/repairs/workflow.test.ts
   ```

2. Follow [Eve: run offline](../repairs/eve/README.md#run-offline) in `repairs/eve`. Install its own lockfile, run its tests, and use only the fixture build and `fixture/receipt-v1`. `clean` corrects the total; `drift` also changes the accent on a new request. The fixture exercises self-hosted Eve 1.14.0, not Vercel AI Gateway.
3. Follow [the verifier pilot](../repairs/verifier/README.md#reproduce-the-local-receipt-pilot) in `repairs/verifier`. It installs the controller and a separate locked recipe. Supply the verified reporter tarball pinned by the [recipe manifest](../repairs/verifier/recipe/package.json), Chromium headless shell revision 1255, and its Linux libraries. The original e2e 0.26.1 suite with `@e2e-dev/web` 0.17.2 runs in fresh directories. Keep the four result bundles private.

Expect two passing reference tests, a failed `$42.00` total in the control, and two functional passes for each `$24.00` fix. Only the blue fix should match the reference. The red fix must remain blocked. If either result differs, investigate the environment and evidence before continuing. Don't replace the reference.

## Prepare a project for an authorized pilot

Use separate unprivileged service accounts and private state directories. Run one Eve instance and one verifier controller per project on the same host as Team. Keep both on distinct `http://127.0.0.1:PORT` origins, with no proxy or exposed ports. Provision distinct random bearer tokens (32–512 printable nonspace ASCII characters) privately. Never reuse a Team password, TLS key, CI signing key, or provider credential.

| Process | What it needs |
| --- | --- |
| Team server | GitHub App RSA private key and the two loopback tokens. No Gateway key or Vercel account token. |
| [Eve service](../repairs/eve/README.md#gateway-route-deferred) | `FLOW_EVE_HOME`, `FLOW_EVE_PORT`, and `FLOW_EVE_TOKEN` matching `eve.token`. Only the separately approved Gateway build uses `AI_GATEWAY_API_KEY`, `FLOW_EVE_LIVE`, and `FLOW_EVE_MODEL`. No GitHub access or repository mount. |
| [Verifier controller](../repairs/verifier/README.md#configure-the-controller-only-after-live-approval) | `FLOW_VERIFIER_DIR` and `FLOW_VERIFIER_FILE`. Match the Team project, `sandbox.token`, port, `github.files`, and exact `policy`. Only the controller holds the Vercel team ID, project ID, and access token. |
| Test guest | Trusted image, fixed renderer and tests, and the approved source data only. No credentials, public routes, candidate commands, or network dependency installation. |

Verify the GitHub App and installation IDs against the selected **private** repository. Restrict the installation itself to that repository with Contents read access. Don't grant Actions or Workflows access. Bind each numeric repository ID to only one Team project. Confirm the failing run came from this repository: uploaded commit and branch labels alone don't prove origin.

Review every allowed file and context before enabling access. Team reads 1–16 exact regular UTF-8 files under `src/`, `app/`, or `public/`, at most 8192 bytes each. The verifier receives all of them. Eve receives the **complete texts** of the 1–4 editable files and the selected reviewed context. Team doesn't append raw errors, titles, test identifiers, issue comments, screenshots, or credentials. The patch permits one unambiguous literal replacement per edited file. Exclude secrets, personal data, test code, baselines, automation, and verifier settings. [Path and content checks](../server/team/repairs/patch.ts) can't detect every secret.

### Pin the test recipe

The included [receipt recipe](../repairs/verifier/recipe/check.mjs) accepts only `src/receipt.json` as data. The control file contains `{"total":"$42.00","accent":"#2563eb"}` followed by one LF. For another static, data-driven application, supply a [separately reviewed recipe](../repairs/verifier/README.md#prepare-an-approved-recipe) and pin its final image digest. Never run submitted scripts, installs, or servers inside the trusted verifier. The Dockerfile is a template, not a verified cloud image.

Preload the renderer, original suite, locked dependencies, reporter, browser, and fonts. `/opt/flow/check.mjs` must validate the staged `request.json`, run the suite once with reporter sync off, and produce `result.json` plus one fresh `.e2e-flow/bundles/<uuid>/` containing `run.json` and its PNGs. Keep `commit` equal to the base and `job` equal to `<attempt UUID>:<tested tree SHA-256>`. Never treat the unpublished patch as a pass on the base commit.

Use [trusted CI uploads](team.md#run-the-ci-job) for the original failure and a separately reviewed passing baseline. Record the full lowercase 40-hex commit, branch, project, browser, viewport, and stable test and target IDs. Match the recipe's test order. For draft eligibility, each flow needs a single passing attempt, identifiable native assertions, and checkpoints with actual screenshots, motion, and brand evidence. Missing or ambiguous coverage, retries on the passing result, or visual changes block publication.

### Configure Team

After authorization, point `FLOW_REPAIRS_FILE` in the Team service environment to an absolute, owner-only regular JSON file (mode `0600`, at most 1 MiB, no links) outside both the source checkout and `E2E_FLOW_TEAM_DIR`. Use one entry per project slug. This [configuration template](../server/team/repairs/config.ts) is intentionally unusable as written. Replace the synthetic names, ports, numeric IDs, limits, and placeholders privately. IDs must be positive JSON integers. Encode the RSA PEM (at least 2048 bits) as a JSON string with escaped newlines. Never paste it into chat, source, or logs.

```json
{
  "alpha": {
    "github": {
      "repository": "synthetic/checkout",
      "repositoryId": 101,
      "installationId": 202,
      "appId": 303,
      "privateKey": "<private RSA PEM>",
      "branch": "main",
      "files": ["src/receipt.json"],
      "editable": ["src/receipt.json"],
      "publish": false
    },
    "eve": {
      "url": "http://127.0.0.1:43861",
      "token": "<private Team-to-Eve token>"
    },
    "sandbox": {
      "url": "http://127.0.0.1:18497",
      "token": "<different private Team-to-verifier token>"
    },
    "model": "<approved provider/model>",
    "inputTokens": 8192,
    "outputTokens": 1024,
    "jobsPerDay": 2,
    "contexts": [
      {
        "testId": "receipt.e2e.ts::Receipt%20total",
        "targetId": "chromium",
        "operation": "<64 lowercase hex characters from this recorded failure>",
        "context": "Receipt total must be $24.00, observed $42.00"
      }
    ],
    "policy": {
      "recipe": "receipt-v1",
      "image": "flow-receipt@sha256:<approved 64-character lowercase hex digest>",
      "tests": [
        { "testId": "receipt.e2e.ts::Receipt%20total", "targetId": "chromium" },
        { "testId": "receipt.e2e.ts::Checkout%20summary", "targetId": "chromium" }
      ],
      "browser": "chromium",
      "viewport": { "width": 900, "height": 600 },
      "seconds": 120
    }
  }
}
```

Match the Eve model exactly. Team allows 1–32,768 input tokens, 1–8192 output tokens, 1–600 seconds per provider stage, and 1–100 attempts per rolling 24 hours per project. New revisions and manual retests count. Team admits one active worker per project. Eve and the controller enforce their own limits separately. Budget for the stricter limits and for failed or interrupted requests. Token estimates and timeouts aren't monetary caps. Confirm independent spending controls for model calls, Sandbox runtime, image storage, transfer, and possible CI.

After the approved services are ready, start Team with `npm run team:start`. Open a recorded issue's **Repairs** panel and inspect **Repair setup**. Configured means the local settings parsed, not that a provider, image, quota, or grant works. If setup fails, check the slug, path, permissions, duplicate repository IDs, policy, and exact keys without printing the file. To disable new work, drain active jobs and restart Team without `FLOW_REPAIRS_FILE`.

### Authorize a specific failure

1. Start with `"contexts": []` to leave model use disabled. This still permits separately authorized manual retests. Replace the old top-level `context` field; there is no fallback shared prompt.
2. Open **Repairs**, select the recorded failure and copy its operation key. A signed-in project member can also read `GET /api/p/{project}/repairs/context?issue={card-id}&run={run-id}&step={index}` on the private Team origin. Use the zero-based review index (displayed step minus one). This preview makes no provider call. `operation` is a nonsecret SHA-256 fingerprint from the Board, not a credential, source hash, or step number. If it is absent, re-record a failure with unambiguous native step identity. Don't guess the key.
3. Verify the test and target against the trusted run and `policy.tests`. Add one mapping for that exact test, target, and operation. Use distinct, reviewed single-line text per operation, at most 896 UTF-8 bytes. Include only the expected behavior and sanitized discrepancy. You can define up to 64 mappings. Duplicate operation keys, repeated contexts, or tests outside the policy invalidate the configuration.
4. Refresh and confirm the binding and exact text before submission. A revision adds a fixed factual summary of the previous outcome, keeping the total within 1024 UTF-8 bytes. The service also checks the combined serialized text and files against the input budget. The key and binding aren't part of the model prompt. Team keeps a versioned copy with the attempt. Changing the mapping invalidates old previews, approvals, and revision requests. Inspect the new disclosure before making a fresh request.

## Review a repair

- **Viewers** can read project attempts, evidence, and available patches. Keep membership narrow: downloads can disclose source.
- **Contributors and reviewers** select a specific failure occurrence. Review **What you authorize** before **Request Eve repair**. The recorded commit must still be the configured branch head. **Run manual retest** checks a pinned head or confirmed ancestor without a model call or patch. **Request revision** starts a new attempt on the original base and retires the previous candidate. Inspect the diff and independent checks, or use **Download patch** without a write grant.
- **Reviewers only**, after the second permission: verify that the operator has separately granted Contents write and Pull requests write and enabled `github.publish`. Check the exact base, diff, evidence, baseline, destination, and CI risk. **Approve for draft PR** and **Publish draft PR** are separate actions in the same active reviewer session. A new `e2e-flow/repair-<attempt UUID>` branch and draft may trigger repository automation. The workflow never merges, changes a baseline, or resolves the issue. Use [ordinary fix verification](team.md#review-and-verify-a-failure) after a later comparable run.

## Recover without duplicating work

Open **Activity and source details** to identify the attempt, source, digests, and previous decisions. Never delete ledgers to clear a failure.

**After a reference change:** Never change the reference just to make a repair pass. If a reviewer approves the first reference or legitimately updates it, refresh **Repairs** and check the reference run and version, even if the run is the same. Active, unknown, or published attempts still block a replacement for that failure and commit. If eligible, request a new repair with fresh consent. It counts against the project's 24-hour allowance. The previous approval stays in history and doesn't carry over.

| Symptom | Action |
| --- | --- |
| Browser lost the response | Refresh first. **Resend same request** reuses the request ID and may complete the original action if it wasn't recorded. Don't start a second request. |
| **Outcome unconfirmed** | Choose **Check existing job without resubmitting** when available. This checks the original job or draft only. A recovered model patch alone doesn't start a new retest. If unresolved, inspect provider records, usage, `flow-<attempt UUID>` VM ownership and cleanup, or the exact branch and draft privately. Never force-update, delete, or resubmit an uncertain write. |
| **Blocked** or **Out of date** | Inspect the failing checks and source. Correct the recipe or access problem first. For a moved branch, record a new matching failure. Don't approve a visual regression as a new baseline to unblock a repair. |
| Access lost, cancellation, or restart | Cancellation is best effort and can't retract data or charges. A role change, revocation, or re-grant invalidates the old grant in that project, even if the same role returns. A teammate can inspect saved history, but publishing requires fresh review after loss of authority. Interrupted work doesn't automatically restart. |

Before backup or upgrade, pause new work and stop all three services. [Team backup](team.md#back-up-and-restore) includes each project's `repairs.sqlite`, patches, decision history, and private retest bundles. It doesn't include the operator file, TLS material, Eve state, or controller state. Back up the entire `FLOW_EVE_HOME` and `FLOW_VERIFIER_DIR` separately at the same point, and protect secrets separately. Restore matching versions and paths with only one running copy. Keep connections disabled until you've reapplied revocations and reconciled outstanding jobs, provider usage, and any branches or drafts. A restored workspace is for review, not permission to replay old actions or reset spending limits.

### Upgrade an existing Team workspace

New workspaces use identity schema v2. Before opening a v1 workspace with this server, stop Team and verify an offline backup. Set `E2E_FLOW_TEAM_DIR` to the intended private workspace, preferably a separate verified restore. From the release root, run `npm run team:admin -- upgrade`. Expect `Workspace schema v2 ready.` The command requires exclusive offline access. It transactionally assigns each existing membership its own grant ID without changing project history or roles. Running it again on v2 does not rotate grants.

Listing members, previewing disk use, backing up, verifying, and restoring v1 data do not upgrade it. Check access and known issues before enabling integrations. Older approvals cannot authorize a draft. If migration fails, leave Team stopped and inspect the backup and permissions. There is no in-place downgrade. To roll back, restore the verified v1 backup to a new directory and use the corresponding old release.
