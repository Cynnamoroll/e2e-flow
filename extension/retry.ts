import { runIdSchema } from '../shared/schema.ts'
import { boardWarning, settings, root, upload, reason } from './upload.ts'

export async function retry(runId: string, command = 'e2e-flow retry'): Promise<number> {
  try {
    const id = runIdSchema.parse(runId)
    const { boardPending, url } = await upload(`${root}/${id}`, await settings(), AbortSignal.timeout(60_000), id)
    if (url) console.log(`Run: ${url}`)
    if (boardPending) {
      console.warn(boardWarning(id, command))
      return 1
    }
    console.log(`Uploaded ${id}`)
    return 0
  } catch (error) {
    console.error(`Upload failed: ${reason(error)}. Bundle retained. Usage: ${command} RUN_ID`)
    return 1
  }
}

if (import.meta.main) process.exitCode = await retry(process.argv[2], 'node --import tsx extension/retry.ts')
