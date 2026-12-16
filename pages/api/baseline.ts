import { baselineSchema, encode, readRun, runKey } from '../../server/history.ts';
import { endpoint, HttpError, json, jsonBody } from '../../server/http.ts';
import { hasComparisonScope } from '../../shared/scope.ts';

export const config = { api: { bodyParser: false } };

export default endpoint({
  async write(req, res, store) {
    const result = baselineSchema.safeParse(await jsonBody(req));
    if (!result.success) throw new HttpError(400, 'Expected a run ID');
    const run = await readRun(store, runKey(result.data.runId));
    if (!hasComparisonScope(run)) {
      throw new HttpError(422, 'Run has no recorded browser and viewport, so it cannot be a baseline');
    }
    await store.setBaseline(encode(result.data));
    json(res, { baselineId: result.data.runId });
  },
});
