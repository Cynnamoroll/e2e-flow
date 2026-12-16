import { timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { id, request } from './protocol.mjs';

async function read(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.byteLength;
    if (size > 224 * 1024) return;
    chunks.push(chunk);
  }
  try {
    return request.parse(JSON.parse(new TextDecoder('utf8', { fatal: true }).decode(Buffer.concat(chunks))));
  } catch {
    return;
  }
}

export function service(token, jobs) {
  const expected = Buffer.from(`Bearer ${token}`);
  return createServer({ requestTimeout: 15_000 }, async (req, res) => {
    function send(code, data = {}) {
      res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify(data));
    }
    try {
      const supplied = Buffer.from(req.headers.authorization ?? '');
      if (req.headers.origin || expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) {
        return send(401);
      }
      const job = id.safeParse(/^\/jobs\/([^/]+)$/.exec(req.url)?.[1]);
      if (!job.success) return send(404);
      if (req.method === 'GET') return send(200, await jobs.status(job.data));
      if (req.method === 'DELETE') return send(200, await jobs.cancel(job.data));
      if (req.method !== 'POST') return send(405);
      if (req.headers['content-type'] !== 'application/json') return send(415);
      const input = await read(req);
      if (!input || input.id !== job.data || JSON.stringify(input).includes(token)) return send(400);
      send(200, await jobs.start(input));
    } catch {
      send(503);
    }
  });
}
