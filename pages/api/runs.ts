import { runSchema } from '../../shared/schema.ts';
import { readAsset } from '../../server/assets.ts';
import { publishRun } from '../../server/bug-delivery.ts';
import { encode, history, screenshots } from '../../server/history.ts';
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
    const extra = result.baselinesByScope ? `,"baselinesByScope":${JSON.stringify(result.baselinesByScope)}` : '';
    res.end(`],"baselineId":${JSON.stringify(result.baselineId)}${extra}}`);
  },
  async upload(req, res, store, signedBytes) {
    const result = runSchema.safeParse(await jsonBody(req, signedBytes));
    if (!result.success) throw new HttpError(400, 'Invalid run manifest');
    const run = result.data;
    for (const hash of screenshots([run])) await readAsset(store, hash);
    const receipt = await publishRun(store, run);
    if (!receipt) throw new HttpError(409, 'A different manifest already uses this run ID');
    json(res, receipt);
  },
});
