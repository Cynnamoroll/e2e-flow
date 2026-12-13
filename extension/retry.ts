import { runIdSchema } from '../shared/schema.ts'
import { boardWarning, settings, root, upload, reason } from './upload.ts'

try {
  const id = runIdSchema.parse(process.argv[2])
  const { boardPending } = await upload(`${root}/${id}`, await settings(), AbortSignal.timeout(60_000))
  if (boardPending) {
    console.warn(boardWarning(id))
    process.exitCode = 1
  } else console.log(`Uploaded ${id}`)
} catch (error) {
  console.error(`Upload failed: ${reason(error)}. Bundle retained. Usage: node --import tsx extension/retry.ts RUN_ID`)
  process.exitCode = 1
}
