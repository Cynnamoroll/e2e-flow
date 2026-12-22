import { Zip, ZipPassThrough } from 'fflate';
import { assetKey, readAsset } from '../../server/assets.ts';
import { encode, history, readBaselineRecord, runKey, screenshots } from '../../server/history.ts';
import { endpoint } from '../../server/http.ts';
import { baselineKey } from '../../server/storage.ts';

export const config = { api: { bodyParser: false, responseLimit: false } };

export default endpoint({
  async read(_req, res, store) {
    const { runs, baselineId } = await history(store);
    const baselineRecord = baselineId ? await readBaselineRecord(store) : null;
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
    if (baselineRecord) {
      const multiScope = !!baselineRecord.byScope && Object.keys(baselineRecord.byScope).length > 1;
      add(baselineKey, encode(multiScope ? baselineRecord : { runId: baselineRecord.runId }));
    }
    zip.end();
  },
});
