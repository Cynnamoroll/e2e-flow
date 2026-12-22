import { randomUUID } from 'node:crypto';
import { link, mkdir, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { get, list, put } from '@vercel/blob';

export interface Store {
  read(key: string): Promise<Buffer | null>;
  create(key: string, bytes: Buffer): Promise<boolean>;
  setBaseline(bytes: Buffer, key?: string): Promise<void>;
  runKeys(): Promise<string[]>;
}

export const baselineKey = 'baseline.json';
export const scopedBaselineKey = (scopeHash: string) => `baselines/${scopeHash}.json`;

export function filesystem(root: string): Store {
  async function save(key: string, bytes: Buffer, replace: boolean) {
    const file = join(root, key);
    await mkdir(dirname(file), { recursive: true, mode: 0o700 });
    const temp = `${file}.${randomUUID()}.tmp`;
    await writeFile(temp, bytes, { mode: 0o600, flag: 'wx' });
    if (replace) {
      await rename(temp, file);
      return true;
    }
    try {
      // Publish complete files atomically, without overwriting a concurrent upload.
      await link(temp, file);
      return true;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'EEXIST') return false;
      throw err;
    } finally {
      await unlink(temp);
    }
  }
  return {
    async read(key) {
      try {
        return await readFile(join(root, key));
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw err;
      }
    },
    create: (key, bytes) => save(key, bytes, false),
    async setBaseline(bytes, key = baselineKey) {
      await save(key, bytes, true);
    },
    async runKeys() {
      try {
        return (await readdir(join(root, 'runs')))
          .filter(name => name.endsWith('.json'))
          .map(name => `runs/${name}`);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
        throw err;
      }
    },
  };
}

const privateOptions = { access: 'private', addRandomSuffix: false } as const;

export function privateBlob(sdk = { get, list, put }): Store {
  return {
    async read(key) {
      const useCache = key !== baselineKey && !key.startsWith('baselines/');
      let result = await sdk.get(key, { access: 'private', useCache });
      // A cached miss from before the PUT can outlive the upload receipt.
      if (!result && useCache) result = await sdk.get(key, { access: 'private', useCache: false });
      if (!result) return null;
      if (result.statusCode !== 200) throw new Error('Unexpected Blob response');
      return Buffer.from(await new Response(result.stream).arrayBuffer());
    },
    async create(key, bytes) {
      try {
        await sdk.put(key, bytes, { ...privateOptions, allowOverwrite: false });
        return true;
      } catch (error) {
        // Also handles a lost acknowledgement after a successful upload.
        if (await this.read(key)) return false;
        throw error;
      }
    },
    async setBaseline(bytes, key = baselineKey) {
      await sdk.put(key, bytes, { ...privateOptions, allowOverwrite: true });
    },
    async runKeys() {
      const keys: string[] = [];
      let cursor: string | undefined;
      do {
        const page = await sdk.list({ prefix: 'runs/', cursor });
        keys.push(...page.blobs.map(blob => blob.pathname));
        cursor = page.hasMore ? page.cursor : undefined;
      } while (cursor);
      return keys;
    },
  };
}

export function openStore(): Store {
  if (process.env.VERCEL === '1') {
    if (!process.env.BLOB_STORE_ID && !process.env.BLOB_READ_WRITE_TOKEN) {
      throw new Error('Private Blob connection required');
    }
    return privateBlob();
  }
  return filesystem(resolve(process.env.E2E_FLOW_STORE_DIR || '.e2e-flow/store'));
}
