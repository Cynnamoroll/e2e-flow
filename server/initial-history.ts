import { authorizeRead } from './auth.ts';
import { history } from './history.ts';
import { localRequest } from './request.ts';
import { openStore } from './storage.ts';

export async function initialHistory(headers: Headers) {
  const req = localRequest.getStore();
  if (req && (req.method !== 'GET' || req.headers.host !== headers.get('host'))) return null;
  if (authorizeRead(req?.headers ?? Object.fromEntries(headers), req) !== 200) return null;
  try {
    return await history(openStore());
  } catch {
    // Leave transient storage failures to the dashboard's normal retry path.
    return null;
  }
}
