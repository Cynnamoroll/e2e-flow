import { z } from 'zod';
import type { ModelRequest, ModelResult, Provider, Service } from './contracts.ts';

const idSchema = z.uuidv4();
const text = (bytes: number) => z.string().min(1).max(bytes)
  .refine(value => !value.includes('\0') && Buffer.byteLength(value) <= bytes && Buffer.from(value).toString() === value);
const path = text(256);
const tokens = z.int().positive().max(32768);
const request = z.strictObject({
  id: idSchema, model: text(128), inputTokens: tokens, outputTokens: tokens.max(8192),
  seconds: z.int().positive().max(600), context: text(1024),
  files: z.array(z.strictObject({ path, text: text(8192) })).min(1).max(4),
});
const edit = z.strictObject({ path, before: text(4096), after: text(4096) });
const response = z.discriminatedUnion('state', [
  z.strictObject({ id: idSchema, state: z.enum(['pending', 'missing', 'failed', 'cancelled']) }),
  z.strictObject({
    id: idSchema, state: z.literal('complete'),
    result: z.strictObject({
      patch: z.strictObject({ edits: z.array(edit).min(1).max(4) }),
      usage: z.strictObject({ inputTokens: tokens, outputTokens: tokens.max(8192) }),
    }),
  }),
]);

async function read(res: Response) {
  if (!res.ok || !res.body || !/^application\/json(?:;|$)/i.test(res.headers.get('content-type') ?? '')) {
    await res.body?.cancel();
    throw new Error();
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 224 * 1024) {
      await reader.cancel();
      throw new Error();
    }
    chunks.push(value);
  }
  return response.parse(JSON.parse(new TextDecoder('utf8', { fatal: true }).decode(Buffer.concat(chunks))));
}

export function eve({ url, token }: Service): Provider<ModelRequest, ModelResult> {
  const port = /^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})\/?$/.exec(url)?.[1];
  if (!port || Number(port) > 65535 || !/^[!-~]{32,512}$/.test(token)) {
    throw new Error('Expected a loopback Eve endpoint and private service token.');
  }
  async function send(method: 'POST' | 'GET' | 'DELETE', id: string, signal: AbortSignal, input?: ModelRequest) {
    try {
      idSchema.parse(id);
      signal.throwIfAborted();
      const res = await fetch(new URL(`/jobs/${id}`, url), {
        method, signal, redirect: 'error',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: input && JSON.stringify(request.parse(input)),
      });
      const { id: jobId, ...job } = await read(res);
      if (jobId !== id || (method === 'POST' && job.state === 'missing')) throw new Error();
      return job;
    } catch {
      throw new Error('Could not confirm Eve job status.');
    }
  }
  return {
    start: (input, signal) => send('POST', input.id, signal, input),
    status: (id, signal) => send('GET', id, signal),
    async cancel(id, signal) { await send('DELETE', id, signal); },
  };
}
