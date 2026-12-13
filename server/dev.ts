import type { IncomingMessage, ServerResponse } from 'node:http';
import { markDevRequest } from './local.ts';

// Isolated HTTP harness for the reporter pilot and sync tests, never a dashboard server.
const routes = {
  '/api/asset': () => import('../pages/api/asset.ts'),
  '/api/baseline': () => import('../pages/api/baseline.ts'),
  '/api/export': () => import('../pages/api/export.ts'),
  '/api/runs': () => import('../pages/api/runs.ts'),
};

export default async function dev(req: IncomingMessage, res: ServerResponse, next: () => void) {
  const path = req.url?.split('?')[0] ?? '';
  if (!path.startsWith('/api/')) return next();
  if (!Object.hasOwn(routes, path)) {
    res.writeHead(404).end();
    return;
  }
  try {
    markDevRequest(req);
    const { default: handler } = await routes[path as keyof typeof routes]();
    await handler(req, res);
  } catch {
    if (res.headersSent) return res.destroy();
    res.writeHead(503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ error: 'API unavailable' }));
  }
}
