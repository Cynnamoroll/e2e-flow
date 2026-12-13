import { createHash } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { HttpError } from './http.js';
import type { Store } from './storage.js';

export const hashPattern = /^[0-9a-f]{64}$/;
const pngSignature = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');

export function assetHash(req: IncomingMessage) {
  const values = new URL(req.url ?? '/', 'http://localhost').searchParams.getAll('hash');
  if (values.length !== 1 || !hashPattern.test(values[0])) {
    throw new HttpError(400, 'Expected a lowercase SHA-256 hash');
  }
  return values[0];
}

export function assetKey(hash: string) {
  if (!hashPattern.test(hash)) throw new HttpError(400, 'Invalid asset hash');
  return `assets/${hash}.png`;
}

export function checkAsset(hash: string, bytes: Buffer) {
  if (bytes.length < 45 || !bytes.subarray(0, 16).equals(pngSignature)) {
    throw new HttpError(415, 'Expected a PNG screenshot');
  }
  if (createHash('sha256').update(bytes).digest('hex') !== hash) {
    throw new HttpError(422, 'Screenshot hash mismatch');
  }
}

export async function readAsset(store: Store, hash: string) {
  const bytes = await store.read(assetKey(hash));
  if (!bytes) throw new HttpError(404, 'Screenshot missing');
  checkAsset(hash, bytes);
  return bytes;
}
