import type { IncomingMessage } from 'node:http';

// The launcher and Next's bundled API handlers have separate module instances.
const marker = Symbol.for('e2e-flow.loopback');
type LocalRequest = IncomingMessage & { [marker]?: string };

function loopback(req: IncomingMessage) {
  const address = req.socket.remoteAddress;
  return (address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1') &&
    /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(req.headers.host ?? '');
}

export function markDevRequest(req: LocalRequest) {
  // Reject proxy traffic before Next fills in its own forwarded headers.
  if (!loopback(req) || Object.keys(req.headers).some(name =>
    name === 'forwarded' || name === 'x-real-ip' || name.startsWith('x-forwarded-'))) return false;
  req[marker] = req.headers.host;
  return true;
}

export function isLocalRequest(req: LocalRequest) {
  return loopback(req) && req[marker] === req.headers.host;
}
