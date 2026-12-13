import { existsSync, readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { parseEnv } from 'node:util';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { markDevRequest } from './auth.js';
import { HttpError, json, jsonBody } from './http.js';

if ((!process.env.E2E_FLOW_UPLOAD_TOKEN || !process.env.E2E_FLOW_STORE_DIR) && existsSync('.env.local')) {
  const env = parseEnv(readFileSync('.env.local', 'utf8'));
  for (const key of ['E2E_FLOW_UPLOAD_TOKEN', 'E2E_FLOW_STORE_DIR']) {
    if (env[key]) process.env[key] ??= env[key];
  }
}

const routes = {
  '/api/asset': () => import('../api/asset.js'),
  '/api/baseline': () => import('../api/baseline.js'),
  '/api/export': () => import('../api/export.js'),
  '/api/runs': () => import('../api/runs.js'),
  '/api/board': async () => {
    const { default: board } = await import('../api/board.js');
    return {
      async default(req: IncomingMessage, res: ServerResponse) {
        const request = req as VercelRequest;
        const response = res as VercelResponse;
        response.status = status => {
          response.statusCode = status;
          return response;
        };
        response.json = value => {
          json(res, value, response.statusCode);
          return response;
        };
        if (req.method === 'POST') request.body = await jsonBody(req);
        await board(request, response);
      },
    };
  },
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
  } catch (error) {
    if (res.headersSent) return res.destroy();
    if (error instanceof HttpError) return json(res, { error: error.message }, error.status);
    res.writeHead(503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ error: 'API unavailable' }));
  }
}
