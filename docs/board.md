# Track work on Board

Open **Board** and check the source beside the channel. **Local only** is the SDK's filesystem-backed SQLite board in `.e2e-flow/board`. It never copies local work to Vercel. **Vercel Board** reads and writes the team's default Board on the server, using the deployed project's OIDC identity. Hosted failures do not fall back to local data.

## Find an automatic bug

When the server accepts a new failed web run, it files one **Bug** per distinct failure in **To do**. These cards start unassigned. Passing runs and visual changes alone don't trigger filing. You don't need to open the dashboard or approve a baseline first.

Choose **Open evidence** to inspect the exact failure in **Issues**. The link includes a run ID and a zero-based step index, while the dashboard numbers steps starting at 1. If a run fails without a reported failure to select, **Open evidence** opens the run in **Runs** instead.

The Paper Shop pilot shows **Review 3 failed steps** on Map, but the upload creates two bugs:

| Bug | Evidence |
| --- | --- |
| Screenshot assertion | Step 18, `/#issues?run=RUN_ID&step=17` |
| Receipt total assertion | Step 34, `/#issues?run=RUN_ID&step=33` |

`RUN_ID` stands for the failed run's ID. The checkpoint and its nested text assertion report the same failure, so they share the second bug. Both steps remain available for review. Independent failures with the same message can still produce separate bugs. If the same test fails in a new run, that run gets its own bug.

Automatic cards use a generic title with numbered flow, attempt, and step references when available. They don't copy screenshots, raw errors, or customer values into Board. Use opaque run IDs because the links contain them. Board access and dashboard access are separate: a link doesn't grant permission to view the evidence.

## Retry pending bugs

`Run uploaded. Board bugs pending` means the server stored the run but couldn't confirm all the cards. The `POST /api/runs` response includes `boardPending: true`. The run is available for review even if Board is offline.

1. Keep the original bundle in `.e2e-flow/bundles/`. Check Board availability and the project's permissions for `work/factory-hackathon`.
2. From the same runner directory, with the original destination and upload authorization, run `npm run retry -- RUN_ID`. Use the ID from the warning. Don't start a new test run to retry filing.
3. Look for `Uploaded` followed by the ID. If filing is still pending, the retry command prints the warning and exits with status 1. Retry after restoring access.

Replaying the same bundle doesn't duplicate automatic bugs or reset an assignee or status. **Refresh** reads cards; it doesn't retry filing. Opening old runs or restoring an export doesn't backfill bugs.

## Create or edit a card

1. Check for an existing bug first. Choose **New card** on Board or **Draft bug** while reviewing evidence in Map, Runs, or Issues. A draft is a separate card, not an edit to an automatic bug. Nothing posts until you choose **Create card**. To leave without posting, follow the return link above the Board, such as **Back to Issues**.
2. Add a description or a link for a bug. Use a root-relative dashboard link or an HTTPS issue link. Review the draft for private content before posting. Don't include screenshots, private logs, signed URLs, or credentials.
3. Set **Assignee** and **Status**. For an existing card, choose **Edit**, then **Save**. Clear the handle to unassign. The visible Board checks for updates every 15 seconds. If a teammate changed your card, cancel and reopen it to review the latest version before editing again.

Automatic bugs don't opt into Factory. To share a card, explicitly check **Sync with Factory** when creating or editing it. Only the title, task references, status, and assignment are shared. The [Factory bridge](factory.md) runs on active orchestrator turns. **Pending sync** refers to an existing card awaiting Factory sync, not to pending bug filing.

To restrict assignments, set the server environment variable `BOARD_MEMBERS=alex,sam` before starting the server or deploying. Otherwise the server checks only handle syntax. Enter handles without `@`. Handles are labels, not sign-in identities, membership checks, or notifications.

## Hosting and verification

Use the private deployment requirements in the [setup guide](../README.md#host-privately-on-vercel). All approved dashboard readers can edit. The app uses the exact channel `work/factory-hackathon` and only shows tasks tagged `flow-app=v1`. Title, description, and link live in the thread text. Labels `flow-owner` and `flow-status` represent human assignment and workflow, not native agent claims or completion. A revision label prevents stale dashboard updates. The Board's own audience is independent of deployment protection. Review [Board grants](https://vercel.com/docs/board/access) before uploading runs.

Check access before requesting a new grant. A new Board normally includes same-team projects. If restricted, a Board manager must grant the project read, post and label permissions for this channel and the intended deployment environment. Never supply a user token in the browser.

After a protected deployment, confirm the source is **Vercel Board**. Check for existing cards before backfilling the actual work: add the approved decisions, each implementation milestone, validation results and any remaining blockers. Record only verified outcomes. Confirm a second authorized session sees each saved assignment, status and bug link. A local test is not evidence of a live write.

Run `npm run test:board` for isolated local tests. For a portable snapshot of dashboard fields, save the authenticated JSON response from `GET /api/board` privately. The run export is separate and does not include Board threads.
