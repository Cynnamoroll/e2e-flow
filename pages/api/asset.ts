import { assetHash, assetKey, checkAsset, readAsset } from '../../server/assets.ts';
import { body, endpoint, json } from '../../server/http.ts';

export const config = { api: { bodyParser: false } };

export default endpoint({
  async read(req, res, store) {
    const bytes = await readAsset(store, assetHash(req));
    res.writeHead(200, { 'Content-Type': 'image/png' });
    res.end(bytes);
  },
  async upload(req, res, store, signedBytes) {
    const hash = assetHash(req);
    const bytes = signedBytes ?? await body(req);
    checkAsset(hash, bytes);
    const key = assetKey(hash);
    const created = !(await store.read(key)) && await store.create(key, bytes);
    if (!created) await readAsset(store, hash);
    json(res, { hash, created });
  },
});
