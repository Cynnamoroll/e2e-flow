# Private run sync

The runner sends PNG screenshots first, then publishes a [version 1 run](../shared/schema.ts). The dashboard only lists published runs. Uploading a run never changes the approved baseline.

## Validate locally

Run `npm run test:sync` in the checkout with dependencies installed. It creates synthetic data and temporary credentials, tests the HTTP routes, restores an exported ZIP, and removes the temporary store. It doesn't contact Vercel.

For a local runner and dashboard, create a private, untracked `.env.local` in the working directory of each process. Restrict the file to your user (`chmod 600 .env.local`). Set `E2E_FLOW_URL` to `http://127.0.0.1:5173` and set `E2E_FLOW_UPLOAD_TOKEN` to the same random secret on both sides. Generate at least 32 random bytes in a password manager. Never use a `NEXT_PUBLIC_` prefix. Shell variables take precedence. Restart `npm run dev` after changes.

Use `npm run dev` or `npm run build` followed by `npm start`. Both start scripts use `server/start.mjs`, which binds to `127.0.0.1` and rejects forwarding headers before Next.js adds its own. Use `-- --port 5174` to change the port. Direct `next start` doesn't provide this local trust boundary and local API requests will fail. Other local processes are trusted. Don't expose the server through a tunnel or proxy. Use synthetic fixtures, mask sensitive fields **before** capture, and review screenshot content, names, URLs, and failure text before syncing. The server checks PNG headers and byte hashes, not what appears in the image.

## Configure a private deployment

1. Follow the [private hosting instructions](../README.md#host-privately-on-vercel). Require Vercel Authentication on **All Deployments** before deploying. Disable share links. `E2E_FLOW_PROTECTED=1` records that you verified protection. It does **not** authenticate viewers or detect later changes to Vercel settings. Check anonymous access on every domain after deployment.
2. In the isolated project, choose **Storage → Create Storage → Blob → Continue → Private**. Connect only the intended environment. The [Blob SDK](https://vercel.com/docs/vercel-blob/private-storage) uses the project's rotating OIDC identity and `BLOB_STORE_ID`. If the connection supplies `BLOB_READ_WRITE_TOKEN` instead, keep it on the server. Vercel never falls back to the local store.
3. Configure signed uploads below. For [Vercel automation access](https://vercel.com/docs/deployment-protection/methods-to-bypass-deployment-protection/protection-bypass-automation), set `VERCEL_AUTOMATION_BYPASS_SECRET` on the trusted runner. This separate project-wide secret gets the request through deployment protection. It does not authorize the upload. Never share it with untrusted jobs or put it in a URL.

### Signed uploads

Use one Ed25519 key pair per project and environment. Generate it in a new owner-only directory outside your repository on a trusted POSIX runner. This example uses OpenSSL and writes both files without printing either key:

```sh
umask 077
keydir=$(mktemp -d "$HOME/.flow-upload.XXXXXXXX") &&
openssl genpkey -algorithm ED25519 -out "$keydir/signing.pem" &&
openssl pkey -in "$keydir/signing.pem" -pubout -outform DER -out "$keydir/public.der" &&
openssl base64 -A -in "$keydir/public.der" -out "$keydir/verification.spki"
```

- **Server:** Configure `E2E_FLOW_UPLOAD_PUBLIC_KEY` with the single-line base64 SPKI from `verification.spki`, only in the intended environment. Keep [system environment variables](https://vercel.com/docs/environment-variables/system-environment-variables#VERCEL_URL) enabled. Redeploy after changing the key.
- **Runner:** Set `E2E_FLOW_UPLOAD_PRIVATE_KEY_FILE` to the absolute path of `signing.pem`. Keep it at `0600` or `0400`, owned by the runner and not linked. Never put this key in Vercel, a repository, logs, or a bundle. Pin `E2E_FLOW_URL` to the verified deployment's HTTPS origin and `E2E_FLOW_TRUSTED_HOST` to the exact hostname from `VERCEL_URL`. A production alias or custom domain won't work for signing. Update both after each deployment.
- **Rotation:** Provision a new pair, update the public key, redeploy, and switch the runner key and destination together. Retire older deployments that still trust the old key. Rotate automation credentials separately.

The runner signs a JSON array containing `e2e-flow-upload-v1`, the public key, origin, method, exact path and query, lowercase SHA-256 of the original bytes, and expiration in Unix seconds. Each signature lasts at most 60 seconds. Keep both clocks synchronized. A retry within that window can repeat the identical request, but can't replace a screenshot or manifest. Neither signatures nor bearer tokens grant reads, baseline edits, or Board access.

Existing installations without `E2E_FLOW_UPLOAD_PUBLIC_KEY` can still set `E2E_FLOW_UPLOAD_TOKEN` as a server Secret and on the runner. With a public key configured, the server rejects bearer uploads even if the key is invalid.

## API and recovery

| Request | Access and behavior |
| --- | --- |
| `POST /api/asset?hash=<sha256>` | Upload authorization. Send raw PNG bytes as `application/octet-stream`. Use lowercase hex SHA-256. Identical screenshots share a file. |
| `POST /api/runs` | Upload authorization. Send JSON bytes as `application/octet-stream` when signed, `application/json` for bearer uploads. The server verifies each referenced screenshot before accepting the immutable run. Retry identical data with the same ID. |
| `GET /api/runs` | Team access. Returns `{ runs, baselineId }`, newest first. Before approval, `baselineId` is `null`. |
| `GET /api/asset?hash=<sha256>` | Team access. Returns a hash-verified PNG. |
| `POST /api/baseline` | Team access. Send `{ "runId": "checkout-1" }` as JSON from the same origin to approve an existing run. |
| `GET /api/export` | Team access. Downloads a ZIP of published runs, referenced images, and the current approval, if any. It excludes Board data and unpublished assets. |

Each PNG and JSON body must fit within 4,000,000 bytes, below the [default function limit](https://vercel.com/docs/functions/limitations#request-body-size). For `413`, reduce the captured area or run size and capture again. For `404` during publication, resend the missing assets first. For `409`, don't overwrite the existing run. For `503`, check deployment protection, credentials, and storage availability. Retry a retained bundle from the runner's working directory with `npm run retry -- RUN_ID`.

## Move history off Vercel

1. Select **Export** in the dashboard. Store the ZIP privately. Extract it to a new, empty directory outside the checkout.
2. Confirm `runs/<id>.json` and `assets/<hash>.png` are directly under that directory when present. `baseline.json` contains the approved `runId` if you selected one.
3. Point `E2E_FLOW_STORE_DIR` at the extracted directory and restart `npm run dev` without Vercel environment variables. Check the run list, baseline, and screenshots before retiring the old store.

After `npm run build`, run `node server/verify-next.mjs` to check all five Pages API routes in a local production instance with temporary run and Board directories. This exercises signed uploads, approval, ZIP export, and Board JSON. It doesn't deploy or verify Vercel Authentication.
