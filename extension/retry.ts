import { runIdSchema } from '../shared/schema.ts'
import { isGuidedBundle } from './connection.ts'
import { boardWarning, settings, root, upload, uploadGuided, reason } from './upload.ts'

export async function retry(runId: string, command?: string): Promise<number> {
  let retryCommand = command ?? 'e2e-flow retry'
  try {
    const id = runIdSchema.parse(runId)
    const dir = `${root}/${id}`
    const cwd = process.cwd()
    const guided = await isGuidedBundle(id, dir)
    retryCommand = command ?? (guided ? 'npx --no-install e2e-flow retry' : 'e2e-flow retry')
    const { boardPending, url, receiptError } = guided
      ? await uploadGuided(dir, cwd, AbortSignal.timeout(60_000), id)
      : await upload(dir, await settings(), AbortSignal.timeout(60_000), id)
    if (url) console.log(`Run: ${url}`)
    if (receiptError) {
      console.error(`Receipt storage failed: ${receiptError}`)
    }
    if (boardPending) {
      console.warn(boardWarning(id, retryCommand))
      return 1
    }
    if (receiptError) {
      return 1
    }
    console.log(`Uploaded ${id}`)
    return 0
  } catch (error) {
    console.error(`Upload failed: ${reason(error)}. Bundle retained. Usage: ${retryCommand} RUN_ID`)
    return 1
  }
}

if (import.meta.main) process.exitCode = await retry(process.argv[2], 'node --import tsx extension/retry.ts')
