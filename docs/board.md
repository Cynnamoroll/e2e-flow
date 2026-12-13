# Track work on Board

Open **Board** and check the source beside the channel. **Local only** is the SDK's filesystem-backed SQLite board in `.e2e-flow/board`. It never copies local work to Vercel. **Vercel Board** reads and writes the team's default Board on the server, using the deployed project's OIDC identity. Hosted failures do not fall back to local data.

1. Choose **New card**, or start from an issue to review a draft bug. A bug needs a description or a link. Use a root-relative run link such as `/#runs` or an HTTPS issue link. Review drafts for private content before posting. Do not include screenshots, private logs, signed URLs or credentials.
2. Assign a handle without the `@` prefix, choose a status and save. **Edit** changes assignment or status. Clear the handle to unassign. **Refresh** loads other teammates' changes. If two people edit the same revision, refresh and reconcile before retrying.
3. To restrict assignments, set the server environment variable `BOARD_MEMBERS=alex,sam` before starting the server or deploying. Otherwise only handle syntax is checked. Handles are labels, not sign-in identities, membership checks or notifications.

## Hosting and verification

Use the private deployment requirements in the [setup guide](../README.md). All approved readers can edit. The app uses the exact channel `work/factory-hackathon` and only shows tasks tagged `flow-app=v1`. Title, description and link live in the thread text. Labels `flow-owner` and `flow-status` represent human assignment and workflow, not native agent claims or completion. A revision label prevents stale dashboard updates. The app requests no external sync on creation. The Board's own audience is independent of deployment protection. Review [Board grants](https://vercel.com/docs/board/access) before posting.

Check access before requesting a new grant. A new Board normally includes same-team projects. If restricted, a Board manager must grant the project read, post and label permissions for this channel and the intended deployment environment. Never supply a user token in the browser.

After a protected deployment, confirm the source is **Vercel Board**. Check for existing cards before backfilling the actual work: add the approved decisions, each implementation milestone, validation results and any remaining blockers. Record only verified outcomes. Confirm a second authorized session sees each saved assignment, status and bug link. A local test is not evidence of a live write.

Run `npm run test:board` for isolated local tests. For a portable snapshot of dashboard fields, save the authenticated JSON response from `GET /api/board` privately. The run export is separate and does not include Board threads.
