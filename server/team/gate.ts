import type { IncomingMessage, ServerResponse } from 'node:http';
import { teamRequest, type TeamRequest } from './context.ts';
import type { Workspace } from './identity.ts';

const page = /^\/p\/([a-z][a-z0-9-]{0,47})$/;
const projectApi = /^\/api\/p\/([a-z][a-z0-9-]{0,47})(\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*)$/;

export function projectRoute(url: string) {
  const [pathname] = url.split('?', 1);
  const match = projectApi.exec(pathname);
  if (!match) return;
  return { project: match[1], path: match[2], query: new URLSearchParams(url.slice(pathname.length)) };
}

export function privateHeaders(res: ServerResponse) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'DENY');
}

export function teamGateway(origin: string, workspace: Workspace,
  next: (req: IncomingMessage, res: ServerResponse) => Promise<unknown>) {
  const host = new URL(origin).host;
  return async (req: IncomingMessage, res: ServerResponse) => {
    const deny = (status: number) => {
      if (res.headersSent) return res.destroy();
      privateHeaders(res);
      res.writeHead(status).end();
    };
    try {
      const { headers, method, url } = req;
      if (headers.host !== host || req.headersDistinct.host?.length !== 1 ||
        (req.headersDistinct.authorization?.length ?? 0) > 1 ||
        !url || !url.startsWith('/') || url.startsWith('//') ||
        url.includes('#') || url.includes('\\') ||
        Object.keys(headers).some(name => name === 'forwarded' || name === 'x-real-ip' ||
          name.startsWith('x-forwarded-') || name.startsWith('x-middleware-') ||
          name === 'x-vercel-protection-bypass' || name === 'next-action' ||
          name === 'x-matched-path' || name === 'x-invoke-path' || name === 'x-now-route-matches')) return deny(403);
      if (method !== 'GET' && method !== 'POST' && method !== 'HEAD') return deny(405);
      const [pathname] = url.split('?', 1);
      // App Router names dynamic chunks after their encoded [parameter] directories.
      if (/^\/_next\/static\/(?:[a-z0-9_.\/[\]-]|%5b|%5d)+$/i.test(pathname) && !pathname.includes('..') ||
        pathname === '/flow-mark.svg' || pathname === '/icon.svg') {
        if (method === 'POST') return deny(405);
        return await next(req, res);
      }
      privateHeaders(res);
      const api = pathname === '/api/session' || projectApi.test(pathname);
      const project = page.exec(pathname)?.[1];
      if (!api && pathname !== '/' && !project) return deny(404);
      if (api && (headers.origin !== undefined && headers.origin !== origin ||
        headers['sec-fetch-site'] && !['same-origin', 'none'].includes(headers['sec-fetch-site']))) return deny(403);
      if (!api) {
        if (method === 'POST' || headers.authorization) return deny(403);
        if (project) {
          const session = workspace.session(headers.cookie);
          if (!session) {
            res.writeHead(303, { Location: `/?project=${project}` }).end();
            return;
          }
          if (!session.projects.some(p => p.slug === project)) return deny(403);
        }
      }
      // Preserve the exact request target for signatures before Next adds route parameters.
      const context: TeamRequest = { req, origin, workspace, url };
      await teamRequest.run(context, () => next(req, res));
    } catch {
      deny(503);
    }
  };
}
