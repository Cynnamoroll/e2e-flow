import { runSchema } from '../../shared/schema.ts';
import { readAsset } from '../../server/assets.ts';
import { encode, history, runKey, screenshots } from '../../server/history.ts';
import { endpoint, HttpError, json, jsonBody } from '../../server/http.ts';

export const config = { api: { bodyParser: false, responseLimit: false } };

export default endpoint({
  async read(_req, res, store) {
    const result = await history(store);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.write('{"runs":[');
    for (const [index, run] of result.runs.entries()) {
      if (index) res.write(',');
      res.write(encode(run));
    }
    res.end(`],"baselineId":${JSON.stringify(result.baselineId)}}`);
  },
  async upload(req, res, store, signedBytes) {
    const result = runSchema.safeParse(await jsonBody(req, signedBytes));
    if (!result.success) throw new HttpError(400, 'Invalid run manifest');
    const run = result.data;
    for (const hash of screenshots([run])) await readAsset(store, hash);
    const key = runKey(run.id);
    const bytes = encode(run);
    const created = await store.create(key, bytes);
    if (!created && !(await store.read(key))?.equals(bytes)) {
      throw new HttpError(409, 'A different manifest already uses this run ID');
    }
    json(res, { runId: run.id, created });
  },
});
