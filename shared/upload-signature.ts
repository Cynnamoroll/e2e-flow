import { createHash } from 'node:crypto'

export const uploadLifetimeSeconds = 60

export function uploadMessage(publicKey: string, origin: string, method: string, path: string, bytes: Buffer, expires: number) {
  const hash = createHash('sha256').update(bytes).digest('hex')
  return Buffer.from(JSON.stringify(['e2e-flow-upload-v1', publicKey, origin, method, path, hash, expires]))
}
