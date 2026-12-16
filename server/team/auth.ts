import { verify } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { uploadLifetimeSeconds, uploadMessage } from '../../shared/upload-signature.ts';
import { body, HttpError, json } from '../http.ts';
import { teamRequest, type TeamContext, type TeamRequest } from './context.ts';
import { privateHeaders, projectRoute } from './gate.ts';
import { cookieName, identifier, sessionSeconds, validPassword, validateKey } from './identity.ts';

function requiredRequest(req: IncomingMessage) {
  const request = teamRequest.getStore();
  if (!request || request.req !== req) throw new HttpError(404, 'Not found');
  return request;
}

function userWrite({ req, origin }: TeamRequest) {
  if (req.headers.origin !== origin) throw new HttpError(403, 'Same-origin request required');
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? '')) {
    throw new HttpError(415, 'Expected application/json');
  }
}

export async function handleSession(req: IncomingMessage, res: ServerResponse) {
  const request = requiredRequest(req);
  const { workspace } = request;
  if (request.url !== '/api/session') throw new HttpError(404, 'Not found');
  if (req.headers.authorization) throw new HttpError(403, 'Access denied');
  if (req.method === 'GET') return json(res, { session: workspace.session(req.headers.cookie) });
  if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed');
  userWrite(request);
  const bytes = await body(req);
  if (bytes.length > 4096) throw new HttpError(413, 'Request too large');
  let data;
  try {
    data = JSON.parse(bytes.toString('utf8'));
  } catch {
    throw new HttpError(400, 'Invalid JSON');
  }
  const options = 'Path=/; Secure; HttpOnly; SameSite=Strict';
  if (data?.action === 'logout' && Object.keys(data).length === 1) {
    workspace.logout(req.headers.cookie);
    res.setHeader('Set-Cookie', `${cookieName}=; ${options}; Max-Age=0`);
    return json(res, { session: null });
  }
  if (data?.action !== 'login' || Object.keys(data).length !== 3) throw new HttpError(400, 'Invalid operation');
  const invalid = new HttpError(401, 'Invalid username or password');
  if (typeof data.handle !== 'string' || !identifier.test(data.handle) || !validPassword(data.password)) throw invalid;
  const token = await workspace.login(data.handle, data.password, req.socket.remoteAddress ?? '', req.headers.cookie);
  if (token === 'limited') throw new HttpError(429, 'Too many attempts. Try again later.');
  if (!token) throw invalid;
  const cookie = `${cookieName}=${token}`;
  const session = workspace.session(cookie);
  if (!session) throw invalid;
  res.setHeader('Set-Cookie', `${cookie}; ${options}; Max-Age=${sessionSeconds}`);
  json(res, { session });
}

async function signedUpload(request: TeamRequest, project: string, path: string) {
  const { origin, req, url, workspace } = request;
  const match = /^Flow-v1 (\d{10})\.([A-Za-z0-9_-]{86})$/.exec(req.headers.authorization ?? '');
  const invalid = new HttpError(401, 'Valid project signature required');
  if (!match || req.headers.cookie || req.headers['content-type'] !== 'application/octet-stream') throw invalid;
  if (path === '/asset' ? !/\?hash=[a-f0-9]{64}$/.test(url) || url.indexOf('?') !== url.lastIndexOf('?') :
    url.includes('?')) throw invalid;
  const signature = Buffer.from(match[2], 'base64url');
  if (signature.toString('base64url') !== match[2]) throw invalid;
  const bytes = await body(req);
  const expires = Number(match[1]);
  const now = Math.floor(Date.now() / 1000);
  if (expires <= now || expires > now + uploadLifetimeSeconds) throw invalid;
  for (const { id, spki } of workspace.runners(project)) {
    const message = uploadMessage(spki, origin, 'POST', url, bytes, expires);
    if (verify(null, message, validateKey(spki), signature)) return { id, bytes };
  }
  throw invalid;
}

export async function authorizeProject(req: IncomingMessage, res: ServerResponse): Promise<TeamContext> {
  const request = requiredRequest(req);
  const { workspace } = request;
  const route = projectRoute(request.url);
  if (!route) throw new HttpError(404, 'Not found');
  const { project, path } = route;
  let actor: TeamContext['actor'];
  let bytes: Buffer | undefined;
  if (req.method === 'POST' && ['/runs', '/asset', '/assets/missing'].includes(path)) {
    const upload = await signedUpload(request, project, path);
    actor = { type: 'runner', id: upload.id };
    bytes = upload.bytes;
  } else {
    if (req.headers.authorization) throw new HttpError(403, 'Access denied');
    if (req.method === 'POST') {
      userWrite(request);
      if (path !== '/baseline' && path !== '/repairs' && path !== '/board' && !path.startsWith('/board/')) {
        throw new HttpError(405, 'Method not allowed');
      }
      bytes = await body(req);
    } else if (req.method !== 'GET') throw new HttpError(405, 'Method not allowed');
    const user = workspace.session(req.headers.cookie);
    if (!user) throw new HttpError(401, 'Sign in required');
    const role = user.projects.find(item => item.slug === project)?.role;
    if (!role || (req.method === 'POST' && (role === 'viewer' || (path === '/baseline' && role !== 'reviewer')))) {
      throw new HttpError(403, 'Access denied');
    }
    actor = { type: 'user', handle: user.handle, role };
  }
  return { req, res, ...route, actor, body: bytes, projectDir: workspace.projectDir(project),
    members: workspace.members(project) };
}

export function teamEndpoint(handler: (req: IncomingMessage, res: ServerResponse) => Promise<void>) {
  return async (req: IncomingMessage, res: ServerResponse) => {
    privateHeaders(res);
    try {
      await handler(req, res);
    } catch (error) {
      if (res.headersSent) return res.destroy();
      if (error instanceof HttpError) return json(res, { error: error.message }, error.status);
      json(res, { error: 'Workspace unavailable' }, 503);
    }
  };
}
