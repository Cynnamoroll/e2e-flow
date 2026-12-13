import { baselineSchema, encode, readRun, runKey } from '../../server/history.ts';
import { endpoint, HttpError, json, jsonBody } from '../../server/http.ts';

export const config = { api: { bodyParser: false } };

export default endpoint({
  async write(req, res, store) {
    const result = baselineSchema.safeParse(await jsonBody(req));
    if (!result.success) throw new HttpError(400, 'Expected a run ID');
    await readRun(store, runKey(result.data.runId));
    await store.setBaseline(encode(result.data));
    json(res, { baselineId: result.data.runId });
  },
});
