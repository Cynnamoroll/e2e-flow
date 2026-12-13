import { Zip, ZipPassThrough } from 'fflate';
import { assetKey, readAsset } from '../server/assets.js';
import { encode, history, runKey, screenshots } from '../server/history.js';
import { endpoint } from '../server/http.js';
import { baselineKey } from '../server/storage.js';

export const config = { supportsResponseStreaming: true };

export default endpoint({
  async read(_req, res, store) {
    const { runs, baselineId } = await history(store);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="e2e-flow.zip"');
    const zip = new Zip((error, bytes, final) => {
      if (error) throw error;
      if (final) res.end(bytes);
      else res.write(bytes);
    });
    function add(key: string, bytes: Buffer) {
      const entry = new ZipPassThrough(key);
      zip.add(entry);
      entry.push(bytes, true);
    }
    for (const hash of screenshots(runs)) add(assetKey(hash), await readAsset(store, hash));
    for (const run of runs) add(runKey(run.id), encode(run));
    if (baselineId) add(baselineKey, encode({ runId: baselineId }));
    zip.end();
  },
});
