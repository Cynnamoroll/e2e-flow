import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';

const localRequests = new WeakSet<IncomingMessage>();

export function markDevRequest(req: IncomingMessage) {
  localRequests.add(req);
}

function loopback(req: IncomingMessage) {
  const address = req.socket.remoteAddress;
  return (
    (address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1') &&
    /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(req.headers.host ?? '') &&
    !req.headers['x-forwarded-for'] &&
    !req.headers['x-forwarded-host']
  );
}

export function authorize(req: IncomingMessage, action: 'read' | 'write' | 'upload') {
  const hosted = process.env.VERCEL === '1';
  if (hosted) {
    // Vercel Authentication is the identity boundary, not a caller-supplied header.
    if (process.env.E2E_FLOW_PROTECTED !== '1') return 503;
  } else if (!localRequests.has(req) || !loopback(req)) {
    return 403;
  }

  const origin = `${hosted ? 'https' : 'http'}://${req.headers.host}`;
  if (
    (req.headers.origin !== undefined && req.headers.origin !== origin) ||
    (req.headers['sec-fetch-site'] && !['same-origin', 'none'].includes(req.headers['sec-fetch-site']))
  ) return 403;

  if (action === 'upload') {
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
