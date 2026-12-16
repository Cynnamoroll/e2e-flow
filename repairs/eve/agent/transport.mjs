import { DatabaseSync } from 'node:sqlite';

export function gatewayFetch(session, model, send = fetch) {
  return async (url, init) => {
    if (String(url) !== 'https://ai-gateway.vercel.sh/v4/ai/language-model' || init.method !== 'POST' ||
        new Headers(init.headers).get('ai-language-model-id') !== model || typeof init.body !== 'string') {
      throw new Error('Unexpected model request');
    }
    const body = JSON.parse(init.body);
    if (body.tools?.length !== 1 || body.tools[0].name !== 'eve__reply') throw new Error('Unexpected tools');
    const db = new DatabaseSync(process.env.EVE_LEDGER, { timeout: 2000 });
    let limits;
    try {
      // Claim before sending: even a Workflow step replay after a lost ACK may not bill twice.
      limits = db.prepare(`UPDATE jobs SET claimed = 1
        WHERE session = ? AND model = ? AND claimed = 0 AND state = 'pending' AND deadline > ?
        RETURNING deadline, inputTokens, outputTokens`).get(session, model, Date.now());
    } finally {
      db.close();
    }
    const remaining = limits?.deadline - Date.now();
    if (!(remaining > 0)) throw new Error('No remaining model request');
    body.maxOutputTokens = limits.outputTokens;
    const payload = JSON.stringify(body);
    // Bound the serialized prompt, schema and instructions before provider token usage is available.
    if (Buffer.byteLength(payload) + 1024 > limits.inputTokens) throw new Error('Prompt over budget');
    const timeout = AbortSignal.timeout(remaining);
    return send(url, {
      ...init, body: payload, redirect: 'error',
      signal: init.signal ? AbortSignal.any([timeout, init.signal]) : timeout,
    });
  };
}
