import { HttpError } from '../http.ts';
import type { TeamContext } from './context.ts';

// Dispatch enforces roles first; these checks keep each handler safe if routed directly.
export function teamUser(ctx: TeamContext, role?: 'reviewer') {
  if (ctx.actor.type !== 'user' || (role && ctx.actor.role !== role)) throw new HttpError(403, 'Access denied');
  return ctx.actor;
}

export function queryInt(query: URLSearchParams, name: string, min: number, max: number) {
  const values = query.getAll(name);
  if (!values.length) return undefined;
  if (values.length > 1 || !/^\d{1,15}$/.test(values[0])) throw new HttpError(400, `Invalid ${name}`);
  const value = Number(values[0]);
  if (value < min || value > max) throw new HttpError(400, `Invalid ${name}`);
  return value;
}
