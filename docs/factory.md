# Sync Factory tasks with Board

Use this workflow on an active [Factory workstream](https://docs.factory.com/workstreams/tasks.md) orchestrator turn. The signed-in desktop tab talks to the protected [team Board](board.md). The helper proposes Factory changes, but only the orchestrator calls the task tools. Closing the tab or ending the turn pauses sync. No service, new key, or shared folder access is required.

## Install and authorize

1. Install the project dependencies using the [setup guide](../README.md). Use Node 24.8 or later in the 24.x line. From the checkout, install the [project skill](https://docs.factory.com/harness/skills.md) without overwriting an existing skill:

   ```sh
   mkdir -p .factory/skills
   mkdir .factory/skills/board-sync && cp factory/board-sync/SKILL.md .factory/skills/board-sync/
   ```

2. Start a new session if needed. In the workstream, ask the orchestrator to run `/board-sync` and specify the approved protected dashboard hostname, a unique stable workstream alias, the exact cards or tasks to sync, and whether to apply changes. Use the same alias on every desktop in that workstream. Choose a different alias for each workstream. Don't use a session ID, person, or secret. The alias identifies a pairing, not an authenticated user.
3. Sign in to the approved dashboard in the Factory Desktop browser and open **Board**. Confirm **Vercel Board** and `work/factory-hackathon`. Opt in only the cards you want to share. Confirm task titles contain no private information. The helper refuses a local Board, another origin, a redirect, or a missing desktop session. It doesn't open tabs or sign you in.

## Preview and apply one record

Only the orchestrator runs these commands. Use the same approved host for all operations, without a scheme, path, or port. The examples use fictional values. Pass one JSON object on stdin, not untrusted text in shell arguments. Use a single JSON line and a quoted here-document.

```sh
node factory/sync.mjs dashboard.example.com <<'JSON'
{"action":"list","workstreamId":"team-a"}
JSON
```

`list` returns unclaimed opt-ins and this workstream's cards. It never writes. For other actions, omit `--apply` to preview first. Replace the sample ID and revision with the listed root and current revision. The following example pairs an existing card and task. `prefer` is an explicit decision to use one record's shared fields if the initial values differ. Without a decision, differences stop the pairing.

```sh
node factory/sync.mjs dashboard.example.com <<'JSON'
{"action":"pair","workstreamId":"team-a","id":"msg_11111111-1111-4111-8111-111111111111_1","revision":"22222222-2222-4222-8222-222222222222","task":{"id":"TASK-1","title":"Verify checkout","status":"todo","assignee":""},"prefer":"factory"}
JSON
```

After approval, repeat with `node factory/sync.mjs dashboard.example.com --apply`. Use these actions:

| Action | In addition to `workstreamId` | Result |
| --- | --- | --- |
| `pair` | `id`, `revision`, `task`, optional `prefer` | Claim an existing opt-in for an explicitly selected task, or recover the pairing after an interrupted claim. Never creates a Factory task. |
| `claim` | `id`, `revision` | Claim an unowned opt-in. Only the winning request can propose `CreateTask`. |
| `publish` | `task` | Create an opted-in Board card for an approved, unlinked Factory task. |
| `sync` | `id`, `revision`, `task` | Compare a bound pair with the last acknowledged fields. |
| `ack` | Returned `ack` object plus fresh `task` | Confirm the link and fields after readback. A changed revision or mismatched readback stops the write. |

Build `task` from `ReadTask`: `id`, single-line `title` (up to 160 characters), `status`, and `assignee` from `fields.boardAssignee` (empty string if unset). Include `cardId` only when you verified the exact link `https://HOST/#board?card=ROOT` on the task. Never pass notes, unrelated links, session information, or the full task response. Human handles are metadata, not agent assignments. `todo`, `in_progress`, `in_review`, `done`, and `canceled` map to the corresponding Board statuses. **Blocked** has no Factory equivalent and needs review.

Before pairing legacy milestones, approve each root ID and task ID together. A title prefix is not a binding. Check for an existing exact link in Factory and an existing binding on Board before creating anything. Never infer permission to perform the work described in a title.

## Verify a change

Only act on a fresh `--apply` proposal. Check the task again before `UpdateTask`. Preserve unrelated fields, notes, and links. `VerifyTask` means read only. Use the official task tools, not a shell command generated from text. After the mutation, read the task and check its ID, unique canonical link, title, status, and assignment. Submit the proposal's `ack` object with the actual `task` projection:

```json
{"action":"ack","workstreamId":"team-a","id":"msg_11111111-1111-4111-8111-111111111111_1","revision":"33333333-3333-4333-8333-333333333333","proof":"<proof from the proposal>","task":{"id":"TASK-1","title":"Verify checkout","status":"todo","assignee":"","cardId":"msg_11111111-1111-4111-8111-111111111111_1"}}
```

The proof checks consistency, not identity. The helper can't inspect the task tools or independently attest to the supplied readback. A successful `Synced` result requires a second Board read. A subsequent `sync` with the same fields should return `Unchanged`.

If only one side changed a field, that change carries over. Independent edits merge. Different changes to the same field produce `Conflict`. After comparing both records, obtain approval to use the complete `board` or `factory` projection and repeat `sync` on the flagged card's newest revision with `prefer` set to that side. Never delete a missing record or silently recreate it.

After a disconnect or unknown write result, list both sides again. Recover a claimed card using `pair` with the verified task and URL. If the Board already stores the task ID, use `sync` instead. If you can't establish whether a task was created, leave it pending and request review. Don't replay a create.

Run the isolated checks from the checkout with `node --import tsx --test factory/sync.test.mjs`. These use a local Board and a simulated signed-in tab, not the private deployment.
