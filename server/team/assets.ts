import { constants } from 'node:fs';
import { mkdir, open } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { hashSchema } from '../../shared/schema.ts';
import { assetKey, checkAsset } from '../assets.ts';
import { HttpError, json, jsonBody } from '../http.ts';
import { filesystem } from '../storage.ts';
import type { TeamContext } from './context.ts';
import { privateDirectory } from './lease.ts';

const limit = 4_000_000;
const batch = z.strictObject({ hashes: z.array(hashSchema).max(100) });

export async function readTeamAsset(projectDir: string, hash: string): Promise<Buffer | null> {
  const key = assetKey(hash);
  try {
    privateDirectory(join(projectDir, 'assets'));
    const file = await open(join(projectDir, key), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = await file.stat();
      if (!stat.isFile() || stat.size > limit) throw new HttpError(409, 'Invalid stored screenshot');
      const bytes = await file.readFile();
      if (stat.nlink !== 1 && (await file.stat()).nlink !== 1) throw new HttpError(409, 'Invalid stored screenshot');
      checkAsset(hash, bytes);
      return bytes;
    } finally {
      await file.close();
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

export async function handleAssets(ctx: TeamContext): Promise<void> {
  const { req, res, actor, body, projectDir, query, path } = ctx;
  res.setHeader('Cache-Control', 'private, no-store');
  if (path !== '/asset' && path !== '/assets/missing') throw new HttpError(404, 'Not found');
  if (path === '/asset' && req.method === 'GET') {
    if (actor.type !== 'user') throw new HttpError(403, 'Access denied');
    const bytes = await readTeamAsset(projectDir, query.size === 1 ? query.get('hash') ?? '' : '');
    if (!bytes) throw new HttpError(404, 'Screenshot missing');
    res.writeHead(200, { 'Content-Type': 'image/png', 'X-Content-Type-Options': 'nosniff' });
    res.end(bytes);
    return;
  }
  if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed');
  if (actor.type !== 'runner') throw new HttpError(403, 'Access denied');
  if (!body) throw new HttpError(400, 'Expected a signed body');
  if (body.length > limit) throw new HttpError(413, `Maximum upload size is ${limit} bytes`);
  if (path === '/assets/missing') {
    if (query.size) throw new HttpError(400, 'Unexpected query');
    const parsed = batch.safeParse(await jsonBody(req, body));
    if (!parsed.success) throw new HttpError(400, 'Expected up to 100 screenshot hashes');
    const missing: string[] = [];
    for (const hash of new Set(parsed.data.hashes)) {
      if (!await readTeamAsset(projectDir, hash)) missing.push(hash);
    }
    return json(res, { missing });
  }
  const hash = query.size === 1 ? query.get('hash') ?? '' : '';
  const key = assetKey(hash);
  checkAsset(hash, body);
  const dir = join(projectDir, 'assets');
  await mkdir(dir, { recursive: true, mode: 0o700 });
  privateDirectory(dir);
  const created = await filesystem(projectDir).create(key, body);
  if (!created && !await readTeamAsset(projectDir, hash)) throw new HttpError(409, 'Screenshot missing');
  json(res, { hash, created });
}
