import { createPublicKey, timingSafeEqual, verify } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { uploadLifetimeSeconds, uploadMessage } from '../shared/upload-signature.ts';
import { isLocalRequest } from './local.ts';
export { markDevRequest } from './local.ts';

function signedUpload(req: IncomingMessage, publicKey: string, bytes?: Buffer) {
  const deployment = process.env.VERCEL_URL;
  const hosted = process.env.VERCEL === '1';
  if (hosted && (!deployment || !/^[a-z0-9-]+\.vercel\.app$/.test(deployment))) return 503;
  if (hosted && req.headers.host !== deployment) return 403;
  const origin = hosted ? `https://${deployment}` : `http://${req.headers.host}`;
  const path = req.url ?? '';
  const match = /^Flow-v1 ([0-9]{10})\.([A-Za-z0-9_-]{86})$/.exec(req.headers.authorization ?? '');
  if (!match || !bytes || req.method !== 'POST' ||
      !/^\/api\/(?:asset\?hash=[a-f0-9]{64}|runs)$/.test(path) ||
      req.headers['content-type'] !== 'application/octet-stream') return 401;
  const expires = Number(match[1]);
  const now = Math.floor(Date.now() / 1000);
  if (expires <= now || expires > now + uploadLifetimeSeconds) return 401;
  try {
    const key = createPublicKey({ key: Buffer.from(publicKey, 'base64'), format: 'der', type: 'spki' });
    if (key.asymmetricKeyType !== 'ed25519' ||
        key.export({ type: 'spki', format: 'der' }).toString('base64') !== publicKey) return 503;
    const message = uploadMessage(publicKey, origin, req.method, path, bytes, expires);
    const signature = Buffer.from(match[2], 'base64url');
    return signature.toString('base64url') === match[2] && verify(null, message, key, signature) ? 200 : 401;
  } catch {
    return 503;
  }
}

export function authorize(req: IncomingMessage, action: 'read' | 'write' | 'upload', bytes?: Buffer) {
  const hosted = process.env.VERCEL === '1';
  if (hosted) {
    // Vercel Authentication is the identity boundary, not a caller-supplied header.
    if (process.env.E2E_FLOW_PROTECTED !== '1') return 503;
  } else if (!isLocalRequest(req)) {
    return 403;
  }

  const origin = `${hosted ? 'https' : 'http'}://${req.headers.host}`;
  if (
    (req.headers.origin !== undefined && req.headers.origin !== origin) ||
    (req.headers['sec-fetch-site'] && !['same-origin', 'none'].includes(req.headers['sec-fetch-site']))
  ) return 403;

  if (action === 'upload') {
    const publicKey = process.env.E2E_FLOW_UPLOAD_PUBLIC_KEY;
    if (publicKey !== undefined) return signedUpload(req, publicKey, bytes);
    const secret = process.env.E2E_FLOW_UPLOAD_TOKEN;
    if (!secret) return 503;
    const expected = Buffer.from(`Bearer ${secret}`);
    const actual = Buffer.from(req.headers.authorization ?? '');
    return actual.length === expected.length && timingSafeEqual(actual, expected) ? 200 : 401;
  }

  if (req.headers.authorization || req.headers['x-vercel-protection-bypass']) return 403;
  if (action === 'write' && (
    req.headers.origin !== origin ||
    !/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? '')
  )) return 403;
  return 200;
}
