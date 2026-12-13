# Private run sync

The runner sends PNG screenshots first, then publishes a [version 1 run](../shared/schema.ts). The dashboard only lists published runs. Uploading a run never changes the approved baseline.

## Validate locally

Run `npm run test:sync` in the checkout with dependencies installed. It creates synthetic data and temporary credentials, tests the HTTP routes, restores an exported ZIP, and removes the temporary store. It doesn't contact Vercel.

For a local runner and dashboard, create a private, untracked `.env.local` in the working directory of each process. Restrict the file to your user (`chmod 600 .env.local`). Set `E2E_FLOW_URL` to `http://127.0.0.1:5173` and set `E2E_FLOW_UPLOAD_TOKEN` to the same random secret on both sides. Generate at least 32 random bytes in a password manager. Never use a `VITE_` prefix. Shell variables take precedence. Restart `npm run dev` after changes.

Local readers and editors are trusted processes on your computer. The API requires Vite's development middleware, a loopback peer and host, and no forwarding headers. Don't expose Vite through a tunnel or proxy. Use synthetic fixtures, mask sensitive fields **before** capture, and review screenshot content, names, URLs, and failure text before syncing. The server checks PNG headers and byte hashes, not what appears in the image.

## Configure a private deployment

1. Follow the [private hosting instructions](../README.md#host-privately-on-vercel). Require Vercel Authentication on **All Deployments** before deploying. Disable share links. `E2E_FLOW_PROTECTED=1` records that you verified protection. It does **not** authenticate viewers or detect later changes to Vercel settings. Check anonymous access on every domain after deployment.
2. In the isolated project, choose **Storage → Create Storage → Blob → Continue → Private**. Connect only the intended environment. The [Blob SDK](https://vercel.com/docs/vercel-blob/private-storage) uses the project's rotating OIDC identity and `BLOB_STORE_ID`. If the connection supplies `BLOB_READ_WRITE_TOKEN` instead, keep it on the server. Vercel never falls back to the local store.
3. Configure a separate hosted `E2E_FLOW_UPLOAD_TOKEN` as a sensitive server variable and in the trusted runner's secret store. Set `E2E_FLOW_URL` to the protected HTTPS origin. For [Vercel automation access](https://vercel.com/docs/deployment-protection/methods-to-bypass-deployment-protection/protection-bypass-automation), set `VERCEL_AUTOMATION_BYPASS_SECRET` on the runner and pin `E2E_FLOW_TRUSTED_HOST` to the exact host, without the scheme or path. The bypass secret grants project-wide access. Never share it with untrusted jobs or put it in a URL. The API still requires the upload token.

## API and recovery

| Request | Access and behavior |
| --- | --- |
| `POST /api/asset?hash=<sha256>` | Upload token. Send raw PNG bytes as `application/octet-stream`. Use lowercase hex SHA-256. Identical screenshots share a file. |
| `POST /api/runs` | Upload token. Send `application/json`. The server verifies each referenced screenshot before accepting the immutable run. Retry identical data with the same ID. |
| `GET /api/runs` | Team access. Returns `{ runs, baselineId }`, newest first. Before approval, `baselineId` is `null`. |
| `GET /api/asset?hash=<sha256>` | Team access. Returns a hash-verified PNG. |
| `POST /api/baseline` | Team access. Send `{ "runId": "checkout-1" }` as JSON from the same origin to approve an existing run. |
| `GET /api/export` | Team access. Downloads a ZIP of published runs, referenced images, and the current approval, if any. It excludes Board data and unpublished assets. |

Uploads use the `Authorization: Bearer` header. Each PNG and each JSON body must fit within 4,000,000 bytes, below the [default function limit](https://vercel.com/docs/functions/limitations#request-body-size). For `413`, reduce the captured area or run size and capture again. For `404` during publication, resend the missing assets first. For `409`, don't overwrite the existing run. For `503`, check deployment protection, credentials, and storage availability. Retry a retained bundle from the runner's working directory with `npm run retry -- RUN_ID`.

## Move history off Vercel

1. Select **Export** in the dashboard. Store the ZIP privately. Extract it to a new, empty directory outside the checkout.
2. Confirm `runs/<id>.json` and `assets/<hash>.png` are directly under that directory when present. `baseline.json` contains the approved `runId` if you selected one.
3. Point `E2E_FLOW_STORE_DIR` at the extracted directory and restart `npm run dev` without Vercel environment variables. Check the run list, baseline, and screenshots before retiring the old store.

Run `node server/verify-functions.mjs` to compile the five Functions locally using the installed Vercel builder. It copies dependencies to a temporary directory and checks emitted handlers without deploying. This doesn't verify hosted routing or Vercel Authentication.
