import type { IncomingMessage, ServerResponse } from 'node:http';
import { authorize } from './auth.js';
import { openStore, type Store } from './storage.js';

export class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

const limit = 4_000_000;

export async function body(req: IncomingMessage): Promise<Buffer> {
  const tooLarge = new HttpError(413, `Maximum upload size is ${limit} bytes`);
  if (Number(req.headers['content-length']) > limit) throw tooLarge;
  if ('body' in req && Buffer.isBuffer(req.body)) {
    if (req.body.length > limit) throw tooLarge;
    return req.body;
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw tooLarge;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export async function jsonBody(req: IncomingMessage): Promise<unknown> {
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? '')) {
    throw new HttpError(415, 'Expected application/json');
  }
  try {
    // Vercel exposes parsed JSON lazily; Connect gives us the raw stream.
    if ('body' in req) {
      const parsed = req.body;
      if (Number(req.headers['content-length']) > limit ||
          Buffer.byteLength(JSON.stringify(parsed) ?? '') > limit) {
        throw new HttpError(413, `Maximum upload size is ${limit} bytes`);
      }
      return parsed;
    }
    return JSON.parse((await body(req)).toString());
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(400, 'Invalid JSON');
  }
}

export function json(res: ServerResponse, value: unknown, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(value));
}

type Handler = (req: IncomingMessage, res: ServerResponse, store: Store) => Promise<void>;

export function endpoint(methods: { read?: Handler; upload?: Handler; write?: Handler }) {
  return async (req: IncomingMessage, res: ServerResponse) => {
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    try {
      const action = req.method === 'GET' ? 'read' : methods.upload ? 'upload' : 'write';
      const handler = methods[action];
      if (!handler || (req.method !== 'POST' && req.method !== 'GET')) {
        throw new HttpError(405, 'Method not allowed');
      }
      const status = authorize(req, action);
      if (status !== 200) throw new HttpError(status, status === 503 ? 'Access not configured' : 'Access denied');
      await handler(req, res, openStore());
    } catch (error) {
      if (res.headersSent) return res.destroy();
      if (error instanceof HttpError) return json(res, { error: error.message }, error.status);
      json(res, { error: 'Storage unavailable' }, 503);
    }
  };
}
